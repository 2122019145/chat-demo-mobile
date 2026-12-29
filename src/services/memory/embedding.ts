import type { EmbeddingConfig, MemoryRecord, MemoryVector } from './types.js'

export type EmbeddingErrorCode =
  | 'config'
  | 'timeout'
  | 'network'
  | 'http'
  | 'protocol'
  | 'dimension'

export class EmbeddingError extends Error {
  readonly code: EmbeddingErrorCode
  readonly status?: number

  constructor(code: EmbeddingErrorCode, message: string, status?: number) {
    super(message)
    this.name = 'EmbeddingError'
    this.code = code
    this.status = status
  }
}

export type EmbeddingRequestOptions = {
  retries?: number
  signal?: AbortSignal
}

export type EmbeddingConnectionResult = {
  dim: number
  ms: number
  model: string
}

const RETRY_BASE_DELAY_MS = 300

const trimBase = (baseUrl: string): string => baseUrl.trim().replace(/\/+$/, '')

export const isEmbeddingConfigured = (config: EmbeddingConfig): boolean =>
  Boolean(config.base_url.trim() && config.model.trim())

/** 只有开启、允许发送记忆内容且配置完整时才启用向量召回与索引。 */
export const isEmbeddingActive = (config: EmbeddingConfig): boolean =>
  config.enabled && config.send_memory_content && isEmbeddingConfigured(config)

export const embeddingEndpoint = (config: EmbeddingConfig): string => {
  const base = trimBase(config.base_url)
  if (!base) {
    return ''
  }
  if (config.provider === 'ollama') {
    return /\/api\/embed$/i.test(base) ? base : `${base}/api/embed`
  }
  if (config.provider === 'custom') {
    return base
  }
  if (/\/embeddings$/i.test(base)) {
    return base
  }
  try {
    const url = new URL(base)
    if (!url.pathname || url.pathname === '/') {
      return `${base}/v1/embeddings`
    }
  } catch {
    // 非法地址交由请求阶段返回 network 错误
  }
  return `${base}/embeddings`
}

export const redactSecret = (text: string, apiKey = ''): string => {
  let result = text
  const secret = apiKey.trim()
  if (secret) {
    result = result.split(secret).join('[REDACTED]')
  }
  return result
    .replace(/\bsk-[A-Za-z0-9_-]{6,}\b/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
}

const isFiniteNumberArray = (value: unknown): value is number[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((item) => typeof item === 'number' && Number.isFinite(item))

const parseVectors = (provider: EmbeddingConfig['provider'], payload: unknown, count: number) => {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new EmbeddingError('protocol', 'embedding response is not an object')
  }
  const record = payload as Record<string, unknown>
  let vectors: unknown[] | null = null
  if (provider === 'ollama') {
    if (Array.isArray(record.embeddings)) {
      vectors = record.embeddings
    } else if (isFiniteNumberArray(record.embedding)) {
      vectors = [record.embedding]
    }
  } else if (Array.isArray(record.data)) {
    const items = record.data
      .map((item, index) => {
        if (typeof item !== 'object' || item === null) {
          return null
        }
        const entry = item as Record<string, unknown>
        if (!isFiniteNumberArray(entry.embedding)) {
          return null
        }
        return {
          index: typeof entry.index === 'number' ? entry.index : index,
          embedding: entry.embedding,
        }
      })
      .filter((item): item is { index: number; embedding: number[] } => item !== null)
    if (items.length > 0) {
      vectors = items.sort((a, b) => a.index - b.index).map((item) => item.embedding)
    }
  }
  if (!vectors && Array.isArray(record.embeddings)) {
    vectors = record.embeddings
  }
  if (!vectors && isFiniteNumberArray(record.embedding)) {
    vectors = [record.embedding]
  }
  if (!vectors || vectors.length !== count || !vectors.every(isFiniteNumberArray)) {
    throw new EmbeddingError('protocol', 'embedding response vector count or format is invalid')
  }
  return vectors
}

const requestOnce = async (
  config: EmbeddingConfig,
  texts: string[],
  signal?: AbortSignal
): Promise<number[][]> => {
  const endpoint = embeddingEndpoint(config)
  if (!endpoint || !config.model.trim()) {
    throw new EmbeddingError('config', 'embedding base_url and model are required')
  }
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, config.timeout_ms)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    }
    if (config.api_key.trim()) {
      headers.Authorization = `Bearer ${config.api_key.trim()}`
    }
    const body =
      config.provider === 'ollama'
        ? { model: config.model, input: texts }
        : {
            model: config.model,
            input: texts,
            ...(config.dimensions > 0 ? { dimensions: config.dimensions } : {}),
          }
    let response: Response
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      })
    } catch (error) {
      if (timedOut) {
        throw new EmbeddingError(
          'timeout',
          `embedding request timed out after ${config.timeout_ms}ms`
        )
      }
      if (signal?.aborted) {
        throw new EmbeddingError('network', 'embedding request aborted')
      }
      const message = error instanceof Error ? error.message : String(error)
      throw new EmbeddingError('network', redactSecret(message, config.api_key))
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new EmbeddingError(
        'http',
        redactSecret(
          `embedding request failed with HTTP ${response.status} ${text}`.trim(),
          config.api_key
        ).slice(0, 300),
        response.status
      )
    }
    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      throw new EmbeddingError('protocol', 'embedding response is not valid JSON')
    }
    const vectors = parseVectors(config.provider, payload, texts.length)
    if (config.dimensions > 0) {
      const wrong = vectors.find((vector) => vector.length !== config.dimensions)
      if (wrong) {
        throw new EmbeddingError(
          'dimension',
          `embedding dimension mismatch: expected ${config.dimensions}, got ${wrong.length}`
        )
      }
    }
    return vectors
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/** 批量计算向量；默认单次请求，索引任务由调用方传入 retries 上限。 */
export const embedTexts = async (
  config: EmbeddingConfig,
  texts: string[],
  options: EmbeddingRequestOptions = {}
): Promise<number[][]> => {
  if (texts.length === 0) {
    return []
  }
  const retries = Math.max(0, Math.min(5, Math.round(options.retries ?? 0)))
  const abortError = () => new EmbeddingError('network', 'embedding request aborted')
  let lastError: EmbeddingError = abortError()
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (options.signal?.aborted) {
      throw abortError()
    }
    try {
      return await requestOnce(config, texts, options.signal)
    } catch (error) {
      lastError =
        error instanceof EmbeddingError
          ? error
          : new EmbeddingError('network', redactSecret(String(error), config.api_key))
      if (options.signal?.aborted || attempt >= retries) {
        break
      }
      await new Promise<void>((resolve) => setTimeout(resolve, RETRY_BASE_DELAY_MS * (attempt + 1)))
    }
  }
  throw lastError
}

/** 测试连接只发送固定测试文本，不包含任何记忆内容。 */
export const testEmbeddingConnection = async (
  config: EmbeddingConfig
): Promise<EmbeddingConnectionResult> => {
  if (!isEmbeddingConfigured(config)) {
    throw new EmbeddingError('config', 'embedding base_url and model are required')
  }
  const started = Date.now()
  const [vector] = await embedTexts(config, ['embedding connection test'], { retries: 0 })
  return { dim: vector.length, ms: Date.now() - started, model: config.model }
}

export const cosineSimilarity = (a: readonly number[], b: readonly number[]): number => {
  if (a.length === 0 || a.length !== b.length) {
    return 0
  }
  let dot = 0
  let normA = 0
  let normB = 0
  for (let index = 0; index < a.length; index += 1) {
    const x = a[index]
    const y = b[index]
    dot += x * y
    normA += x * x
    normB += y * y
  }
  if (normA === 0 || normB === 0) {
    return 0
  }
  return dot / Math.sqrt(normA * normB)
}

/** 向量属于当前配置的模型/维度且卡片状态为 ok 时才算可用。 */
export const isVectorUsable = (
  memory: MemoryRecord,
  vector: MemoryVector | undefined,
  config: EmbeddingConfig
): boolean => {
  if (!vector || !config.model.trim()) {
    return false
  }
  if (memory.embedding_status !== 'ok') {
    return false
  }
  if (vector.model !== config.model || vector.dim !== vector.vector.length || vector.dim <= 0) {
    return false
  }
  if (memory.embedding_model !== vector.model || memory.embedding_dim !== vector.dim) {
    return false
  }
  if (config.dimensions > 0 && vector.dim !== config.dimensions) {
    return false
  }
  return true
}
