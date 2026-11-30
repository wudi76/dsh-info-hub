import { webUrl } from './sources.js'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { Agent, request } from 'node:https'
import { Readable } from 'node:stream'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'

const readRegistry = promisify(execFile)
const bearer = (key) => ({ Authorization: 'Bearer ' + key })
const apiKey = (key) => ({ 'x-api-key': key })
const providers = [
  {
    id: 'exa', name: 'Exa', endpoint: 'https://api.exa.ai/search',
    keyUrl: 'https://dashboard.exa.ai/api-keys',
    headers: apiKey,
    body: (query) => ({ query, type: 'lite', numResults: 5 }),
    rows: (data) => data.results,
    mcp: ['https://mcp.exa.ai/mcp', 'web_search_exa', (query) => ({ query, numResults: 5 })],
  },
  {
    id: 'tavily', name: 'Tavily', endpoint: 'https://api.tavily.com/search',
    keyUrl: 'https://app.tavily.com/home',
    headers: bearer,
    keylessHeaders: { 'X-Tavily-Access-Mode': 'keyless' },
    body: (query) => ({ query, search_depth: 'basic', max_results: 5, include_published_date: true }),
    rows: (data) => Array.isArray(data.results)
      ? data.results.map((row) => ({ ...row, snippet: row?.content, published_at: row?.published_date }))
      : data.results,
  },
  {
    id: 'keenable', name: 'Keenable', endpoint: 'https://api.keenable.ai/v1/search',
    keyUrl: 'https://app.keenable.ai/',
    headers: apiKey,
    body: (query) => ({ query, mode: 'realtime' }),
    rows: (data) => data.results,
    mcp: ['https://api.keenable.ai/mcp', 'search_web_pages',
      (query) => ({ query })],
  },
  {
    id: 'firecrawl', name: 'Firecrawl', endpoint: 'https://api.firecrawl.dev/v2/search',
    keyUrl: 'https://www.firecrawl.dev/app',
    headers: bearer,
    body: (query) => ({ query, limit: 5 }),
    rows: (data) => data.data?.web,
  },
  {
    id: 'parallel', name: 'Parallel', endpoint: 'https://api.parallel.ai/v1/search',
    keyUrl: 'https://platform.parallel.ai/',
    headers: apiKey,
    body: (query) => ({ objective: query, search_queries: [query], mode: 'fast',
      advanced_settings: { max_results: 5 } }),
    rows: (data) => data.results,
    mcp: ['https://search.parallel.ai/mcp', 'web_search', (query, session_id) => ({
      objective: query,
      search_queries: [query], session_id,
    })],
  },
]

export const searchProviders = providers.map(({ id, name, keyUrl }) => ({ id, name, keyUrl }))

async function windowsSearchTransport(signal) {
  try {
    const { stdout } = await readRegistry('reg.exe', ['query',
      'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
    { windowsHide: true, timeout: 3000, signal })
    const enabled = /^\s*ProxyEnable\s+REG_DWORD\s+0x1\s*$/im.test(stdout)
    let proxy = enabled ? /^\s*ProxyServer\s+REG_SZ[^\S\r\n]+([^\r\n]+)/im.exec(stdout)?.[1].trim() : ''
    if (enabled && !proxy) throw Error('Windows 系统代理已开启，但没有配置代理服务器')
    if (proxy && /^[a-z]+\s*=/i.test(proxy)) {
      proxy = /(?:^|;)\s*https\s*=\s*([^;]+)/i.exec(proxy)?.[1].trim()
    }
    const bypass = (enabled && /^\s*ProxyOverride\s+REG_SZ[^\S\r\n]+([^\r\n]+)/im.exec(stdout)?.[1] || '')
      .split(';').map((item) => item.trim()).filter(Boolean)
      .map((item) => new RegExp('^' + item.split('*').map((part) =>
        part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', 'i'))
    let agent = false
    if (proxy) {
      const [major, minor] = process.versions.node.split('.').map(Number)
      if (!(major === 22 && minor >= 21 || major === 24 && minor >= 5 || major > 24)) {
        throw Error('当前 Node 版本不支持网页搜索代理，请使用 DSH 随附的运行时')
      }
      const proxyUrl = new URL(proxy.includes('://') ? proxy : 'http://' + proxy)
      if (!['http:', 'https:'].includes(proxyUrl.protocol)) throw Error('Windows 系统代理必须支持 HTTP 或 HTTPS')
      agent = new Agent({ keepAlive: false, proxyEnv: { HTTPS_PROXY: proxyUrl.href } })
    }
    return { fetch: (url, options) => new Promise((resolve, reject) => {
      const host = new URL(url).host
      const outgoing = request(url, {
        ...options, agent: bypass.some((pattern) => pattern.test(host)) ? false : agent,
      }, (incoming) => {
        const status = incoming.statusCode
        // 搜索请求不跟随重定向，避免将密钥发送到其他端点。
        if (status < 200 || status >= 300 || status === 204 || status === 205) {
          incoming.resume()
          const retryAfter = incoming.headers['retry-after']
          resolve(new Response(null, { status, headers: retryAfter ? { 'Retry-After': retryAfter } : {} }))
          return
        }
        resolve(new Response(Readable.toWeb(incoming), { status }))
      })
      outgoing.once('error', reject)
      outgoing.end(options.body)
    }) }
  } catch (error) {
    return { error: error.constructor === Error && !error.code
      ? error.message : '无法读取 Windows 系统代理设置' }
  }
}

function mcpFrames(text) {
  return text.trimStart().startsWith('{') ? [text] : text.split(/\r?\n\r?\n/).map((frame) =>
    frame.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n'))
}

function mcpRows(text, id) {
  for (const frame of mcpFrames(text)) {
    let envelope
    try { envelope = JSON.parse(frame) } catch { continue }
    if (envelope.id !== id) continue
    if (envelope.error || envelope.result?.isError) {
      throw Object.assign(Error('免费搜索服务拒绝或限流'), { hint: '稍后重试，或配置搜索服务密钥' })
    }
    const content = envelope.result?.content
    if (Array.isArray(envelope.result?.structuredContent?.results)) return envelope.result.structuredContent.results
    if (!Array.isArray(content)) break
    const blocks = content.filter((part) => part?.type === 'text' && typeof part.text === 'string').map((part) => part.text)
    for (const block of blocks) {
      let data
      try { data = JSON.parse(block) } catch { continue }
      if (Array.isArray(data)) return data
      if (Array.isArray(data?.results)) return data.results
    }
    const rows = blocks.join('\n').split(/\n(?=Title:)/).flatMap((block) => {
      const url = /^URL:\s*(\S+)/m.exec(block)?.[1]
      return url ? [{ url, title: /^Title:[ \t]*(.+)$/m.exec(block)?.[1]?.trim(),
        published_at: /^Published:[ \t]*(.+)$/m.exec(block)?.[1]?.trim(),
        snippet: /^(?:Highlights|Snippets|Text):[ \t]*([\s\S]*)/m.exec(block)?.[1]?.trim() }] : []
    })
    if (rows.length || !blocks.length || blocks.some((block) => /no (?:search )?results(?: found)?[.!]?\s*$/i.test(block))) return rows
    break
  }
  throw Error('搜索返回格式无效')
}

async function lookup(provider, key, query, sessionId, signal, searchFetch) {
  const mcp = !key && provider.mcp
  const id = 1
  const body = mcp ? { jsonrpc: '2.0', id, method: 'tools/call',
    params: { name: mcp[1], arguments: mcp[2](query, sessionId) } } : provider.body(query)
  const response = await searchFetch(mcp ? mcp[0] : provider.endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    headers: { 'Content-Type': 'application/json', Accept: mcp ? 'application/json, text/event-stream' : 'application/json',
      ...(key ? provider.headers(key) : provider.keylessHeaders) },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    await response.body?.cancel()
    const status = response.status
    const detail = [401, 403].includes(status) ? (key ? '密钥无效或权限不足' : '免密钥入口不可用，可配置 API 密钥')
      : [402, 429, 432].includes(status) ? '额度不足或请求受限' : '搜索请求失败'
    const hint = [401, 403].includes(status) ? '请检查资讯设置中的网页搜索密钥和权限' : undefined
    throw Object.assign(Error(`${detail}（HTTP ${status}）`), { hint,
      retryMs: [429, 432].includes(status) ? retryDelay(response, 0) : undefined })
  }
  const rows = mcp ? mcpRows(await response.text(), id) : provider.rows(await response.json())
  if (!Array.isArray(rows)) throw Error('搜索返回格式无效')
  return rows.flatMap((row) => {
    if (typeof row?.title !== 'string' || !row.title.trim() || typeof row.url !== 'string') return []
    try {
      const url = webUrl(row.url)
      for (const parameter of [...url.searchParams.keys()]) if (/^utm_/i.test(parameter)) url.searchParams.delete(parameter)
      const hint = row.snippet ?? row.description ?? row.highlights?.[0] ?? row.excerpts?.[0]
      return [{ origin: 'web', id: url.href, url: url.href, title: row.title.trim().slice(0, 500),
        hint: typeof hint === 'string' ? hint.slice(0, 600) : '',
        published: row.publishedDate ?? row.published_at ?? row.publish_date }]
    } catch { return [] }
  }).slice(0, 5)
}

function retryDelay(response, minimum) {
  const value = response.headers.get('Retry-After')
  const delay = value && /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(delay) ? Math.max(minimum, delay) : minimum || undefined
}

async function requestZhihu(key, query, signal) {
  const response = await fetch('https://developer.zhihu.com/api/mcp/v1', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    headers: { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json',
      Authorization: 'Bearer ' + key },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'zhihu_search', arguments: { query, count: 10 } } }),
  }).catch((error) => {
    signal.throwIfAborted()
    throw Error(error.name === 'TimeoutError' ? '知乎搜索请求超时' : '无法连接知乎搜索服务', { cause: error })
  })
  const rateLimit = { retryMs: retryDelay(response, 3000) }
  if (!response.ok) {
    await response.body?.cancel()
    const detail = [401, 403].includes(response.status) ? '密钥无效或权限不足'
      : [402, 429].includes(response.status) ? '额度不足或请求受限' : '请求失败'
    const hint = [401, 403].includes(response.status) ? '请检查资讯设置中的知乎 Access Secret 和权限' : undefined
    throw Object.assign(Error(`知乎搜索${detail}（HTTP ${response.status}）`),
      { hint }, response.status === 429 ? rateLimit : {})
  }
  const text = await response.text().catch((error) => {
    signal.throwIfAborted()
    throw Error(error.name === 'TimeoutError' ? '知乎搜索读取响应超时' : '知乎搜索返回格式无效', { cause: error })
  })
  for (const frame of mcpFrames(text)) {
    let envelope
    try { envelope = JSON.parse(frame) } catch { continue }
    if (envelope?.id !== 1) continue
    const result = envelope.result
    const block = result?.content?.find((part) => part?.type === 'text')?.text
    let payload = result?.structuredContent
    if (!payload && typeof block === 'string') {
      try { payload = JSON.parse(block) } catch { /* 工具也可能返回纯文本错误。 */ }
    }
    const rawCode = payload?.code ?? envelope.error?.data?.code ?? envelope.error?.code
    const code = Number.isInteger(rawCode) ? rawCode : /\b30001\b/.test(block || '') ? 30001 : null
    if (envelope.error || result?.isError || (code !== null && code !== 0)) {
      const detail = code === 20001 ? '鉴权失败' : code === 30001 ? '请求频率受限' : '返回错误'
      const hint = code === 20001 ? '请检查资讯设置中的知乎 Access Secret 和权限' : undefined
      throw Object.assign(Error('知乎搜索' + detail + (code === null ? '' : `（${code}）`)),
        { hint }, code === 30001 ? rateLimit : {})
    }
    if (Array.isArray(payload?.data?.items)) return payload.data.items
  }
  throw Error('知乎 MCP 搜索返回格式无效')
}

export async function searchZhihu(key, query, signal) {
  if (!key) throw Object.assign(Error('未配置知乎 Access Secret'), { hint: '请在资讯设置中填写知乎 Access Secret' })
  const rows = await requestZhihu(key, query, signal)
  return rows.slice(0, 10).flatMap((row) => {
    if (typeof row?.title !== 'string' || !row.title.trim() || typeof row.url !== 'string') return []
    try {
      const url = webUrl(row.url)
      if (url.protocol !== 'https:' || url.port || !['www.zhihu.com', 'zhuanlan.zhihu.com'].includes(url.hostname)) return []
      const id = new URL(url)
      for (const parameter of [...id.searchParams.keys()]) if (/^utm_/i.test(parameter)) id.searchParams.delete(parameter)
      const body = typeof row.summary === 'string' ? row.summary.replace(/<\/?(?:em|b|strong|mark)>/gi, '').trim().slice(0, 6500) : ''
      return [{ origin: 'zhihu', id: id.href, url: url.href, title: row.title.trim().slice(0, 500), body,
        author: typeof row.author_name === 'string' ? row.author_name.trim().slice(0, 100) : '',
        edited: row.edit_time }]
    } catch { return [] }
  })
}

export function createWebSearch(keys, signal, selected) {
  const configured = selected ? providers.filter(({ id }) => id === selected) : providers
  const retryAt = new Map()
  const sessionId = randomUUID()
  let transport
  return async (query, roundSignal = signal) => {
    if (!configured.length) throw Error('搜索服务不存在')
    transport ??= process.platform === 'win32' ? windowsSearchTransport(signal) : { fetch }
    const { fetch: searchFetch, error: transportError } = await transport
    roundSignal.throwIfAborted()
    if (transportError) {
      transport = undefined
      throw Object.assign(Error(transportError), { hint: '请检查 Windows 代理设置后重试' })
    }
    const failures = []
    for (const provider of configured) {
      roundSignal.throwIfAborted()
      const remaining = (retryAt.get(provider.id) ?? 0) - Date.now()
      if (remaining > 0) {
        failures.push({ message: provider.name + '：请求受限', retryMs: remaining })
        continue
      }
      try {
        return { provider: provider.name,
          items: await lookup(provider, keys[provider.id], query, sessionId, roundSignal, searchFetch) }
      } catch (error) {
        roundSignal.throwIfAborted()
        const detail = error.name === 'TimeoutError' ? '请求超时'
          : error instanceof TypeError ? '网络或响应异常' : error.message
        if (Number.isFinite(error.retryMs) && error.retryMs > 0) {
          retryAt.set(provider.id, Math.max(retryAt.get(provider.id) ?? 0, Date.now() + error.retryMs))
        }
        failures.push({ message: provider.name + '：' + detail, hint: error.hint, retryMs: error.retryMs })
      }
    }
    const retryMs = Math.min(...failures.map((error) => error.retryMs).filter(Number.isFinite))
    throw Object.assign(Error(failures.map(({ message }) => message).join('；')), {
      hint: [...new Set(failures.map(({ hint }) => hint).filter(Boolean))].join('；') || undefined,
      retryMs: Number.isFinite(retryMs) ? retryMs : undefined,
    })
  }
}

export function createSearchTools(search, zhihuSearch) {
  const properties = { query: { type: 'string', minLength: 2, maxLength: 100 } }
  let zhihuQueue = Promise.resolve()
  let nextZhihuCall = 0
  let zhihuRetryAt = 0
  return [
    ...(search ? [{ name: 'web_search', description: '按查询词搜索公开网页。', origin: 'web', label: '网页搜索',
      load: async (query, signal) => {
        const result = await search(query, signal)
        return { rows: result.items, label: result.provider + ' · ' + query }
      } }] : []),
    ...(zhihuSearch ? [{ name: 'zhihu_search', description: '通过知乎开放平台 MCP 搜索站内内容。日期可能是编辑时间。',
      origin: 'zhihu', label: '知乎', load(query, signal) {
        const pending = zhihuQueue.then(async () => {
          signal.throwIfAborted()
          const remaining = zhihuRetryAt - Date.now()
          if (remaining > 0) throw Object.assign(Error('知乎搜索频率受限'), { retryMs: remaining })
          await wait(Math.max(0, nextZhihuCall - Date.now()), undefined, { signal })
          try {
            return await zhihuSearch(query, signal)
          } catch (error) {
            if (Number.isFinite(error.retryMs)) zhihuRetryAt = Date.now() + error.retryMs
            throw error
          } finally {
            nextZhihuCall = Date.now() + 1000
          }
        })
        zhihuQueue = pending.catch(() => {})
        return pending
      } }] : []),
  ].map(({ origin, label, load, ...tool }) => ({
    ...tool, properties, required: ['query'],
    query(args, signal) {
      const query = typeof args.query === 'string' ? args.query.trim() : ''
      if (query.length < 2 || query.length > 100) throw Error('关键词须为 2 至 100 字符')
      return { key: origin + ':' + query, label: label + ' · ' + query, load: () => load(query, signal) }
    },
  }))
}

export function readZhihuCandidate(item) {
  return { body: item.body, evidenceSource: '知乎搜索摘要' }
}
