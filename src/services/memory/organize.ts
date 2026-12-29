import { sanitizeMemoryContent, tokenize } from './text.js'
import type { MemoryRecord, OrganizeChange, OrganizeProposal } from './types.js'

const normalize = (value: string): string =>
  sanitizeMemoryContent(value)
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')

const jaccard = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => {
  if (a.size === 0 || b.size === 0) {
    return 0
  }
  let common = 0
  for (const token of a) {
    if (b.has(token)) {
      common += 1
    }
  }
  return common / (a.size + b.size - common)
}

const isSimilar = (a: MemoryRecord, b: MemoryRecord): boolean => {
  if (a.type !== b.type) {
    return false
  }
  if (normalize(a.content) === normalize(b.content)) {
    return true
  }
  return jaccard(new Set(tokenize(a.content)), new Set(tokenize(b.content))) >= 0.6
}

const mergeContent = (target: string, source: string): string => {
  const base = sanitizeMemoryContent(target)
  const extra = sanitizeMemoryContent(source)
  if (!extra || base.toLowerCase().includes(extra.toLowerCase())) {
    return base
  }
  if (extra.toLowerCase().includes(base.toLowerCase())) {
    return extra
  }
  return sanitizeMemoryContent(`${base}；${extra}`, 480)
}

/**
 * 只生成 diff 提案，不修改数据。constraint 不参与自动整理。
 * - merge：同类型且内容相同/高度相似的 active 记忆，保留较新的卡片，其余 superseded；
 * - archive：TTL 已过期的 task_state；
 * - demote：confidence < 0.8 的非 constraint 记忆降为 score=50 / confidence=0.5。
 */
export const buildOrganizeProposal = (
  memories: readonly MemoryRecord[],
  now = Date.now()
): OrganizeProposal => {
  const active = memories.filter((memory) => memory.status === 'active')
  const changes: OrganizeChange[] = []
  const mergedInto = new Map<string, { target: MemoryRecord; contents: string[] }>()
  const handled = new Set<string>()

  for (const memory of active) {
    if (memory.type === 'constraint') {
      continue
    }
    if (memory.ttl !== null && memory.ttl <= now) {
      handled.add(memory.id)
      changes.push({
        id: `archive:${memory.id}`,
        action: 'archive',
        target_id: memory.id,
        before: memory.content,
        after: 'status=archived',
        reason: 'task_state TTL expired',
      })
    }
  }

  const mergeCandidates = active
    .filter((memory) => !handled.has(memory.id) && memory.type !== 'constraint')
    .sort((a, b) => b.updated_at - a.updated_at || b.created_at - a.created_at)

  for (const target of mergeCandidates) {
    if (handled.has(target.id)) {
      continue
    }
    const group = mergedInto.get(target.id) ?? { target, contents: [target.content] }
    for (const source of mergeCandidates) {
      if (source.id === target.id || handled.has(source.id)) {
        continue
      }
      if (!isSimilar(group.target, source)) {
        continue
      }
      handled.add(source.id)
      const before = group.target.content
      const merged = mergeContent(before, source.content)
      group.target = { ...group.target, content: merged }
      group.contents = [merged]
      mergedInto.set(target.id, group)
      changes.push({
        id: `merge:${target.id}:${source.id}`,
        action: 'merge',
        target_id: target.id,
        merged_ids: [source.id],
        before,
        after: merged,
        reason: 'duplicate or highly similar memory',
      })
    }
  }

  for (const memory of mergeCandidates) {
    if (handled.has(memory.id)) {
      continue
    }
    if (memory.confidence <= 0.8) {
      changes.push({
        id: `demote:${memory.id}`,
        action: 'demote',
        target_id: memory.id,
        before: `score=${memory.score}, confidence=${memory.confidence.toFixed(2)}`,
        after: 'score=50, confidence=0.50',
        reason: 'low confidence memory',
      })
    }
  }

  return { created_at: now, changes, memory_count: active.length }
}

/** 将已确认的提案应用到新数组；只改状态/内容，不删除任何卡片。 */
export const applyOrganizeToMemories = (
  memories: readonly MemoryRecord[],
  changes: readonly OrganizeChange[],
  now = Date.now()
): MemoryRecord[] => {
  const result = memories.map((memory) => ({ ...memory }))
  const byId = new Map(result.map((memory) => [memory.id, memory]))
  for (const change of changes) {
    const target = byId.get(change.target_id)
    if (!target) {
      continue
    }
    if (change.action === 'merge') {
      target.content = sanitizeMemoryContent(change.after, 480)
      target.updated_at = now
      for (const mergedId of change.merged_ids ?? []) {
        const source = byId.get(mergedId)
        if (!source || source.type === 'constraint') {
          continue
        }
        source.status = 'superseded'
        source.superseded_by = target.id
        source.updated_at = now
      }
      continue
    }
    if (change.action === 'demote') {
      target.score = 50
      target.confidence = 0.5
      target.updated_at = now
      continue
    }
    if (change.action === 'archive' && target.type !== 'constraint') {
      target.status = 'archived'
      target.updated_at = now
    }
  }
  return result
}
