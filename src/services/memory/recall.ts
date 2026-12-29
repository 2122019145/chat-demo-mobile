import { cosineSimilarity } from './embedding.js'
import { estimateTokens, sanitizeMemoryContent, tokenize } from './text.js'
import type { MemoryRecord, MemoryVector, RecallLogEntry, RecallSource } from './types.js'

export const RECALL_TOP_K = 5
export const VECTOR_MIN_SIMILARITY = 0.2

export type RecallSelection = {
  constraints: MemoryRecord[]
  selected: MemoryRecord[]
  /** 命中来源：constraint 固定 keyword；其余为 vector / keyword / both。 */
  sources?: Record<string, RecallSource>
}

export type VectorRecallHit = {
  memory: MemoryRecord
  similarity: number
}

export type RecallResult = {
  block: string
  entries: RecallLogEntry[]
  tokens: number
  omitted: number
}

const isExpired = (memory: MemoryRecord, now: number): boolean =>
  memory.ttl !== null && memory.ttl <= now

const relevance = (memory: MemoryRecord, queryTokens: ReadonlySet<string>): number => {
  if (queryTokens.size === 0) {
    return 0
  }
  const memoryTokens = new Set(tokenize(memory.content))
  if (memoryTokens.size === 0) {
    return 0
  }
  let overlap = 0
  for (const token of queryTokens) {
    if (memoryTokens.has(token)) {
      overlap += 1
    }
  }
  if (overlap === 0) {
    return 0
  }
  return overlap / Math.sqrt(memoryTokens.size * queryTokens.size)
}

/** constraint 全量保留；其余类型按关键词相关性召回 top 3~5，不注入全量记忆。 */
export const selectRecallMemories = (
  memories: readonly MemoryRecord[],
  query: string,
  now: number
): RecallSelection => {
  const active = memories.filter((memory) => memory.status === 'active' && !isExpired(memory, now))
  const constraints = active.filter((memory) => memory.type === 'constraint')
  const queryTokens = new Set(tokenize(query))
  const selected = active
    .filter((memory) => memory.type !== 'constraint')
    .map((memory) => ({ memory, score: relevance(memory, queryTokens) }))
    .filter((item) => item.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.memory.confidence - a.memory.confidence ||
        b.memory.updated_at - a.memory.updated_at
    )
    .slice(0, RECALL_TOP_K)
    .map((item) => item.memory)
  return { constraints, selected }
}

const recallLine = (memory: MemoryRecord): string =>
  `- [${memory.type} | ${memory.source_turn_id}] ${sanitizeMemoryContent(memory.content)}`

/** 余弦 topK 与关键词召回合并去重；constraint 不参与向量。 */
export const mergeHybridRecall = (
  keywordSelection: RecallSelection,
  vectorHits: readonly VectorRecallHit[]
): RecallSelection => {
  const keywordRank = new Map(keywordSelection.selected.map((memory, index) => [memory.id, index]))
  const vectorSimilarity = new Map<string, number>()
  const records = new Map<string, MemoryRecord>()
  for (const memory of keywordSelection.selected) {
    if (memory.status === 'active' && memory.type !== 'constraint') {
      records.set(memory.id, memory)
    }
  }
  for (const hit of vectorHits) {
    if (
      hit.memory.status !== 'active' ||
      hit.memory.type === 'constraint' ||
      hit.similarity < VECTOR_MIN_SIMILARITY
    ) {
      continue
    }
    records.set(hit.memory.id, hit.memory)
    vectorSimilarity.set(
      hit.memory.id,
      Math.max(vectorSimilarity.get(hit.memory.id) ?? 0, hit.similarity)
    )
  }
  const keywordCount = Math.max(1, keywordSelection.selected.length)
  const sources: Record<string, RecallSource> = {}
  const merged = [...records.values()]
    .map((memory) => {
      const hasKeyword = keywordRank.has(memory.id)
      const hasVector = vectorSimilarity.has(memory.id)
      const keywordScore = hasKeyword ? 1 - (keywordRank.get(memory.id) ?? 0) / keywordCount : 0
      const vectorScore = vectorSimilarity.get(memory.id) ?? 0
      const source: RecallSource =
        hasKeyword && hasVector ? 'both' : hasVector ? 'vector' : 'keyword'
      sources[memory.id] = source
      const score =
        source === 'both'
          ? 0.5 + (keywordScore + vectorScore) / 2
          : source === 'vector'
            ? vectorScore * 0.9
            : keywordScore * 0.8
      return { memory, score }
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.memory.confidence - a.memory.confidence ||
        b.memory.updated_at - a.memory.updated_at
    )
    .map((item) => item.memory)
  return { constraints: keywordSelection.constraints, selected: merged, sources }
}

/** 在当前可用向量与查询向量之间取余弦 topK；仅做纯计算，不发起请求。 */
export const rankVectorHits = (
  memories: readonly MemoryRecord[],
  vectors: ReadonlyMap<string, MemoryVector>,
  queryVector: readonly number[],
  limit = RECALL_TOP_K
): VectorRecallHit[] => {
  if (queryVector.length === 0) {
    return []
  }
  return memories
    .filter((memory) => memory.status === 'active' && memory.type !== 'constraint')
    .flatMap((memory) => {
      const vector = vectors.get(memory.id)
      if (!vector || vector.dim !== queryVector.length) {
        return []
      }
      const similarity = cosineSimilarity(queryVector, vector.vector)
      return similarity >= VECTOR_MIN_SIMILARITY ? [{ memory, similarity }] : []
    })
    .sort(
      (a, b) =>
        b.similarity - a.similarity ||
        b.memory.confidence - a.memory.confidence ||
        b.memory.updated_at - a.memory.updated_at
    )
    .slice(0, limit)
}

/** 组装注入块并严格限制总预算（含说明文案），每条带 type、source_turn_id 与命中来源。 */
export const formatRecallBlock = (
  selection: RecallSelection,
  intro: string,
  budgetTokens: number
): RecallResult => {
  const ordered = [...selection.constraints, ...selection.selected]
  if (ordered.length === 0 || budgetTokens <= 0) {
    return { block: '', entries: [], tokens: 0, omitted: ordered.length }
  }
  const lines: string[] = []
  const entries: RecallLogEntry[] = []
  let omitted = 0
  for (const [index, memory] of ordered.entries()) {
    const line = recallLine(memory)
    const candidate = [intro, ...lines, line].join('\n')
    if (estimateTokens(candidate) > budgetTokens) {
      omitted += ordered.length - index
      break
    }
    lines.push(line)
    const source: RecallSource =
      memory.type === 'constraint' ? 'keyword' : (selection.sources?.[memory.id] ?? 'keyword')
    entries.push({
      id: memory.id,
      type: memory.type,
      source_turn_id: memory.source_turn_id,
      tokens: estimateTokens(line),
      source,
    })
  }
  if (lines.length === 0) {
    return { block: '', entries: [], tokens: 0, omitted }
  }
  const block = [intro, ...lines].join('\n')
  return { block, entries, tokens: estimateTokens(block), omitted }
}
