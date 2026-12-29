import type { ChatModel, MessageUsage } from './api/types.js'
import { loadAllSessions } from './chat/db.js'

type PriceRates = {
  hit: { off: number; peak: number }
  miss: { off: number; peak: number }
  output: { off: number; peak: number }
}

/** DeepSeek 公开价格（每百万 tokens）；空闲时段为高峰时段的一半 */
const PRICING: Record<ChatModel, { cny: PriceRates; usd: PriceRates }> = {
  'deepseek-flash': {
    cny: {
      hit: { off: 0.02, peak: 0.04 },
      miss: { off: 1, peak: 2 },
      output: { off: 4, peak: 8 },
    },
    usd: {
      hit: { off: 0.003, peak: 0.006 },
      miss: { off: 0.15, peak: 0.3 },
      output: { off: 0.6, peak: 1.2 },
    },
  },
  'deepseek-v4-pro': {
    cny: {
      hit: { off: 0.15, peak: 0.3 },
      miss: { off: 4.5, peak: 9 },
      output: { off: 13.5, peak: 27 },
    },
    usd: {
      hit: { off: 0.022, peak: 0.044 },
      miss: { off: 0.66, peak: 1.32 },
      output: { off: 1.98, peak: 3.96 },
    },
  },
}

export type UsageTotals = {
  inputTokens: number
  cacheReadTokens: number
  outputTokens: number
  costCny: number
  costUsd: number
}

/** 高峰时段：北京时间周一至周五 9:00-12:00、14:00-18:00（不含法定节假日） */
const isPeakTime = (timestamp: number): boolean => {
  const beijing = new Date(timestamp + 8 * 60 * 60 * 1000)
  const day = beijing.getUTCDay()
  const hour = beijing.getUTCHours()
  return day >= 1 && day <= 5 && ((hour >= 9 && hour < 12) || (hour >= 14 && hour < 18))
}

const computeCost = (
  usage: MessageUsage,
  model: ChatModel,
  timestamp: number,
  currency: 'cny' | 'usd'
): number => {
  const rates = PRICING[model][currency]
  const pick = (rate: { off: number; peak: number }) => (isPeakTime(timestamp) ? rate.peak : rate.off)
  const missTokens = usage.input_tokens + usage.cache_creation_input_tokens
  const hitTokens = usage.cache_read_input_tokens
  return (
    (missTokens * pick(rates.miss) +
      hitTokens * pick(rates.hit) +
      usage.output_tokens * pick(rates.output)) /
    1_000_000
  )
}

/** 统计本机保存的所有 DeepSeek 回复的 token 用量，并按公开价格估算费用（自定义端点回复不计入） */
export const loadDeepSeekUsage = async (): Promise<UsageTotals> => {
  const sessions = await loadAllSessions()
  const totals: UsageTotals = {
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    costCny: 0,
    costUsd: 0,
  }
  for (const session of sessions) {
    for (const message of session.messages) {
      if (message.role !== 'assistant' || !message.usage || !message.model) {
        continue
      }
      const model = message.model
      if (!Object.hasOwn(PRICING, model)) {
        continue
      }
      const usage = message.usage
      totals.inputTokens += usage.input_tokens + usage.cache_creation_input_tokens
      totals.cacheReadTokens += usage.cache_read_input_tokens
      totals.outputTokens += usage.output_tokens
      totals.costCny += computeCost(usage, model, message.createdAt, 'cny')
      totals.costUsd += computeCost(usage, model, message.createdAt, 'usd')
    }
  }
  return totals
}
