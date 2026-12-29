import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { applyOrganizeToMemories } from './organize.js'
import { sanitizeMemoryContent } from './text.js'
import type {
  MemoryBackup,
  MemoryExport,
  MemoryMeta,
  MemoryRecord,
  MemoryStatus,
  OrganizeChange,
  RawTurn,
  StoredSessionSummary,
} from './types.js'

export const MEMORY_DB_NAME = 'chat-demo-memory'
export const MEMORY_SCHEMA_VERSION = 1
export const DEFAULT_MEMORY_THRESHOLD = 90

const META_KEY = 'meta'
const DEFAULT_META: MemoryMeta = {
  schema_version: MEMORY_SCHEMA_VERSION,
  threshold: DEFAULT_MEMORY_THRESHOLD,
  last_compact_at: null,
}

interface MemoryDB extends DBSchema {
  /** 原始对话，只追加；主键 turn_id。 */
  raw_turns: {
    key: string
    value: RawTurn
    indexes: { session_id: string; created_at: number }
  }
  /** 记忆卡索引，物理只增不删；删除/合并只改 status。 */
  memories: {
    key: string
    value: MemoryRecord
    indexes: { status: string; source_turn_id: string; type: string }
  }
  /** 单例 meta，主键固定为 'meta'（out-of-line key）。 */
  meta: { key: string; value: MemoryMeta }
  /** 整理前自动备份，backup_id 形如 memories_backup_<timestamp>。 */
  memories_backup: { key: string; value: MemoryBackup }
}

const parseSummary = (turn: RawTurn): StoredSessionSummary | null => {
  if (turn.role !== 'summary') {
    return null
  }
  try {
    const data: unknown = JSON.parse(turn.eval_raw)
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      return null
    }
    const ids = (data as { source_turn_ids?: unknown }).source_turn_ids
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) {
      return null
    }
    return {
      summary_id: turn.turn_id,
      session_id: turn.session_id,
      content: turn.content,
      source_turn_ids: ids,
      created_at: turn.created_at,
    }
  } catch {
    return null
  }
}

/** IndexedDB 封装：raw_turns / memories / meta 以及整理备份。 */
export class MemoryStore {
  private dbPromise: Promise<IDBPDatabase<MemoryDB>> | null = null

  constructor(private readonly name = MEMORY_DB_NAME) {}

  private getDB(): Promise<IDBPDatabase<MemoryDB>> {
    if (!this.dbPromise) {
      this.dbPromise = openDB<MemoryDB>(this.name, MEMORY_SCHEMA_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains('raw_turns')) {
            const turns = db.createObjectStore('raw_turns', { keyPath: 'turn_id' })
            turns.createIndex('session_id', 'session_id')
            turns.createIndex('created_at', 'created_at')
          }
          if (!db.objectStoreNames.contains('memories')) {
            const memories = db.createObjectStore('memories', { keyPath: 'id' })
            memories.createIndex('status', 'status')
            memories.createIndex('source_turn_id', 'source_turn_id')
            memories.createIndex('type', 'type')
          }
          if (!db.objectStoreNames.contains('meta')) {
            db.createObjectStore('meta')
          }
          if (!db.objectStoreNames.contains('memories_backup')) {
            db.createObjectStore('memories_backup', { keyPath: 'backup_id' })
          }
        },
      }).catch((error: unknown) => {
        this.dbPromise = null
        throw error
      })
    }
    return this.dbPromise
  }

  async init(): Promise<void> {
    const db = await this.getDB()
    const meta = await db.get('meta', META_KEY)
    if (!meta) {
      await db.put('meta', DEFAULT_META, META_KEY)
    }
  }

  async getMeta(): Promise<MemoryMeta> {
    const db = await this.getDB()
    return (await db.get('meta', META_KEY)) ?? { ...DEFAULT_META }
  }

  async updateMeta(patch: Partial<MemoryMeta>): Promise<MemoryMeta> {
    const db = await this.getDB()
    const tx = db.transaction('meta', 'readwrite')
    await Promise.all([
      (async () => {
        const current = (await tx.store.get(META_KEY)) ?? { ...DEFAULT_META }
        await tx.store.put(
          { ...current, ...patch, schema_version: MEMORY_SCHEMA_VERSION },
          META_KEY
        )
      })(),
      tx.done,
    ])
    return this.getMeta()
  }

  async appendRawTurn(turn: RawTurn): Promise<boolean> {
    const db = await this.getDB()
    const tx = db.transaction('raw_turns', 'readwrite')
    let added = false
    await Promise.all([
      (async () => {
        if (await tx.store.get(turn.turn_id)) {
          return
        }
        await tx.store.add(turn)
        added = true
      })(),
      tx.done,
    ])
    return added
  }

  async getRawTurn(turnId: string): Promise<RawTurn | undefined> {
    return (await this.getDB()).get('raw_turns', turnId)
  }

  async listRawTurns(sessionId?: string): Promise<RawTurn[]> {
    const db = await this.getDB()
    const turns = sessionId
      ? await db.getAllFromIndex('raw_turns', 'session_id', sessionId)
      : await db.getAll('raw_turns')
    return turns.sort((a, b) => a.created_at - b.created_at)
  }

  async getLatestSessionSummary(sessionId: string): Promise<StoredSessionSummary | null> {
    const db = await this.getDB()
    const turns = await db.getAllFromIndex('raw_turns', 'session_id', sessionId)
    let latest: StoredSessionSummary | null = null
    for (const turn of turns) {
      const summary = parseSummary(turn)
      if (summary && (!latest || summary.created_at > latest.created_at)) {
        latest = summary
      }
    }
    return latest
  }

  async listMemories(status?: MemoryStatus): Promise<MemoryRecord[]> {
    const db = await this.getDB()
    const memories = status
      ? await db.getAllFromIndex('memories', 'status', status)
      : await db.getAll('memories')
    return memories.sort((a, b) => b.updated_at - a.updated_at || b.created_at - a.created_at)
  }

  async getMemory(id: string): Promise<MemoryRecord | undefined> {
    return (await this.getDB()).get('memories', id)
  }

  /** 相同 type + 正文的 active 卡片去重；重复时保留原 source_turn_id，仅提升置信度/更新时间和 TTL。 */
  async addMemory(memory: MemoryRecord): Promise<MemoryRecord> {
    const db = await this.getDB()
    const tx = db.transaction('memories', 'readwrite')
    let saved = memory
    await Promise.all([
      (async () => {
        const all = await tx.store.getAll()
        const key = sanitizeMemoryContent(memory.content).toLowerCase()
        const existing = all.find(
          (item) =>
            item.status === 'active' &&
            item.type === memory.type &&
            sanitizeMemoryContent(item.content).toLowerCase() === key
        )
        if (existing) {
          saved = {
            ...existing,
            score: Math.max(existing.score, memory.score) as MemoryRecord['score'],
            confidence: Math.max(existing.confidence, memory.confidence),
            updated_at: memory.updated_at,
            ttl:
              existing.ttl === null
                ? memory.ttl
                : memory.ttl === null
                  ? existing.ttl
                  : Math.max(existing.ttl, memory.ttl),
          }
          await tx.store.put(saved)
          return
        }
        await tx.store.put(memory)
      })(),
      tx.done,
    ])
    return saved
  }

  async updateMemory(
    id: string,
    patch: Partial<Pick<MemoryRecord, 'content' | 'type' | 'score' | 'confidence' | 'ttl'>>
  ): Promise<MemoryRecord | undefined> {
    const db = await this.getDB()
    const tx = db.transaction('memories', 'readwrite')
    let updated: MemoryRecord | undefined
    await Promise.all([
      (async () => {
        const current = await tx.store.get(id)
        if (!current) {
          return
        }
        updated = {
          ...current,
          ...patch,
          ...(patch.content !== undefined ? { content: sanitizeMemoryContent(patch.content) } : {}),
          updated_at: Date.now(),
        }
        await tx.store.put(updated)
      })(),
      tx.done,
    ])
    return updated
  }

  async setMemoryStatus(
    id: string,
    status: MemoryStatus,
    supersededBy: string | null = null
  ): Promise<MemoryRecord | undefined> {
    const db = await this.getDB()
    const tx = db.transaction('memories', 'readwrite')
    let updated: MemoryRecord | undefined
    await Promise.all([
      (async () => {
        const current = await tx.store.get(id)
        if (!current) {
          return
        }
        updated = {
          ...current,
          status,
          superseded_by: status === 'superseded' ? supersededBy : null,
          updated_at: Date.now(),
        }
        await tx.store.put(updated)
      })(),
      tx.done,
    ])
    return updated
  }

  /** 用户删除只做 archive，不物理删除。 */
  archiveMemory(id: string): Promise<MemoryRecord | undefined> {
    return this.setMemoryStatus(id, 'archived')
  }

  restoreMemory(id: string): Promise<MemoryRecord | undefined> {
    return this.setMemoryStatus(id, 'active')
  }

  /** 清空记忆库只归档全部 active 卡片，constraint 也不物理删除。 */
  async archiveAllActive(): Promise<void> {
    const db = await this.getDB()
    const tx = db.transaction('memories', 'readwrite')
    await Promise.all([
      (async () => {
        const all = await tx.store.getAll()
        const now = Date.now()
        for (const memory of all) {
          if (memory.status === 'active') {
            await tx.store.put({ ...memory, status: 'archived', updated_at: now })
          }
        }
      })(),
      tx.done,
    ])
  }

  async saveBackup(
    memories: MemoryRecord[],
    meta: MemoryMeta,
    now = Date.now()
  ): Promise<MemoryBackup> {
    const db = await this.getDB()
    const backup: MemoryBackup = {
      backup_id: `memories_backup_${now}`,
      created_at: now,
      memories: memories.map((memory) => ({ ...memory })),
      meta: { ...meta },
    }
    await db.put('memories_backup', backup)
    return backup
  }

  async listBackups(): Promise<MemoryBackup[]> {
    const backups = await (await this.getDB()).getAll('memories_backup')
    return backups.sort((a, b) => b.created_at - a.created_at)
  }

  async getLatestBackup(): Promise<MemoryBackup | undefined> {
    return (await this.listBackups())[0]
  }

  /** 回滚只恢复备份里的记忆卡内容/状态和 meta，不触碰 raw_turns。 */
  async restoreBackup(backupId: string): Promise<boolean> {
    const db = await this.getDB()
    const tx = db.transaction(['memories', 'meta', 'memories_backup'], 'readwrite')
    let restored = false
    await Promise.all([
      (async () => {
        const backup = await tx.objectStore('memories_backup').get(backupId)
        if (!backup) {
          return
        }
        for (const memory of backup.memories) {
          await tx.objectStore('memories').put(memory)
        }
        await tx.objectStore('meta').put(backup.meta, META_KEY)
        restored = true
      })(),
      tx.done,
    ])
    return restored
  }

  /** 应用已确认的整理提案：同一事务写入，只改变状态/内容，不删除卡片。 */
  async applyOrganizeChanges(
    changes: readonly OrganizeChange[],
    now = Date.now()
  ): Promise<MemoryRecord[]> {
    const db = await this.getDB()
    const tx = db.transaction(['memories', 'meta'], 'readwrite')
    let result: MemoryRecord[] = []
    await Promise.all([
      (async () => {
        const all = await tx.objectStore('memories').getAll()
        result = applyOrganizeToMemories(all, changes, now)
        for (const memory of result) {
          await tx.objectStore('memories').put(memory)
        }
        const meta = (await tx.objectStore('meta').get(META_KEY)) ?? { ...DEFAULT_META }
        await tx.objectStore('meta').put({ ...meta, last_compact_at: now }, META_KEY)
      })(),
      tx.done,
    ])
    return result
  }

  async exportData(): Promise<MemoryExport> {
    const db = await this.getDB()
    const [meta, memories, rawTurns, backups] = await Promise.all([
      this.getMeta(),
      db.getAll('memories'),
      db.getAll('raw_turns'),
      db.getAll('memories_backup'),
    ])
    return {
      schema_version: MEMORY_SCHEMA_VERSION,
      exported_at: Date.now(),
      meta,
      memories,
      raw_turns: rawTurns,
      backups,
    }
  }
}

export const memoryStore = new MemoryStore()
