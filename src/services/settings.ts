import { create } from 'zustand'
import type { TtsVoice } from './api/speech.js'
import type { ChatModel } from './api/types.js'
import { normalizeLocation, type UserLocation } from './location.js'
import type { EmbeddingConfig, EmbeddingProvider } from './memory/types.js'

export type Locale = 'zh-CN' | 'en-US'

/** 主题偏好；默认跟随系统 */
export type ThemePreference = 'light' | 'dark' | 'system'

export type CustomEndpointLlm = { baseUrl: string; apiKey: string; model: string }
export type CustomEndpointTts = {
  baseUrl: string
  apiKey: string
  model: string
  voice: string
}
export type CustomEndpointSearch = { baseUrl: string; apiKey: string }
export type CustomEndpoints = {
  enabled: boolean
  llm: CustomEndpointLlm
  tts: CustomEndpointTts
  search: CustomEndpointSearch
}

/** 本机设置，存 localStorage：API Key、兼容端点、系统提示词、跨会话记忆、语言、主题、位置、朗读音色、开关、侧边栏状态 */
type Settings = {
  apiKey: string | null
  customEndpoints: CustomEndpoints
  deepseekModel: ChatModel
  visionWithFlash: boolean
  systemPrompt: string
  memoryEnabled: boolean
  memoryThreshold: number
  memoryRecallBudget: number
  embeddingConfig: EmbeddingConfig
  locale: Locale
  themePreference: ThemePreference
  location: UserLocation | null
  ttsVoice: TtsVoice
  thinking: boolean
  search: boolean
  siderCollapsed: boolean
}

const KEYS = {
  apiKey: 'chat-demo:api-key',
  customEndpoints: 'chat-demo:custom-endpoints',
  deepseekModel: 'chat-demo:deepseek-model',
  visionWithFlash: 'chat-demo:vision-with-flash',
  systemPrompt: 'chat-demo:system-prompt',
  memoryEnabled: 'chat-demo:cross-session-memory',
  memoryThreshold: 'chat-demo:memory-threshold',
  memoryRecallBudget: 'chat-demo:memory-recall-budget',
  embeddingConfig: 'chat-demo:embedding-config',
  locale: 'chat-demo:locale',
  location: 'chat-demo:location',
  themePreference: 'chat-demo:theme-preference',
  ttsVoice: 'chat-demo:tts-voice',
  thinking: 'chat-demo:thinking',
  search: 'chat-demo:search',
  siderCollapsed: 'chat-demo:sider-collapsed',
} as const

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  } catch {
    // 存储不可用时只在内存中生效
  }
}

/** 位置选择模式跟随浏览器语言，与应用内选择的界面语言无关。 */
export const isChineseBrowser = (): boolean =>
  (typeof navigator === 'undefined' ? 'zh' : navigator.language).toLowerCase().startsWith('zh')

const initialLocale = (): Locale => {
  const saved = read(KEYS.locale)
  if (saved === 'zh-CN' || saved === 'en-US') {
    return saved
  }
  return isChineseBrowser() ? 'zh-CN' : 'en-US'
}

const initialLocation = (): UserLocation | null => {
  try {
    const location = normalizeLocation(JSON.parse(read(KEYS.location) ?? 'null'))
    if (!location) {
      return null
    }
    return isChineseBrowser()
      ? location.region === 'CN' && location.province
        ? location
        : null
      : { region: location.region }
  } catch {
    return null
  }
}

/** 未保存过时跟随系统 */
const initialThemePreference = (): ThemePreference => {
  const saved = read(KEYS.themePreference)
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

/** 未保存过时使用服务端默认音色 stella（海星） */
const initialTtsVoice = (): TtsVoice => (read(KEYS.ttsVoice) === 'tide' ? 'tide' : 'stella')

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const readString = (source: Record<string, unknown>, key: string): string => {
  const value = source[key]
  return typeof value === 'string' ? value : ''
}

const emptyCustomEndpoints = (): CustomEndpoints => ({
  enabled: false,
  llm: { baseUrl: '', apiKey: '', model: '' },
  tts: { baseUrl: '', apiKey: '', model: '', voice: '' },
  search: { baseUrl: '', apiKey: '' },
})

const readCustomEndpoints = (raw: string | null): CustomEndpoints => {
  if (!raw) {
    return emptyCustomEndpoints()
  }
  try {
    const data: unknown = JSON.parse(raw)
    if (!isRecord(data)) {
      return emptyCustomEndpoints()
    }
    const llm = isRecord(data.llm) ? data.llm : {}
    const tts = isRecord(data.tts) ? data.tts : {}
    const search = isRecord(data.search) ? data.search : {}
    return {
      enabled: data.enabled === true,
      llm: {
        baseUrl: readString(llm, 'baseUrl'),
        apiKey: readString(llm, 'apiKey'),
        model: readString(llm, 'model'),
      },
      tts: {
        baseUrl: readString(tts, 'baseUrl'),
        apiKey: readString(tts, 'apiKey'),
        model: readString(tts, 'model'),
        voice: readString(tts, 'voice'),
      },
      search: {
        baseUrl: readString(search, 'baseUrl'),
        apiKey: readString(search, 'apiKey'),
      },
    }
  } catch {
    return emptyCustomEndpoints()
  }
}

const initialCustomEndpoints = (): CustomEndpoints =>
  readCustomEndpoints(read(KEYS.customEndpoints))

const initialDeepseekModel = (): ChatModel =>
  read(KEYS.deepseekModel) === 'deepseek-v4-pro' ? 'deepseek-v4-pro' : 'deepseek-flash'

const initialMemoryThreshold = (): number => {
  const value = Number(read(KEYS.memoryThreshold))
  return Number.isFinite(value) && value >= 0 && value <= 100 ? value : 90
}

const initialMemoryRecallBudget = (): number => {
  const value = Number(read(KEYS.memoryRecallBudget))
  return Number.isFinite(value) && value >= 100 && value <= 8000 ? value : 1200
}

export const DEFAULT_EMBEDDING_CONFIG: EmbeddingConfig = {
  enabled: false,
  provider: 'openai-compatible',
  base_url: '',
  api_key: '',
  model: '',
  dimensions: 0,
  batch_size: 8,
  timeout_ms: 15000,
  send_memory_content: false,
}

const EMBEDDING_PROVIDERS: readonly EmbeddingProvider[] = ['openai-compatible', 'ollama', 'custom']

const clampInt = (value: unknown, fallback: number, min: number, max: number): number => {
  const number = Number(value)
  if (!Number.isFinite(number)) {
    return fallback
  }
  return Math.min(max, Math.max(min, Math.round(number)))
}

export const normalizeEmbeddingConfig = (value: unknown): EmbeddingConfig => {
  const source = isRecord(value) ? value : {}
  const provider = EMBEDDING_PROVIDERS.includes(source.provider as EmbeddingProvider)
    ? (source.provider as EmbeddingProvider)
    : DEFAULT_EMBEDDING_CONFIG.provider
  return {
    enabled: source.enabled === true,
    provider,
    base_url: readString(source, 'base_url').trim(),
    api_key: readString(source, 'api_key').trim(),
    model: readString(source, 'model').trim(),
    dimensions: clampInt(source.dimensions, DEFAULT_EMBEDDING_CONFIG.dimensions, 0, 8192),
    batch_size: clampInt(source.batch_size, DEFAULT_EMBEDDING_CONFIG.batch_size, 1, 64),
    timeout_ms: clampInt(source.timeout_ms, DEFAULT_EMBEDDING_CONFIG.timeout_ms, 1000, 120000),
    send_memory_content: source.send_memory_content === true,
  }
}

const initialEmbeddingConfig = (): EmbeddingConfig => {
  const raw = read(KEYS.embeddingConfig)
  if (!raw) {
    return { ...DEFAULT_EMBEDDING_CONFIG }
  }
  try {
    return normalizeEmbeddingConfig(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_EMBEDDING_CONFIG }
  }
}

export const useSettings = create<Settings>(() => ({
  apiKey: read(KEYS.apiKey),
  customEndpoints: initialCustomEndpoints(),
  deepseekModel: initialDeepseekModel(),
  visionWithFlash: read(KEYS.visionWithFlash) === 'true',
  systemPrompt: read(KEYS.systemPrompt) ?? '',
  memoryEnabled: read(KEYS.memoryEnabled) === 'true',
  memoryThreshold: initialMemoryThreshold(),
  memoryRecallBudget: initialMemoryRecallBudget(),
  embeddingConfig: initialEmbeddingConfig(),
  locale: initialLocale(),
  location: initialLocation(),
  themePreference: initialThemePreference(),
  ttsVoice: initialTtsVoice(),
  thinking: read(KEYS.thinking) === 'true',
  search: read(KEYS.search) === 'true',
  siderCollapsed: read(KEYS.siderCollapsed) === 'true',
}))

export const setLocale = (locale: Locale) => {
  write(KEYS.locale, locale)
  useSettings.setState({ locale })
}

export const setLocation = (value: UserLocation | null) => {
  const location = normalizeLocation(value)
  write(KEYS.location, location ? JSON.stringify(location) : null)
  useSettings.setState({ location })
}

export const setThemePreference = (themePreference: ThemePreference) => {
  write(KEYS.themePreference, themePreference)
  useSettings.setState({ themePreference })
}

export const setTtsVoice = (ttsVoice: TtsVoice) => {
  write(KEYS.ttsVoice, ttsVoice)
  useSettings.setState({ ttsVoice })
}

export const setApiKey = (apiKey: string | null) => {
  write(KEYS.apiKey, apiKey)
  useSettings.setState({ apiKey })
}

export const setThinking = (thinking: boolean) => {
  write(KEYS.thinking, String(thinking))
  useSettings.setState({ thinking })
}

export const setSearch = (search: boolean) => {
  write(KEYS.search, String(search))
  useSettings.setState({ search })
}

export const setSiderCollapsed = (siderCollapsed: boolean) => {
  write(KEYS.siderCollapsed, String(siderCollapsed))
  useSettings.setState({ siderCollapsed })
}

export const setSystemPrompt = (systemPrompt: string) => {
  write(KEYS.systemPrompt, systemPrompt)
  useSettings.setState({ systemPrompt })
}

export const setMemoryEnabled = (memoryEnabled: boolean) => {
  write(KEYS.memoryEnabled, String(memoryEnabled))
  useSettings.setState({ memoryEnabled })
}

export const setMemoryThreshold = (memoryThreshold: number) => {
  const value = Number.isFinite(memoryThreshold)
    ? Math.min(100, Math.max(0, Math.round(memoryThreshold)))
    : 90
  write(KEYS.memoryThreshold, String(value))
  useSettings.setState({ memoryThreshold: value })
}

export const setMemoryRecallBudget = (memoryRecallBudget: number) => {
  const value = Number.isFinite(memoryRecallBudget)
    ? Math.min(8000, Math.max(100, Math.round(memoryRecallBudget)))
    : 1200
  write(KEYS.memoryRecallBudget, String(value))
  useSettings.setState({ memoryRecallBudget: value })
}

export const setEmbeddingConfig = (embeddingConfig: EmbeddingConfig) => {
  const normalized = normalizeEmbeddingConfig(embeddingConfig)
  write(KEYS.embeddingConfig, JSON.stringify(normalized))
  useSettings.setState({ embeddingConfig: normalized })
}

export const getEmbeddingConfig = (): EmbeddingConfig => useSettings.getState().embeddingConfig

export const setDeepseekModel = (deepseekModel: ChatModel) => {
  write(KEYS.deepseekModel, deepseekModel)
  useSettings.setState({ deepseekModel })
}

export const setVisionWithFlash = (visionWithFlash: boolean) => {
  write(KEYS.visionWithFlash, String(visionWithFlash))
  useSettings.setState({ visionWithFlash })
}

/** 当前模型是否支持图片输入：自定义端点自行处理；DeepSeek v4-pro 需开启 v4.1 flash 识图 */
export const supportsImageInput = (): boolean => {
  if (getCustomLlmConfig()) {
    return true
  }
  const { apiKey, deepseekModel, visionWithFlash } = useSettings.getState()
  if (!apiKey) {
    return false
  }
  return deepseekModel !== 'deepseek-v4-pro' || visionWithFlash
}

export const setCustomEndpointsEnabled = (enabled: boolean) => {
  const customEndpoints = { ...useSettings.getState().customEndpoints, enabled }
  write(KEYS.customEndpoints, JSON.stringify(customEndpoints))
  useSettings.setState({ customEndpoints })
}

export const updateCustomEndpoint = <K extends 'llm' | 'tts' | 'search'>(
  section: K,
  patch: Partial<CustomEndpoints[K]>
) => {
  const current = useSettings.getState().customEndpoints
  const customEndpoints: CustomEndpoints = {
    ...current,
    [section]: { ...current[section], ...patch },
  }
  write(KEYS.customEndpoints, JSON.stringify(customEndpoints))
  useSettings.setState({ customEndpoints })
}

export const getCustomLlmConfig = (): CustomEndpointLlm | null => {
  const { enabled, llm } = useSettings.getState().customEndpoints
  const baseUrl = llm.baseUrl.trim()
  const model = llm.model.trim()
  if (!enabled || !baseUrl || !model) {
    return null
  }
  return { baseUrl, apiKey: llm.apiKey.trim(), model }
}

export const getCustomTtsConfig = (): CustomEndpointTts | null => {
  const { enabled, tts } = useSettings.getState().customEndpoints
  const baseUrl = tts.baseUrl.trim()
  const model = tts.model.trim()
  if (!enabled || !baseUrl || !model) {
    return null
  }
  return {
    baseUrl,
    apiKey: tts.apiKey.trim(),
    model,
    voice: tts.voice.trim() || 'alloy',
  }
}

export const getCustomSearchConfig = (): CustomEndpointSearch => {
  const { search } = useSettings.getState().customEndpoints
  return { baseUrl: search.baseUrl.trim(), apiKey: search.apiKey.trim() }
}

export const isChatConfigured = (): boolean =>
  Boolean(useSettings.getState().apiKey || getCustomLlmConfig())
