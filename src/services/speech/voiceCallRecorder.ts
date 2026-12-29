import { transcribe } from '../api/speech.js'
import type { TranslationKey } from '../../i18n/index.js'
import { classifyApiError } from '../api/errors.js'
import { encodeWav, SAMPLE_RATE } from './recorder.js'

const BUFFER_SIZE = 4096
const INTERIM_INTERVAL_MS = 2500
const END_SILENCE_MS = 900
const MIN_SPEECH_MS = 350
const MAX_UTTERANCE_MS = 30_000
const PRE_ROLL_FRAMES = 3

export type VoiceCallTranscriptionHandlers = {
  onInterim: (text: string) => void
  onFinal: (text: string) => void
  onLevel: (level: number) => void
  onError: (error: unknown) => void
}

export type VoiceCallTranscriptionTurn = {
  cancel: () => void
}

export const describeTranscriptionError = (error: unknown): TranslationKey => {
  switch (classifyApiError(error)) {
    case 'unauthorized':
      return 'apiKeyInvalidRetry'
    case 'insufficientBalance':
      return 'insufficientBalance'
    case 'rateLimited':
      return 'rateLimited'
    default:
      return 'voiceCallTranscribeFailed'
  }
}

const computeRms = (samples: Float32Array): number => {
  let sum = 0
  for (let index = 0; index < samples.length; index += 1) {
    sum += samples[index] * samples[index]
  }
  return Math.sqrt(sum / samples.length)
}

/**
 * 语音通话的一轮实时转写：
 * - 持续采集 16kHz 单声道 PCM，按能量阈值做语音端点检测；
 * - 说话过程中每 2.5 秒把当前整段音频发给官方 ASR 返回实时中间转写；
 * - 停顿约 0.9 秒或达到 30 秒时释放麦克风并对整段音频做最终转写，回调 onFinal。
 * 官方 ASR 为整文件接口，这里通过分段重发实现实时展示。
 */
export const startVoiceCallTranscription = async (
  apiKey: string,
  handlers: VoiceCallTranscriptionHandlers,
  signal?: AbortSignal
): Promise<VoiceCallTranscriptionTurn> => {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  })
  if (signal?.aborted) {
    for (const track of stream.getTracks()) {
      track.stop()
    }
    throw new DOMException('Aborted', 'AbortError')
  }

  let context: AudioContext | undefined
  let source: MediaStreamAudioSourceNode | undefined
  let processor: ScriptProcessorNode | undefined
  let released = false
  let audioReleased = false
  let finalizing = false
  let speaking = false
  let loudFrames = 0
  let silenceMs = 0
  let noiseFloor = 0.004
  let preRoll: Float32Array[] = []
  let chunks: Float32Array[] = []
  let samples = 0
  let utteranceSeq = 0
  let lastInterimAt = 0
  let interimInFlight = false
  const requestController = new AbortController()

  const releaseAudio = () => {
    if (audioReleased) {
      return
    }
    audioReleased = true
    if (processor) {
      processor.onaudioprocess = null
    }
    for (const node of [processor, source]) {
      try {
        node?.disconnect()
      } catch {
        // 继续释放其它节点
      }
    }
    for (const track of stream.getTracks()) {
      track.stop()
    }
    void context?.close().catch(() => {})
  }

  const cancel = () => {
    if (released) {
      return
    }
    released = true
    requestController.abort()
    releaseAudio()
    signal?.removeEventListener('abort', cancel)
  }

  if (signal) {
    signal.addEventListener('abort', cancel, { once: true })
  }

  const finalizeUtterance = () => {
    if (released || finalizing) {
      return
    }
    finalizing = true
    const seq = utteranceSeq
    const audio = encodeWav(chunks.slice(), samples)
    releaseAudio()
    void transcribe(apiKey, audio, requestController.signal)
      .then((text) => {
        if (released || seq !== utteranceSeq) {
          return
        }
        handlers.onFinal(text.trim())
      })
      .catch((error: unknown) => {
        if (released || requestController.signal.aborted) {
          return
        }
        handlers.onError(error)
      })
  }

  const processFrame = (frame: Float32Array) => {
    if (released || finalizing) {
      return
    }
    const now = performance.now()
    const rms = computeRms(frame)
    handlers.onLevel(Math.min(1, rms * 9))

    if (!speaking) {
      const startThreshold = Math.max(0.01, noiseFloor * 3)
      if (rms >= startThreshold) {
        loudFrames += 1
      } else {
        loudFrames = 0
        noiseFloor = Math.min(0.05, noiseFloor * 0.96 + rms * 0.04)
      }
      preRoll.push(frame)
      if (preRoll.length > PRE_ROLL_FRAMES) {
        preRoll.shift()
      }
      if (loudFrames >= 2) {
        speaking = true
        utteranceSeq += 1
        chunks = [...preRoll]
        samples = chunks.reduce((total, item) => total + item.length, 0)
        preRoll = []
        silenceMs = 0
        lastInterimAt = now
        loudFrames = 0
      }
      return
    }

    chunks.push(frame)
    samples += frame.length
    const durationMs = (samples / SAMPLE_RATE) * 1000
    const silenceThreshold = Math.max(0.006, noiseFloor * 1.8)
    if (rms < silenceThreshold) {
      silenceMs += (frame.length / SAMPLE_RATE) * 1000
    } else {
      silenceMs = 0
    }

    if (
      !interimInFlight &&
      durationMs >= 2000 &&
      now - lastInterimAt >= INTERIM_INTERVAL_MS
    ) {
      interimInFlight = true
      lastInterimAt = now
      const seq = utteranceSeq
      const snapshot = chunks.slice()
      const snapshotSamples = samples
      void transcribe(apiKey, encodeWav(snapshot, snapshotSamples), requestController.signal)
        .then((text) => {
          if (!released && !finalizing && speaking && seq === utteranceSeq && text.trim()) {
            handlers.onInterim(text.trim())
          }
        })
        .catch(() => {
          // 中间结果失败不影响最终转写
        })
        .finally(() => {
          if (seq === utteranceSeq) {
            interimInFlight = false
          }
        })
    }

    if (silenceMs >= END_SILENCE_MS || durationMs >= MAX_UTTERANCE_MS) {
      if (durationMs < MIN_SPEECH_MS) {
        speaking = false
        chunks = []
        samples = 0
        silenceMs = 0
        loudFrames = 0
        return
      }
      finalizeUtterance()
    }
  }

  try {
    context = new AudioContext({ sampleRate: SAMPLE_RATE })
    source = context.createMediaStreamSource(stream)
    processor = context.createScriptProcessor(BUFFER_SIZE, 1, 1)
    processor.onaudioprocess = (event) => {
      const frame = new Float32Array(event.inputBuffer.getChannelData(0))
      processFrame(frame)
    }
    source.connect(processor)
    // ScriptProcessorNode 需要接到输出才会持续触发回调，输出保持静音
    processor.connect(context.destination)
    if (context.state === 'suspended') {
      void context.resume().catch(() => {})
    }
  } catch (error) {
    cancel()
    throw error
  }

  return { cancel }
}
