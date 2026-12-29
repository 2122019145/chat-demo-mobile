const CJK_PATTERN = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/g

/** 轻量 token 估算：CJK 字符按 1 token，其余字符按 4 字符 1 token，向上取整。 */
export const estimateTokens = (text: string): number => {
  if (!text) {
    return 0
  }
  const cjk = text.match(CJK_PATTERN)?.length ?? 0
  const rest = text.replace(CJK_PATTERN, '')
  return cjk + Math.ceil(rest.length / 4)
}

export const tokenize = (text: string): string[] => {
  const lowered = text.toLowerCase()
  const tokens = new Set<string>()
  for (const word of lowered.match(/[a-z0-9_]{2,}/g) ?? []) {
    tokens.add(word)
  }
  const cjkRuns = lowered.match(/[\u3400-\u9fff\uf900-\ufaff]+/g) ?? []
  for (const run of cjkRuns) {
    if (run.length === 1) {
      tokens.add(run)
      continue
    }
    for (let index = 0; index < run.length - 1; index += 1) {
      tokens.add(run.slice(index, index + 2))
    }
  }
  return [...tokens]
}

const stripControlCharacters = (value: string): string =>
  Array.from(value, (char) => {
    const code = char.charCodeAt(0)
    return code < 32 || code === 127 ? ' ' : char
  }).join('')

export const sanitizeMemoryContent = (value: string, maxLength = 240): string =>
  stripControlCharacters(value.replace(/<<<MEMORY_EVAL|>>>/g, ''))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)

const SECRET_ASSIGNMENT =
  /(api[\s_-]?key|access[\s_-]?token|refresh[\s_-]?token|token|secret|password|passwd|pwd|密码|密钥)\s*(?:是|为|:|：|=|is)?\s*([^\s，。;；,]{4,})/gi

/** fact 入库前脱敏：密钥、邮箱、手机号、证件号、银行卡、JWT 等打码。 */
export const maskSensitive = (value: string): { text: string; masked: boolean } => {
  let text = value
  let masked = false
  const swapPattern = (pattern: RegExp, replacement: string) => {
    const next = text.replace(pattern, replacement)
    if (next !== text) {
      masked = true
      text = next
    }
  }
  swapPattern(SECRET_ASSIGNMENT, '$1: [REDACTED]')
  swapPattern(/\bsk-[A-Za-z0-9_-]{6,}\b/g, '[REDACTED_KEY]')
  swapPattern(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]+)?\b/g,
    '[REDACTED_TOKEN]'
  )
  swapPattern(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]')
  swapPattern(
    /(?<!\d)(?:\+?\d{1,3}[\s-]?)?(?:1[3-9]\d{9}|\d{3,4}[\s-]\d{3,4}[\s-]\d{4})(?!\d)/g,
    '[PHONE]'
  )
  swapPattern(/(?<!\d)\d{17}[\dXx](?!\d)/g, '[ID_NUMBER]')
  swapPattern(/(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g, '[CARD_NUMBER]')
  return { text, masked }
}
