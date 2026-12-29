import { create } from 'zustand'
import { translate } from '../i18n/index.js'
import { streamMessage } from './api/client.js'
import { streamOpenAIChat } from './api/openai.js'
import type { MessageStreamEvent } from './api/types.js'
import { getReplyText } from './chat/reply.js'
import type { AssistantMessage, UserMessage } from './chat/types.js'
import { getCustomLlmConfig, useSettings } from './settings.js'

const MEMORY_KEY = 'chat-demo:memories'
const MAX_MEMORIES = 40
const MAX_MEMORY_LENGTH = 240
const MEMORY_TIMEOUT_MS = 30_000
const MEMORY_SYSTEM_PROMPT = '你是记忆整理助手，只负责维护跨会话的长期记忆列表，不回答用户问题。'
const MEMORY_EXTRACT_PROMPT = `请根据最新一轮对话更新跨会话长期记忆：
1. 只保留关于用户的稳定信息：称呼、身份背景、偏好、长期目标、重要约定等；忽略一次性问题与临时内容。
2. 保留已有的仍然有效的记忆，不要重复，按重要性精简合并。
3. 只输出最终的完整记忆列表，每行一条，每条以 "- " 开头，不要输出其它说明。
4. 如果没有任何值得记住的信息，只输出 "无"。`

const normalizeMemories = (items: string[]): string[] => {
  const result: string[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const text = item.replace(/\s+/g, ' ').trim().slice(0, MAX_MEMORY_LENGTH)
    const key = text.toLowerCase()
    if (!text || seen.has(key)) {
      continue
    }
    seen.add(key)
    result.push(text)
    if (result.length >= MAX_MEMORIES) {
      break
    }
  }
  return result
}

const readMemories = (): string[] => {
  try {
    const raw = localStorage.getItem(MEMORY_KEY)
    if (!raw) {
      return []
    }
    const data: unknown = JSON.parse(raw)
    return Array.isArray(data)
      ? normalizeMemories(data.filter((item): item is string => typeof item === 'string'))
      : []
  } catch {
    return []
  }
}

const writeMemories = (memories: string[]) => {
  try {
    localStorage.setItem(MEMORY_KEY, JSON.stringify(memories))
  } catch {
    // 存储不可用时只在内存中生效
  }
  useMemory.setState({ memories })
}

export const useMemory = create<{ memories: string[] }>(() => ({ memories: readMemories() }))

let memoryEpoch = 0

export const clearMemories = () => {
  memoryEpoch += 1
  writeMemories([])
}

let pendingUpdate: Promise<void> = Promise.resolve()

/** 新请求开始前等待上一条回复的记忆提取，最多等待 timeoutMs */
export const waitForMemoryUpdate = async (timeoutMs = 5000) => {
  if (!useSettings.getState().memoryEnabled) {
    return
  }
  await Promise.race([
    pendingUpdate,
    new Promise<void>((resolve) => {
      setTimeout(resolve, timeoutMs)
    }),
  ])
}

/** 系统提示词：优先使用设置中的自定义提示词，开启记忆时追加长期记忆上下文 */
export const resolveSystemPrompt = (defaultPrompt: string): string => {
  const { systemPrompt, memoryEnabled } = useSettings.getState()
  const prompt = systemPrompt.trim() || defaultPrompt
  if (!memoryEnabled) {
    return prompt
  }
  const memories = useMemory.getState().memories
  if (memories.length === 0) {
    return prompt
  }
  const context = `${translate('memoryContextIntro')}\n${memories.map((item) => `- ${item}`).join('\n')}`
  return `${prompt}\n\n${context}`
}

const parseMemoryOutput = (raw: string): string[] | null => {
  const text = raw.trim()
  if (!text) {
    return null
  }
  const cleaned = text
    .replace(/^```(?:json|text|markdown)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim()
  if (!cleaned) {
    return null
  }
  if (cleaned.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(cleaned)
      if (Array.isArray(parsed)) {
        return normalizeMemories(parsed.filter((item): item is string => typeof item === 'string'))
      }
    } catch {
      // 继续按行解析
    }
  }
  if (cleaned.length <= 40 && /^(无|暂无|没有|none|nothing|empty)/i.test(cleaned)) {
    return []
  }
  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[-*•]\s+/.test(line))
  if (lines.length === 0) {
    return null
  }
  const items = lines.map((line) => line.replace(/^[-*•]\s+/, '').trim())
  if (items.every((item) => /^(无|暂无|没有|none|nothing|empty)[。.!！]?$/i.test(item))) {
    return []
  }
  return normalizeMemories(items)
}

const collectMemoryReply = async (
  questionText: string,
  replyText: string,
  signal: AbortSignal
): Promise<string | null> => {
  const existing = useMemory.getState().memories
  const userContent = [
    '已保存的跨会话记忆：',
    existing.length > 0 ? existing.map((item) => `- ${item}`).join('\n') : '（暂无）',
    '',
    '最新一轮对话：',
    `用户：${questionText}`,
    `助手：${replyText}`,
    '',
    MEMORY_EXTRACT_PROMPT,
  ].join('\n')
  const custom = getCustomLlmConfig()
  let output = ''
  if (custom) {
    const messages = [
      { role: 'system' as const, content: MEMORY_SYSTEM_PROMPT },
      { role: 'user' as const, content: userContent },
    ]
    const events = streamOpenAIChat(custom, messages, signal)
    for await (const event of events) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        output += event.delta.text
      }
    }
    return output
  }
  const { apiKey, deepseekModel } = useSettings.getState()
  if (!apiKey) {
    return null
  }
  const events: AsyncGenerator<MessageStreamEvent> = streamMessage(
    apiKey,
    {
      model: deepseekModel,
      system: MEMORY_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userContent }],
      thinking: { type: 'disabled' },
      tools: [],
      safety_check: { level: 'high' },
    },
    signal
  )
  for await (const event of events) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      output += event.delta.text
    }
  }
  return output
}

const updateMemories = async (questionText: string, replyText: string) => {
  const epoch = memoryEpoch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), MEMORY_TIMEOUT_MS)
  try {
    const output = await collectMemoryReply(questionText, replyText, controller.signal)
    if (output === null) {
      return
    }
    const memories = parseMemoryOutput(output)
    if (
      memories !== null &&
      epoch === memoryEpoch &&
      useSettings.getState().memoryEnabled
    ) {
      writeMemories(memories)
    }
  } catch {
    // 记忆提取失败不影响正常对话，下次对话继续尝试
  } finally {
    clearTimeout(timer)
  }
}

/** 回复完成后异步提取并更新跨会话记忆；记忆关闭、回复为空或拒绝回答时跳过 */
export const queueMemoryUpdate = (question: UserMessage, reply: AssistantMessage) => {
  if (!useSettings.getState().memoryEnabled || reply.status !== 'done') {
    return
  }
  if (reply.stopReason === 'refusal') {
    return
  }
  const replyText = getReplyText(reply).trim()
  const questionText = question.content.trim() || question.files.map((file) => file.name).join('、')
  if (!replyText || !questionText) {
    return
  }
  pendingUpdate = pendingUpdate
    .then(() => updateMemories(questionText, replyText))
    .catch(() => {})
}
