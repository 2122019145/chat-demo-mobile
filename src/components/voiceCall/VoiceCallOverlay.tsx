import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { TTS_SAMPLE_RATE } from '../../services/api/speech.js'
import { describeReply } from '../../services/chat/describe.js'
import { setDraftText } from '../../services/chat/drafts.js'
import { getReplyText } from '../../services/chat/reply.js'
import { newChat, sendMessage, stopReply, useChatStore } from '../../services/chat/store.js'
import {
  getCustomLlmConfig,
  setDeepseekModel,
  useSettings,
} from '../../services/settings.js'
import { describeReadAloudError, stopReadAloud } from '../../services/speech/readAloud.js'
import { speakText } from '../../services/speech/ttsPlayer.js'
import {
  describeTranscriptionError,
  startVoiceCallTranscription,
  type VoiceCallTranscriptionTurn,
} from '../../services/speech/voiceCallRecorder.js'
import {
  IconMicFill16,
  IconMicOutline16,
  IconPhoneOutline20,
  IconStopFill16,
  IconVoiceWaveOutline20,
} from '../base/icons.js'
import { showToast } from '../base/toastState.js'
import { closeVoiceCall } from './voiceCallState.js'
import styles from './VoiceCall.module.css'

type CallStatus = 'connecting' | 'listening' | 'thinking' | 'speaking' | 'error'

type CallBubble = {
  id: string
  role: 'user' | 'assistant'
  text: string
  streaming?: boolean
}

const describeMicrophoneError = (error: unknown): TranslationKey => {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return 'voiceInputPermissionDenied'
    }
    if (error.name === 'NotFoundError') {
      return 'voiceInputNoDevice'
    }
  }
  return 'voiceCallFailed'
}

/** 全屏语音通话：官方 ASR 实时转写 → 发送到当前模型 → 朗读回答 → 继续聆听 */
export const VoiceCallOverlay = () => {
  const t = useTranslate()
  const deepseekModel = useSettings((state) => state.deepseekModel)
  const customLlm = getCustomLlmConfig()
  const [status, setStatus] = useState<CallStatus>('connecting')
  const [bubbles, setBubbles] = useState<CallBubble[]>([])
  const [interim, setInterim] = useState('')
  const [level, setLevel] = useState(0)
  const [muted, setMuted] = useState(false)
  const [errorText, setErrorText] = useState('')

  const statusRef = useRef<CallStatus>('connecting')
  const activeRef = useRef(true)
  const mutedRef = useRef(false)
  const generationRef = useRef(0)
  const turnRef = useRef<VoiceCallTranscriptionTurn | null>(null)
  const sessionIdRef = useRef<string | null>(null)
  const replyUnsubRef = useRef<(() => void) | null>(null)
  const speakingControllerRef = useRef<AbortController | null>(null)
  const ttsContextRef = useRef<AudioContext | null>(null)
  const bubbleIdRef = useRef(0)
  const transcriptRef = useRef<HTMLDivElement | null>(null)
  const beginListeningRef = useRef<() => void>(() => {})

  const setCallStatus = (next: CallStatus) => {
    statusRef.current = next
    setStatus(next)
  }

  const canInterrupt = status === 'thinking' || status === 'speaking'

  beginListeningRef.current = beginListening

  useEffect(() => {
    activeRef.current = true
    const context = new AudioContext({ sampleRate: TTS_SAMPLE_RATE })
    ttsContextRef.current = context
    if (context.state === 'suspended') {
      void context.resume().catch(() => {})
    }
    stopReadAloud()
    newChat()
    void beginListeningRef.current()

    return () => {
      activeRef.current = false
      generationRef.current += 1
      turnRef.current?.cancel()
      turnRef.current = null
      replyUnsubRef.current?.()
      replyUnsubRef.current = null
      speakingControllerRef.current?.abort()
      speakingControllerRef.current = null
      if (sessionIdRef.current) {
        stopReply(sessionIdRef.current)
      }
      stopReadAloud()
      ttsContextRef.current = null
      void context.close().catch(() => {})
    }
  }, [])

  useEffect(() => {
    const element = transcriptRef.current
    if (element) {
      element.scrollTop = element.scrollHeight
    }
  }, [bubbles, interim])

  async function beginListening() {
    if (!activeRef.current) {
      return
    }
    if (mutedRef.current) {
      setCallStatus('listening')
      return
    }
    setErrorText('')
    setInterim('')
    setCallStatus('listening')
    const apiKey = useSettings.getState().apiKey ?? ''
    if (!apiKey) {
      setCallStatus('error')
      setErrorText(t('voiceCallNeedsApiKey'))
      return
    }
    const generation = ++generationRef.current
    try {
      const turn = await startVoiceCallTranscription(apiKey, {
        onInterim: (text) => {
          if (activeRef.current && generation === generationRef.current) {
            setInterim(text)
          }
        },
        onFinal: (text) => {
          if (!activeRef.current || generation !== generationRef.current) {
            return
          }
          turnRef.current = null
          setLevel(0)
          setInterim('')
          handleFinalTranscript(text)
        },
        onLevel: (value) => {
          if (activeRef.current && generation === generationRef.current) {
            setLevel(value)
          }
        },
        onError: (error) => {
          if (!activeRef.current || generation !== generationRef.current) {
            return
          }
          turnRef.current = null
          setLevel(0)
          setInterim('')
          setCallStatus('error')
          setErrorText(t(describeTranscriptionError(error)))
        },
      })
      if (!activeRef.current || generation !== generationRef.current) {
        turn.cancel()
        return
      }
      turnRef.current = turn
    } catch (error) {
      if (!activeRef.current || generation !== generationRef.current) {
        return
      }
      setCallStatus('error')
      setErrorText(t(describeMicrophoneError(error)))
    }
  }

  function handleFinalTranscript(text: string) {
    const transcript = text.trim()
    if (!transcript) {
      showToast({ key: 'voiceCallNoSpeech' })
      void beginListening()
      return
    }
    const userId = `u${++bubbleIdRef.current}`
    setBubbles((current) => [...current, { id: userId, role: 'user', text: transcript }])
    setCallStatus('thinking')

    const target = sessionIdRef.current
    setDraftText(target, transcript)
    if (!sendMessage(target)) {
      setCallStatus('error')
      setErrorText(t('voiceCallFailed'))
      return
    }
    const state = useChatStore.getState()
    const sessionId = state.activeId
    const session = sessionId ? state.sessionCache[sessionId] : undefined
    const reply = session
      ? [...session.messages].reverse().find((message) => message.role === 'assistant')
      : undefined
    if (!sessionId || !reply) {
      setCallStatus('error')
      setErrorText(t('voiceCallFailed'))
      return
    }
    sessionIdRef.current = sessionId
    const replyId = reply.id
    const assistantBubbleId = `a${++bubbleIdRef.current}`
    let assistantAdded = false

    const unsubscribe = () => {
      replyUnsubRef.current?.()
      replyUnsubRef.current = null
    }
    const handleUpdate = () => {
      if (!activeRef.current) {
        return
      }
      const current = useChatStore.getState().sessionCache[sessionId]
      const message = current?.messages.find((item) => item.id === replyId)
      if (!message || message.role !== 'assistant') {
        return
      }
      const replyText = getReplyText(message)
      if (replyText) {
        if (!assistantAdded) {
          assistantAdded = true
          setBubbles((existing) => [
            ...existing,
            { id: assistantBubbleId, role: 'assistant', text: replyText, streaming: true },
          ])
        } else {
          setBubbles((existing) =>
            existing.map((bubble) =>
              bubble.id === assistantBubbleId
                ? { ...bubble, text: replyText, streaming: true }
                : bubble
            )
          )
        }
      }
      if (message.status === 'pending' || message.status === 'streaming') {
        return
      }
      unsubscribe()
      if (message.status === 'done') {
        if (replyText.trim()) {
          setBubbles((existing) =>
            existing.map((bubble) =>
              bubble.id === assistantBubbleId
                ? { ...bubble, text: replyText, streaming: false }
                : bubble
            )
          )
          void speakAndContinue(replyText)
        } else {
          void beginListening()
        }
        return
      }
      setBubbles((existing) =>
        existing
          .map((bubble) =>
            bubble.id === assistantBubbleId ? { ...bubble, streaming: false } : bubble
          )
          .filter((bubble) => bubble.id !== assistantBubbleId || bubble.text.trim() !== '')
      )
      if (message.status === 'stopped') {
        if (activeRef.current && !mutedRef.current) {
          void beginListening()
        }
        return
      }
      setCallStatus('error')
      setErrorText(describeReply(message)?.text ?? t('voiceCallFailed'))
    }
    replyUnsubRef.current = useChatStore.subscribe(handleUpdate)
    handleUpdate()
  }

  async function speakAndContinue(text: string) {
    if (!activeRef.current) {
      return
    }
    setCallStatus('speaking')
    const controller = new AbortController()
    speakingControllerRef.current = controller
    try {
      const context = ttsContextRef.current
      if (!context) {
        throw new Error('AudioContext unavailable')
      }
      await speakText(text, controller.signal, context)
      if (!activeRef.current || controller.signal.aborted) {
        return
      }
    } catch (error) {
      if (!activeRef.current || controller.signal.aborted) {
        return
      }
      showToast(describeReadAloudError(error))
    } finally {
      if (speakingControllerRef.current === controller) {
        speakingControllerRef.current = null
      }
    }
    if (!activeRef.current) {
      return
    }
    if (mutedRef.current) {
      setCallStatus('listening')
      return
    }
    void beginListening()
  }

  function interrupt() {
    replyUnsubRef.current?.()
    replyUnsubRef.current = null
    if (sessionIdRef.current) {
      stopReply(sessionIdRef.current)
    }
    speakingControllerRef.current?.abort()
    speakingControllerRef.current = null
    setBubbles((existing) =>
      existing
        .map((bubble) => (bubble.streaming ? { ...bubble, streaming: false } : bubble))
        .filter(
          (bubble) => bubble.role !== 'assistant' || bubble.text.trim() !== ''
        )
    )
    void beginListening()
  }

  function toggleMute() {
    if (canInterrupt) {
      interrupt()
      return
    }
    const next = !mutedRef.current
    mutedRef.current = next
    setMuted(next)
    if (next) {
      generationRef.current += 1
      turnRef.current?.cancel()
      turnRef.current = null
      setLevel(0)
      setInterim('')
    } else {
      void beginListening()
    }
  }

  function retry() {
    setErrorText('')
    void beginListening()
  }

  function hangUp() {
    activeRef.current = false
    closeVoiceCall()
  }

  const statusText = errorText
    ? ''
    : muted && status === 'listening'
      ? t('voiceCallMuted')
      : status === 'connecting'
        ? t('voiceCallConnecting')
        : status === 'listening'
          ? interim
            ? t('voiceCallListening')
            : t('voiceCallListeningHint')
          : status === 'thinking'
            ? t('voiceCallThinking')
            : status === 'speaking'
              ? t('voiceCallSpeaking')
              : ''

  const secondaryLabel = canInterrupt
    ? t('voiceCallInterrupt')
    : muted
      ? t('voiceCallUnmute')
      : t('voiceCallMute')

  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label={t('voiceCallTitle')}
    >
      <div className={styles.top}>
        <div className={styles.title}>{t('voiceCallTitle')}</div>
        {customLlm ? (
          <div className={styles.modelBadge}>{customLlm.model}</div>
        ) : (
          <div
            className={styles.modelSwitch}
            role="radiogroup"
            aria-label={t('voiceCallModelLabel')}
          >
            {(['deepseek-flash', 'deepseek-v4-pro'] as const).map((model) => (
              <button
                key={model}
                type="button"
                role="radio"
                aria-checked={deepseekModel === model}
                aria-label={model}
                className={clsx(
                  styles.modelOption,
                  deepseekModel === model && styles.modelOptionActive
                )}
                onClick={() => setDeepseekModel(model)}
              >
                {model === 'deepseek-flash' ? 'flash' : 'pro'}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className={styles.stage}>
        <div className={styles.orbWrap}>
          <span
            className={styles.orbHalo}
            style={{ transform: `scale(${1 + level * 0.2})`, opacity: 0.3 + level * 0.45 }}
          />
          <span className={styles.orb} style={{ transform: `scale(${1 + level * 0.12})` }}>
            <IconVoiceWaveOutline20 />
          </span>
        </div>
        {statusText ? <div className={styles.status}>{statusText}</div> : null}
        {interim ? <div className={styles.interim}>{interim}</div> : null}
        {errorText ? (
          <div className={styles.errorBox}>
            <span>{errorText}</span>
            {status === 'error' ? (
              <button type="button" className={styles.retry} onClick={retry}>
                {t('voiceCallRetry')}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className={styles.transcript} ref={transcriptRef}>
        {bubbles.map((bubble) => (
          <div
            key={bubble.id}
            className={clsx(
              styles.bubble,
              bubble.role === 'user' ? styles.userBubble : styles.assistantBubble
            )}
          >
            {bubble.text}
            {bubble.streaming ? <span className={styles.cursor} /> : null}
          </div>
        ))}
      </div>

      <div className={styles.controls}>
        <div className={styles.controlItem}>
          <button
            type="button"
            className={styles.controlButton}
            aria-label={secondaryLabel}
            disabled={status === 'error'}
            onClick={toggleMute}
          >
            {canInterrupt ? (
              <IconStopFill16 />
            ) : muted ? (
              <IconMicOutline16 />
            ) : (
              <IconMicFill16 />
            )}
          </button>
          <span className={styles.controlLabel}>{secondaryLabel}</span>
        </div>
        <div className={styles.controlItem}>
          <button
            type="button"
            className={clsx(styles.controlButton, styles.hangUpButton)}
            aria-label={t('voiceCallHangUp')}
            onClick={hangUp}
          >
            <IconPhoneOutline20 />
          </button>
          <span className={styles.controlLabel}>{t('voiceCallHangUp')}</span>
        </div>
      </div>
    </div>
  )
}
