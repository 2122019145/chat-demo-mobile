import { ApiError, request } from './client.js'

export type WebSearchItem = { title: string; url: string; snippet: string }
export type SearchConfig = { baseUrl: string; apiKey: string }

/** 第三方文本 LLM 端点下默认使用的免费搜索接口，无需 API Key */
export const DEFAULT_FREE_SEARCH_URL = 'https://api.duckduckgo.com/'

const MAX_RESULTS = 8

type UnknownRecord = Record<string, unknown>

const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const readString = (source: UnknownRecord, key: string): string => {
  const value = source[key]
  return typeof value === 'string' ? value.trim() : ''
}

const isHttpUrl = (value: string): boolean => {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

const hostnameOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

const addItem = (items: WebSearchItem[], seen: Set<string>, title: string, url: string, snippet: string) => {
  const cleanUrl = url.trim()
  if (!cleanUrl || !isHttpUrl(cleanUrl) || seen.has(cleanUrl) || items.length >= MAX_RESULTS) {
    return
  }
  seen.add(cleanUrl)
  items.push({
    title: title.trim() || hostnameOf(cleanUrl),
    url: cleanUrl,
    snippet: snippet.trim(),
  })
}

const readDuckDuckGoTopics = (
  topics: unknown,
  items: WebSearchItem[],
  seen: Set<string>,
  depth = 0
) => {
  if (!Array.isArray(topics) || depth > 2) {
    return
  }
  for (const topic of topics) {
    if (!isRecord(topic)) {
      continue
    }
    if (Array.isArray(topic.Topics)) {
      readDuckDuckGoTopics(topic.Topics, items, seen, depth + 1)
      continue
    }
    const text = readString(topic, 'Text')
    const url = readString(topic, 'FirstURL')
    if (url) {
      addItem(items, seen, text, url, text)
    }
  }
}

const parseDuckDuckGo = (body: UnknownRecord, query: string, items: WebSearchItem[], seen: Set<string>) => {
  const abstractText = readString(body, 'AbstractText')
  if (abstractText) {
    addItem(
      items,
      seen,
      readString(body, 'Heading') || readString(body, 'AbstractSource') || query,
      readString(body, 'AbstractURL'),
      abstractText
    )
  }
  const results = body.Results
  if (Array.isArray(results)) {
    for (const result of results) {
      if (isRecord(result)) {
        const text = readString(result, 'Text')
        addItem(items, seen, text, readString(result, 'FirstURL'), text)
      }
    }
  }
  readDuckDuckGoTopics(body.RelatedTopics, items, seen)
}

const parseSearx = (body: UnknownRecord, items: WebSearchItem[], seen: Set<string>) => {
  const results = body.results
  if (!Array.isArray(results)) {
    return
  }
  for (const result of results) {
    if (!isRecord(result)) {
      continue
    }
    addItem(
      items,
      seen,
      readString(result, 'title'),
      readString(result, 'url'),
      readString(result, 'content') || readString(result, 'snippet')
    )
  }
}

const buildUrl = (baseUrl: string, query: string) => {
  const base = (baseUrl.trim() || DEFAULT_FREE_SEARCH_URL).replace(/\/+$/, '')
  let url: URL
  try {
    url = new URL(base)
  } catch {
    throw new ApiError('protocol', base)
  }
  if (url.hostname.toLowerCase().includes('duckduckgo.com')) {
    url.pathname = '/'
    url.search = ''
    url.searchParams.set('q', query)
    url.searchParams.set('format', 'json')
    url.searchParams.set('no_html', '1')
    url.searchParams.set('skip_disambig', '1')
    return url.toString()
  }
  if (!url.pathname.endsWith('/search')) {
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/search`
  }
  url.search = ''
  url.searchParams.set('q', query)
  url.searchParams.set('format', 'json')
  return url.toString()
}

/**
 * 免费搜索：地址留空或指向 DuckDuckGo 时使用 DuckDuckGo Instant Answer API；
 * 其它地址按 SearXNG JSON 接口请求（可附带 Bearer）。失败抛出 ApiError。
 */
export const searchWeb = async (
  config: SearchConfig,
  query: string,
  signal: AbortSignal
): Promise<WebSearchItem[]> => {
  const text = query.trim()
  if (!text) {
    return []
  }
  const url = buildUrl(config.baseUrl, text)
  const response = await request(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
    },
    signal,
  })
  const raw = await response.text()
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    throw new ApiError('protocol', raw.slice(0, 200))
  }
  if (!isRecord(body)) {
    return []
  }
  const items: WebSearchItem[] = []
  const seen = new Set<string>()
  parseSearx(body, items, seen)
  parseDuckDuckGo(body, text, items, seen)
  return items
}
