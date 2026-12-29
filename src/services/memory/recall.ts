import { estimateTokens, sanitizeMemoryContent, tokenize } from './text.js'
import type { MemoryRecord, RecallLogEntry } from './types.js'

export const RECALL_TOP_K = 5

export type RecallSelection = {
  constraints: MemoryRecord[]
  selected: MemoryRecord[]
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

/** 组装注入块并严格限制总预算（含说明文案），每条带 type 与 source_turn_id。 */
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
    entries.push({
      id: memory.id,
      type: memory.type,
      source_turn_id: memory.source_turn_id,
      tokens: estimateTokens(line),
    })
  }
  if (lines.length === 0) {
    return { block: '', entries: [], tokens: 0, omitted }
  }
  const block = [intro, ...lines].join('\n')
  return { block, entries, tokens: estimateTokens(block), omitted }
}
