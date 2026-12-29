import { TTS_SAMPLE_RATE, synthesize } from '../api/speech.js'
import { useSettings } from '../settings.js'

const START_DELAY = 0.1

const toFloat32 = (bytes: Uint8Array) => {
  const samples = new Float32Array(bytes.length >> 1)
  const view = new DataView(bytes.buffer, bytes.byteOffset, samples.length * 2)
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = view.getInt16(index * 2, true) / 0x8000
  }
  return samples
}

const abortError = () => new DOMException('Aborted', 'AbortError')

/**
 * 把文本合成为语音并通过给定 AudioContext 播放，播放结束或失败后 resolve/reject。
 * AudioContext 由调用方在用户手势中创建并复用，便于自动播放放行。
 */
export const speakText = async (
  text: string,
  signal: AbortSignal,
  context: AudioContext
): Promise<void> => {
  if (signal.aborted) {
    throw abortError()
  }
  if (context.state === 'suspended') {
    await context.resume().catch(() => {})
  }
  const { apiKey, ttsVoice } = useSettings.getState()
  const stream = await synthesize(apiKey ?? '', text, ttsVoice, signal)
  const reader = stream.getReader()
  const sources = new Set<AudioBufferSourceNode>()
  const stopAll = () => {
    for (const source of sources) {
      try {
        source.stop()
      } catch {
        // 已经结束的音频节点停止时会抛异常
      }
    }
    sources.clear()
  }
  const onAbort = () => {
    void reader.cancel().catch(() => {})
    stopAll()
  }
  signal.addEventListener('abort', onAbort, { once: true })

  let nextTime = 0
  let lastSource: AudioBufferSourceNode | null = null
  let remainder = new Uint8Array(0)
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      if (signal.aborted) {
        throw abortError()
      }
      const bytes = new Uint8Array(remainder.length + value.length)
      bytes.set(remainder)
      bytes.set(value, remainder.length)
      const samples = toFloat32(bytes)
      remainder = bytes.slice(samples.length * 2)
      if (samples.length === 0) {
        continue
      }
      const buffer = context.createBuffer(1, samples.length, TTS_SAMPLE_RATE)
      buffer.copyToChannel(samples, 0)
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      nextTime = Math.max(nextTime, context.currentTime + (lastSource ? 0 : START_DELAY))
      source.start(nextTime)
      nextTime += buffer.duration
      sources.add(source)
      source.onended = () => sources.delete(source)
      lastSource = source
    }
    if (signal.aborted) {
      throw abortError()
    }
    if (!lastSource) {
      return
    }
    const last = lastSource
    await new Promise<void>((resolve, reject) => {
      const onEndAbort = () => reject(abortError())
      signal.addEventListener('abort', onEndAbort, { once: true })
      last.onended = () => {
        sources.delete(last)
        signal.removeEventListener('abort', onEndAbort)
        resolve()
      }
    })
  } finally {
    signal.removeEventListener('abort', onAbort)
    stopAll()
  }
}
