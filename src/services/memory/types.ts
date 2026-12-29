export type MemoryType =
  | 'preference'
  | 'fact'
  | 'task_state'
  | 'constraint'
  | 'entity'
  | 'event'
  | 'none'

export type MemoryStoredType = Exclude<MemoryType, 'none'>
export type MemoryScore = 0 | 50 | 80 | 95
export type MemoryStatus = 'active' | 'archived' | 'superseded'
export type RawTurnRole = 'user' | 'assistant' | 'summary'

export type EmbeddingProvider = 'openai-compatible' | 'ollama' | 'custom'
export type EmbeddingStatus = 'ok' | 'stale' | 'missing' | 'failed'
export type RecallSource = 'vector' | 'keyword' | 'both'

/** embedding_config：仅保存在本机 localStorage，不进入备份/导出/日志。 */
export type EmbeddingConfig = {
  enabled: boolean
  provider: EmbeddingProvider
  base_url: string
  api_key: string
  model: string
  dimensions: number
  batch_size: number
  timeout_ms: number
  send_memory_content: boolean
}

/** raw_turns：只追加，不更新、不删除。eval_raw 保存评估块原文，content 保存剥离后的正文。 */
export type RawTurn = {
  turn_id: string
  session_id: string
  role: RawTurnRole
  content: string
  eval_raw: string
  created_at: number
}

export type MemoryRecord = {
  id: string
  type: MemoryStoredType
  content: string
  score: MemoryScore
  source_turn_id: string
  confidence: number
  status: MemoryStatus
  created_at: number
  updated_at: number
  ttl: number | null
  superseded_by: string | null
  embedding_model: string | null
  embedding_dim: number | null
  embedding_updated_at: number | null
  embedding_status: EmbeddingStatus
}

export type MemoryVector = {
  memory_id: string
  vector: number[]
  model: string
  dim: number
  updated_at: number
}

/** meta 单例记录，主键固定为 'meta' */
export type MemoryMeta = {
  schema_version: number
  threshold: number
  last_compact_at: number | null
}

export type MemoryBackup = {
  backup_id: string
  created_at: number
  memories: MemoryRecord[]
  meta: MemoryMeta
}

export type MemoryEval = {
  has_memory: boolean
  score: MemoryScore
  type: MemoryType
  content: string
  source_turn_id: string
}

export type StoredSessionSummary = {
  summary_id: string
  session_id: string
  content: string
  source_turn_ids: string[]
  created_at: number
}

export type RecallLogEntry = {
  id: string
  type: MemoryStoredType
  source_turn_id: string
  tokens: number
  source: RecallSource
}

export type RecallLog = {
  id: string
  created_at: number
  session_id: string | null
  query: string
  budget: number
  tokens: number
  entries: RecallLogEntry[]
  omitted: number
  degradation_reason: string | null
}

export type OrganizeAction = 'merge' | 'demote' | 'archive'

export type OrganizeChange = {
  id: string
  action: OrganizeAction
  target_id: string
  merged_ids?: string[]
  before: string
  after: string
  reason: string
}

export type OrganizeProposal = {
  created_at: number
  changes: OrganizeChange[]
  memory_count: number
}

export type MemoryExport = {
  schema_version: number
  exported_at: number
  meta: MemoryMeta
  memories: MemoryRecord[]
  raw_turns: RawTurn[]
  backups: MemoryBackup[]
}
