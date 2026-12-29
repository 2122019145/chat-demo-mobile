import { createId } from '../../utils/id.js'
import { ApiError, readErrorResponse, request } from './client.js'
import { readServerSentEvents } from './sse.js'
import type { MessageStreamEvent, MessageUsage, StopReason } from './types.js'

export type OpenAILlmConfig = { baseUrl: string; apiKey: string; model: string }

export type OpenAIContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

export type OpenAIMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | OpenAIContentPart[] }
  | { role: 'assistant'; content: string }

const trimBase = (baseUrl: string) => baseUrl.trim().replace(/\/+$/, '')

const endpointUrl = (baseUrl: string, endpoint: string): string => {
  const base = trimBase(baseUrl)
  if (!base) {
    return ''
  }
  if (base.endsWith(endpoint)) {
    return base
  }
  try {
    const url = new URL(base)
    if (!url.pathname || url.pathname === '/') {
      return `${base}/v1${endpoint}`
    }
  } catch {
    // 非法地址由请求阶段报错
  }
  return `${base}${endpoint}`
}

/** 兼容用户填写 https://host、https://host/v1 或完整接口地址 */
export const chatCompletionsUrl = (baseUrl: string) => endpointUrl(baseUrl, '/chat/completions')
export const audioSpeechUrl = (baseUrl: string) => endpointUrl(baseUrl, '/audio/speech')

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isString = (value: unknown): value is string => typeof value === 'string'

const readUsage = (value: unknown): MessageUsage | undefined => {
  if (!isRecord(value)) {
    return undefined
  }
  const prompt = typeof value.prompt_tokens === 'number' ? value.prompt_tokens : undefined
  const completion = typeof value.completion_tokens === 'number' ? value.completion_tokens : undefined
  if (prompt === undefined && completion === undefined) {
    return undefined
  }
  const promptDetails = isRecord(value.prompt_tokens_details)
    ? value.prompt_tokens_details
    : undefined
  const cached =
    promptDetails && typeof promptDetails.cached_tokens === 'number'
      ? promptDetails.cached_tokens
      : 0
  return {
    input_tokens: Math.max(0, (prompt ?? 0) - cached),
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: cached,
    output_tokens: completion ?? 0,
  }
}

const mapFinishReason = (reason: string): StopReason => {
  switch (reason) {
    case 'length':
      return 'max_tokens'
    case 'tool_calls':
    case 'function_call':
      return 'tool_use'
    case 'content_filter':
      return 'refusal'
    default:
      return 'end_turn'
  }
}

const errorMessage = (payload: Record<string, unknown>, fallback: string): string => {
  const error = payload.error
  if (isRecord(error) && isString(error.message) && error.message) {
    return error.message
  }
  return isString(error) && error ? error : fallback
}

/**
 * POST /chat/completions（stream: true），把 OpenAI 兼容的 SSE 增量转换为应用使用的
 * MessageStreamEvent。支持 content、reasoning_content 与末尾 usage；不发送工具请求。
 */
export async function* streamOpenAIChat(
  config: OpenAILlmConfig,
  messages: OpenAIMessage[],
  signal: AbortSignal
): AsyncGenerator<MessageStreamEvent> {
  const response = await request(chatCompletionsUrl(config.baseUrl), {
    method: 'POST',
    headers: {
      ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({ model: config.model, messages, stream: true }),
    signal,
  })
  const contentType = response.headers.get('Content-Type') ?? ''
  if (!response.body || !contentType.includes('text/event-stream')) {
    throw await readErrorResponse(response, 'protocol', '')
  }

  let started = false
  let nextIndex = 0
  let activeIndex: number | null = null
  let activeType: 'text' | 'thinking' | null = null
  let finishReason: StopReason | null = null
  let usage: MessageUsage | undefined
  let sawDone = false

  const closeBlock = (): MessageStreamEvent[] => {
    if (activeIndex === null) {
      return []
    }
    const event: MessageStreamEvent = { type: 'content_block_stop', index: activeIndex }
    activeIndex = null
    activeType = null
    return [event]
  }

  for await (const { event: eventName, data } of readServerSentEvents(response.body, signal)) {
    const body = data.trim()
    if (!body) {
      continue
    }
    if (body === '[DONE]') {
      sawDone = true
      break
    }
    let payload: unknown
    try {
      payload = JSON.parse(body)
    } catch {
      if (eventName === 'error') {
        throw new ApiError('stream', body)
      }
      continue
    }
    if (!isRecord(payload)) {
      continue
    }
    if ('error' in payload) {
      throw new ApiError('stream', errorMessage(payload, body))
    }
    if (!started) {
      yield {
        type: 'message_start',
        message: {
          id: isString(payload.id) ? payload.id : createId(),
          model: isString(payload.model) ? payload.model : config.model,
        },
      }
      started = true
    }
    usage = readUsage(payload.usage) ?? usage
    const choices = payload.choices
    const choice = Array.isArray(choices) && isRecord(choices[0]) ? choices[0] : null
    if (!choice) {
      continue
    }
    const delta = isRecord(choice.delta) ? choice.delta : null
    const reasoning =
      delta && isString(delta.reasoning_content)
        ? delta.reasoning_content
        : delta && isString(delta.reasoning)
          ? delta.reasoning
          : ''
    const content = delta && isString(delta.content) ? delta.content : ''

    if (reasoning) {
      if (activeType !== 'thinking') {
        for (const event of closeBlock()) {
          yield event
        }
        activeIndex = nextIndex++
        activeType = 'thinking'
        yield {
          type: 'content_block_start',
          index: activeIndex,
          content_block: { type: 'thinking', thinking: '', signature: '' },
        }
      }
      yield {
        type: 'content_block_delta',
        index: activeIndex as number,
        delta: { type: 'thinking_delta', thinking: reasoning },
      }
    }
    if (content) {
      if (activeType !== 'text') {
        for (const event of closeBlock()) {
          yield event
        }
        activeIndex = nextIndex++
        activeType = 'text'
        yield {
          type: 'content_block_start',
          index: activeIndex,
          content_block: { type: 'text', text: '' },
        }
      }
      yield {
        type: 'content_block_delta',
        index: activeIndex as number,
        delta: { type: 'text_delta', text: content },
      }
    }
    if (isString(choice.finish_reason) && choice.finish_reason) {
      finishReason = mapFinishReason(choice.finish_reason)
    }
  }

  if (!started) {
    throw new ApiError('interrupted', '')
  }
  for (const event of closeBlock()) {
    yield event
  }
  if (!sawDone && finishReason === null) {
    throw new ApiError('interrupted', '')
  }
  yield {
    type: 'message_delta',
    delta: { stop_reason: finishReason ?? 'end_turn', stop_sequence: null },
    usage,
  }
  yield { type: 'message_stop' }
}
