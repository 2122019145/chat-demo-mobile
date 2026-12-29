import { parseLocalFileId } from '../../utils/localFileId.js'
import type { OpenAIContentPart, OpenAIMessage } from '../api/openai.js'
import type { AssistantBlockParam, FileBlockParam, MessageParam, TextBlockParam } from '../api/types.js'
import { loadFile } from './db.js'

const MAX_TEXT_ATTACHMENT = 20_000

const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

const isTextMime = (mime: string) => {
  const type = mime.toLowerCase()
  return (
    type.startsWith('text/') ||
    type.includes('json') ||
    type.includes('xml') ||
    type.includes('javascript') ||
    type.includes('yaml') ||
    type.includes('toml') ||
    type.includes('x-sh')
  )
}

const readDocumentText = async (blob: Blob): Promise<string | null> => {
  if (!isTextMime(blob.type)) {
    return null
  }
  try {
    const text = await blob.text()
    return text.slice(0, MAX_TEXT_ATTACHMENT)
  } catch {
    return null
  }
}

const resolveFileBlob = async (fileId: string): Promise<Blob | null> => {
  const localId = parseLocalFileId(fileId)
  if (!localId) {
    return null
  }
  try {
    return (await loadFile(localId)) ?? null
  } catch {
    return null
  }
}

const convertUserBlocks = async (
  blocks: (FileBlockParam | TextBlockParam)[]
): Promise<OpenAIContentPart[]> => {
  const parts: OpenAIContentPart[] = []
  for (const block of blocks) {
    if (block.type === 'text') {
      parts.push({ type: 'text', text: block.text })
      continue
    }
    const blob = await resolveFileBlob(block.source.file_id)
    if (!blob) {
      continue
    }
    if (block.type === 'image') {
      const url = await blobToDataUrl(blob).catch(() => '')
      if (url) {
        parts.push({ type: 'image_url', image_url: { url } })
      }
      continue
    }
    const text = await readDocumentText(blob)
    if (text) {
      parts.push({ type: 'text', text: `\n\n[附件内容]\n${text}` })
    }
  }
  return parts
}

const toOpenAIUserMessage = async (
  content: Extract<MessageParam, { role: 'user' }>['content']
): Promise<OpenAIMessage | null> => {
  if (typeof content === 'string') {
    return { role: 'user', content }
  }
  const parts = await convertUserBlocks(content)
  if (parts.length === 0) {
    return null
  }
  const hasImage = parts.some((part) => part.type === 'image_url')
  if (hasImage) {
    return { role: 'user', content: parts }
  }
  const text = parts
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('')
  return { role: 'user', content: text }
}

const toOpenAIAssistantMessage = (content: AssistantBlockParam[]) => {
  const text = content
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join('\n\n')
  return text ? ({ role: 'assistant', content: text } as const) : null
}

/** 把现有消息参数转换为 OpenAI Chat Completions 消息；本地附件按图片/文本内联。 */
export const toOpenAIMessages = async (
  messages: MessageParam[],
  system: string,
  extraContext = ''
): Promise<OpenAIMessage[]> => {
  const result: OpenAIMessage[] = [{ role: 'system', content: system }]
  for (const message of messages) {
    if (message.role === 'latest_reminder') {
      continue
    }
    if (message.role === 'user') {
      const converted = await toOpenAIUserMessage(message.content)
      if (converted) {
        result.push(converted)
      }
      continue
    }
    const assistant = toOpenAIAssistantMessage(message.content)
    if (assistant) {
      result.push(assistant)
    }
  }
  if (extraContext.trim()) {
    for (let index = result.length - 1; index >= 0; index -= 1) {
      const message = result[index]
      if (message.role !== 'user') {
        continue
      }
      result[index] =
        typeof message.content === 'string'
          ? { role: 'user', content: `${message.content}\n\n${extraContext}` }
          : {
              role: 'user',
              content: [...message.content, { type: 'text', text: `\n\n${extraContext}` }],
            }
      break
    }
  }
  return result
}
