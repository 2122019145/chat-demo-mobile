import { cosineSimilarity } from './embedding.js'
import { sanitizeMemoryContent, tokenize } from './text.js'
import type { MemoryRecord, MemoryVector, OrganizeChange, OrganizeProposal } from './types.js'

export const VECTOR_CLUSTER_THRESHOLD = 0.82

export type VectorCluster = {
  memory_ids: string[]
  memories: MemoryRecord[]
  average_similarity: number
  max_similarity: number
}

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

/** 基于可用向量做高相似度聚类（只聚 active、非 constraint 的记忆）。 */
export const buildVectorClusters = (
  memories: readonly MemoryRecord[],
  vectors: ReadonlyMap<string, MemoryVector>,
  threshold = VECTOR_CLUSTER_THRESHOLD
): VectorCluster[] => {
  const candidates = memories.filter((memory) => {
    if (memory.status !== 'active' || memory.type === 'constraint') {
      return false
    }
    const vector = vectors.get(memory.id)
    return Boolean(vector && vector.dim > 0 && vector.dim === vector.vector.length)
  })
  const parent = new Map(candidates.map((memory) => [memory.id, memory.id]))
  const find = (id: string): string => {
    let root = id
    while (parent.get(root) !== root) {
      root = parent.get(root) ?? root
    }
    let current = id
    while (parent.get(current) !== root) {
      const next = parent.get(current) ?? root
      parent.set(current, root)
      current = next
    }
    return root
  }
  const union = (a: string, b: string) => {
    const rootA = find(a)
    const rootB = find(b)
    if (rootA !== rootB) {
      parent.set(rootB, rootA)
    }
  }
  for (let i = 0; i < candidates.length; i += 1) {
    const a = candidates[i]
    const vectorA = vectors.get(a.id)
    if (!vectorA) {
      continue
    }
    for (let j = i + 1; j < candidates.length; j += 1) {
      const b = candidates[j]
      const vectorB = vectors.get(b.id)
      if (!vectorB || vectorA.dim !== vectorB.dim) {
        continue
      }
      if (cosineSimilarity(vectorA.vector, vectorB.vector) >= threshold) {
        union(a.id, b.id)
      }
    }
  }
  const groups = new Map<string, MemoryRecord[]>()
  for (const memory of candidates) {
    const root = find(memory.id)
    const group = groups.get(root) ?? []
    group.push(memory)
    groups.set(root, group)
  }
  const clusters: VectorCluster[] = []
  for (const group of groups.values()) {
    if (group.length < 2) {
      continue
    }
    let total = 0
    let pairs = 0
    let max = 0
    for (let i = 0; i < group.length; i += 1) {
      const vectorA = vectors.get(group[i].id)
      if (!vectorA) {
        continue
      }
      for (let j = i + 1; j < group.length; j += 1) {
        const vectorB = vectors.get(group[j].id)
        if (!vectorB || vectorA.dim !== vectorB.dim) {
          continue
        }
        const similarity = cosineSimilarity(vectorA.vector, vectorB.vector)
        total += similarity
        pairs += 1
        max = Math.max(max, similarity)
      }
    }
    clusters.push({
      memory_ids: group.map((memory) => memory.id),
      memories: group,
      average_similarity: pairs > 0 ? total / pairs : 0,
      max_similarity: max,
    })
  }
  return clusters.sort(
    (a, b) => b.max_similarity - a.max_similarity || b.memory_ids.length - a.memory_ids.length
  )
}

/**
 * 只生成 diff 提案，不修改数据。constraint 不参与自动整理。
 * - merge：传入 vectorClusters 时只合并同簇记忆；否则退回同类型文本相似；
 * - archive：TTL 已过期的 task_state；
 * - demote：confidence <= 0.8 的非 constraint 记忆降为 score=50 / confidence=0.5。
 */
export const buildOrganizeProposal = (
  memories: readonly MemoryRecord[],
  now = Date.now(),
  vectorClusters?: readonly VectorCluster[]
): OrganizeProposal => {
  const active = memories.filter((memory) => memory.status === 'active')
  const changes: OrganizeChange[] = []
  const mergedInto = new Map<string, { target: MemoryRecord; contents: string[] }>()
  const handled = new Set<string>()
  const clusterByMemory = new Map<string, number>()
  for (const [index, cluster] of (vectorClusters ?? []).entries()) {
    for (const id of cluster.memory_ids) {
      clusterByMemory.set(id, index)
    }
  }
  const useVectorClusters = clusterByMemory.size > 0
  const shouldMerge = (a: MemoryRecord, b: MemoryRecord): boolean => {
    if (a.type !== b.type) {
      return false
    }
    if (useVectorClusters) {
      return clusterByMemory.has(a.id) && clusterByMemory.get(a.id) === clusterByMemory.get(b.id)
    }
    return isSimilar(a, b)
  }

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
      if (!shouldMerge(group.target, source)) {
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
        reason: useVectorClusters
          ? 'vector similarity cluster'
          : 'duplicate or highly similar memory',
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
      const nextContent = sanitizeMemoryContent(change.after, 480)
      if (nextContent !== target.content) {
        target.content = nextContent
        target.embedding_status = 'missing'
      }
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

const parseJsonChanges = (raw: string): unknown[] | null => {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim()
  if (!cleaned) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(cleaned)
    if (Array.isArray(parsed)) {
      return parsed
    }
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      const changes = (parsed as { changes?: unknown }).changes
      return Array.isArray(changes) ? changes : null
    }
  } catch {
    return null
  }
  return null
}

/** 校验模型针对高相似簇输出的 merge / demote / archive diff，非法项丢弃。 */
export const parseOrganizeModelChanges = (
  raw: string,
  memories: readonly MemoryRecord[],
  vectorClusters: readonly VectorCluster[]
): OrganizeChange[] | null => {
  const items = parseJsonChanges(raw)
  if (!items) {
    return null
  }
  const active = new Map(
    memories
      .filter((memory) => memory.status === 'active' && memory.type !== 'constraint')
      .map((memory) => [memory.id, memory])
  )
  const allowed = new Set(vectorClusters.flatMap((cluster) => cluster.memory_ids))
  const touched = new Set<string>()
  const changes: OrganizeChange[] = []
  for (const item of items) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      continue
    }
    const record = item as Record<string, unknown>
    const action = record.action
    const targetId = typeof record.target_id === 'string' ? record.target_id : ''
    const target = active.get(targetId)
    if (!target || !allowed.has(targetId) || touched.has(targetId)) {
      continue
    }
    const reason =
      typeof record.reason === 'string' && record.reason.trim()
        ? sanitizeMemoryContent(record.reason, 160)
        : 'model suggested change'
    if (action === 'merge') {
      const mergedIds = Array.isArray(record.merged_ids)
        ? record.merged_ids.filter(
            (id): id is string =>
              typeof id === 'string' &&
              id !== targetId &&
              active.has(id) &&
              allowed.has(id) &&
              !touched.has(id)
          )
        : []
      const uniqueIds = [...new Set(mergedIds)]
      if (uniqueIds.length === 0) {
        continue
      }
      const modelContent =
        typeof record.content === 'string' ? sanitizeMemoryContent(record.content, 480) : ''
      const after =
        modelContent ||
        uniqueIds.reduce(
          (content, id) => mergeContent(content, active.get(id)?.content ?? ''),
          target.content
        )
      changes.push({
        id: `merge:${targetId}:${uniqueIds.join(',')}`,
        action: 'merge',
        target_id: targetId,
        merged_ids: uniqueIds,
        before: target.content,
        after,
        reason,
      })
      touched.add(targetId)
      uniqueIds.forEach((id) => touched.add(id))
      continue
    }
    if (action === 'demote') {
      changes.push({
        id: `demote:${targetId}`,
        action: 'demote',
        target_id: targetId,
        before: `score=${target.score}, confidence=${target.confidence.toFixed(2)}`,
        after: 'score=50, confidence=0.50',
        reason,
      })
      touched.add(targetId)
      continue
    }
    if (action === 'archive') {
      changes.push({
        id: `archive:${targetId}`,
        action: 'archive',
        target_id: targetId,
        before: target.content,
        after: 'status=archived',
        reason,
      })
      touched.add(targetId)
    }
  }
  return changes
}

/** 合并模型 diff 与确定性非合并项（过期/低置信），避免重复操同一卡片。 */
export const combineOrganizeChanges = (
  base: OrganizeProposal,
  modelChanges: readonly OrganizeChange[],
  now = Date.now()
): OrganizeProposal => {
  const touched = new Set<string>()
  for (const change of modelChanges) {
    touched.add(change.target_id)
    for (const id of change.merged_ids ?? []) {
      touched.add(id)
    }
  }
  const changes = [
    ...modelChanges,
    ...base.changes.filter((change) => change.action !== 'merge' && !touched.has(change.target_id)),
  ]
  return { created_at: now, changes, memory_count: base.memory_count }
}
