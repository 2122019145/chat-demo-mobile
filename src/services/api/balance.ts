import { ApiError, API_ORIGIN, request } from './client.js'

export type BalanceInfo = {
  currency: string
  total: number
  granted: number
  toppedUp: number
}

export type UserBalance = {
  available: boolean
  infos: BalanceInfo[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseNumber = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/** GET /user/balance：查询 DeepSeek 官方账号余额，仅在使用官方 API Key 时展示 */
export const fetchUserBalance = async (
  apiKey: string,
  signal?: AbortSignal
): Promise<UserBalance> => {
  const response = await request(`${API_ORIGIN}/user/balance`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
    signal,
  })
  const raw = await response.text()
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    throw new ApiError('protocol', raw)
  }
  if (!isRecord(body) || !Array.isArray(body.balance_infos)) {
    throw new ApiError('protocol', raw)
  }
  const infos: BalanceInfo[] = []
  for (const item of body.balance_infos) {
    if (!isRecord(item)) {
      continue
    }
    const currency = typeof item.currency === 'string' ? item.currency : ''
    const total = parseNumber(item.total_balance)
    if (!currency || total === null) {
      continue
    }
    infos.push({
      currency,
      total,
      granted: parseNumber(item.granted_balance) ?? 0,
      toppedUp: parseNumber(item.topped_up_balance) ?? 0,
    })
  }
  return { available: body.is_available === true, infos }
}
