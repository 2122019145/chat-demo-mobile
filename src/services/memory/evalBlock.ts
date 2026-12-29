import { memoryLog } from './log.js'
import type { MemoryEval, MemoryScore, MemoryType } from './types.js'

export const EVAL_START = '<<<MEMORY_EVAL'
export const EVAL_END = '>>>'

const MEMORY_TYPES: readonly MemoryType[] = [
  'preference',
  'fact',
  'task_state',
  'constraint',
  'entity',
  'event',
  'none',
]
const MEMORY_SCORES: readonly MemoryScore[] = [0, 50, 80, 95]

export type EvalStreamFinish = {
  text: string
  evalRaw: string
  error: string | null
}

export type EvalParseResult = { ok: true; value: MemoryEval } | { ok: false; error: string }

const longestMarkerPrefixSuffix = (value: string, marker: string): number => {
  const max = Math.min(value.length, marker.length - 1)
  for (let length = max; length > 0; length -= 1) {
    if (value.endsWith(marker.slice(0, length))) {
      return length
    }
  }
  return 0
}

/**
 * 流式解析器：把末尾的评估块从正文中剥离，跨任意分片边界缓冲标记。
 * 未闭合的评估块在 finish 时整块丢弃并返回错误，不进入正文。
 */
export class MemoryEvalStreamFilter {
  private mode: 'text' | 'capture' = 'text'
  private pending = ''
  private blocks: string[] = []
  private skipWhitespace = false

  feed(chunk: string): string {
    if (!chunk) {
      return ''
    }
    this.pending += chunk
    let visible = ''
    for (;;) {
      if (this.mode === 'text') {
        if (this.skipWhitespace) {
          this.pending = this.pending.replace(/^\s+/, '')
          if (!this.pending) {
            return visible
          }
          this.skipWhitespace = false
        }
        const start = this.pending.indexOf(EVAL_START)
        if (start >= 0) {
          visible += this.pending.slice(0, start)
          this.pending = this.pending.slice(start + EVAL_START.length)
          this.mode = 'capture'
          continue
        }
        const keep = longestMarkerPrefixSuffix(this.pending, EVAL_START)
        visible += this.pending.slice(0, this.pending.length - keep)
        this.pending = this.pending.slice(this.pending.length - keep)
        return visible
      }
      const end = this.pending.indexOf(EVAL_END)
      if (end >= 0) {
        this.blocks.push(`${EVAL_START}${this.pending.slice(0, end + EVAL_END.length)}`)
        this.pending = this.pending.slice(end + EVAL_END.length)
        this.mode = 'text'
        this.skipWhitespace = true
        continue
      }
      return visible
    }
  }

  finish(): EvalStreamFinish {
    let text = ''
    let error: string | null = null
    if (this.mode === 'capture') {
      error = 'unterminated eval block'
      this.blocks.push(`${EVAL_START}${this.pending}`)
      this.pending = ''
      this.mode = 'text'
    } else {
      text = this.pending
      this.pending = ''
      if (this.skipWhitespace && !text.trim()) {
        text = ''
      }
    }
    return { text, evalRaw: this.blocks.join('\n'), error }
  }
}

export const parseMemoryEval = (evalRaw: string): EvalParseResult => {
  const fail = (error: string): EvalParseResult => {
    memoryLog.warn('[memory:eval] parse failed, block discarded:', error)
    return { ok: false, error }
  }
  if (!evalRaw.trim()) {
    return fail('empty eval block')
  }
  const match = evalRaw.match(/<<<MEMORY_EVAL\s*([\s\S]*?)\s*>>>/)
  if (!match) {
    return fail('missing eval markers')
  }
  let data: unknown
  try {
    data = JSON.parse(match[1])
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'invalid JSON')
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return fail('eval payload is not an object')
  }
  const record = data as Record<string, unknown>
  if (typeof record.has_memory !== 'boolean') {
    return fail('has_memory must be boolean')
  }
  if (typeof record.score !== 'number' || !MEMORY_SCORES.includes(record.score as MemoryScore)) {
    return fail('score must be one of 0/50/80/95')
  }
  if (typeof record.type !== 'string' || !MEMORY_TYPES.includes(record.type as MemoryType)) {
    return fail('invalid memory type')
  }
  if (typeof record.content !== 'string') {
    return fail('content must be string')
  }
  if (typeof record.source_turn_id !== 'string' || !record.source_turn_id.trim()) {
    return fail('source_turn_id is required')
  }
  const type = record.type as MemoryType
  const content = record.content.trim()
  if (record.has_memory) {
    if (type === 'none') {
      return fail('has_memory=true cannot use type none')
    }
    if (!content) {
      return fail('content is required when has_memory=true')
    }
  } else if (type !== 'none') {
    return fail('has_memory=false requires type none')
  }
  return {
    ok: true,
    value: {
      has_memory: record.has_memory,
      score: record.score as MemoryScore,
      type,
      content,
      source_turn_id: record.source_turn_id.trim(),
    },
  }
}
