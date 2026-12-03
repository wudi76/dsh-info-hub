import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { runAgent } from './lib/agent.js'
import { collect } from './lib/collector.js'
import { createMemory } from './lib/memory.js'
import { revealLocalFile } from './lib/local-file.js'
import { createSources, webUrl } from './lib/sources.js'
import { openStore } from './lib/store.js'
import { createWebSearch, searchProviders, searchZhihu } from './lib/search.js'

const zhihuKey = { id: 'zhihu', name: '知乎', keyUrl: 'https://developer.zhihu.com/' }

export const name = 'tech-brief'
export const inject = ['webServer', 'agents', 'agentDefaultModel']

const API = '/api/tech-brief'
const clientStyles = new URL('./client.css', import.meta.url)
const collectionRole = readFileSync(new URL('./lib/collection-role.md', import.meta.url), 'utf8')
const defaultCollectionPrompt = readFileSync(new URL('./lib/collection-prompt.md', import.meta.url), 'utf8')
const HOUR = 3600000
const DEFAULT_SCHEDULE_TIME = '01:00'
const fail = (message, status = 400) => Object.assign(new Error(message), { status })

function nextScheduledRun(time, now) {
  const [hour, minute] = time.split(':').map(Number)
  const next = new Date(now)
  next.setHours(hour, minute, 0, 0)
  if (next.getTime() <= now) {
    next.setDate(next.getDate() + 1)
    next.setHours(hour, minute, 0, 0)
  }
  return next.getTime()
}

function words(input, max = 30, separator = /[\r\n，,]+/) {
  const rows = Array.isArray(input) ? input : typeof input === 'string' ? input.split(separator) : []
  if (rows.some((value) => typeof value !== 'string')) throw fail('每项须为文本')
  const result = [...new Set(rows.map((value) => value.trim()).filter(Boolean))]
  if (result.length > max) throw fail(`每组最多配置 ${max} 项`)
  return result
}

function number(value, min, max, label) {
  const result = Number(value)
  if (!Number.isSafeInteger(result) || result < min || result > max) throw fail(`${label}须在 ${min} 至 ${max} 之间`)
  return result
}

function form(data, id, subscriptions) {
  const name = typeof data.name === 'string' ? data.name.trim() : ''
  const prompt = typeof data.prompt === 'string' ? data.prompt.trim() : ''
  const creators = words(data.creators)
  const rss = data.rss === true
  const rssIds = words(data.rssIds, 50)
  if (rssIds.some((value) => !subscriptions.some((subscription) => subscription.id === value))) {
    throw fail('有 RSS 订阅已不存在，请刷新后重试', 409)
  }
  const bili = data.bili === true
  const web = data.web === true
  const zhihu = data.zhihu === true
  if (!name || name.length > 100) throw fail('名称须为 1 至 100 个字符')
  if (prompt.length > 8000) throw fail('内容要求最多 8000 字符')
  if (creators.some((value) => !/^\d{1,20}$/.test(value))) throw fail('UP 主 UID 须为数字')
  if (rss && !rssIds.length) throw fail('启用 RSS 后请至少选择一个订阅')
  if (!bili && !web && !zhihu && !rss) throw fail('请添加至少一个来源')
  const limit = number(data.limit, 1, 60, '收录上限')
  return { id, name, prompt, creators, rss, rssIds, bili, web, zhihu, enabled: data.enabled === true, limit }
}

async function body(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw fail('请选择 JSON 请求', 415)
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 64000) throw fail('配置内容过长', 413)
    chunks.push(chunk)
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error()
    return data
  } catch { throw fail('请求格式无效') }
}

export function apply(ctx) {
  const homePath = ctx.get?.('dshHomePath')
  const home = (typeof homePath === 'function' && homePath()) || process.env.DSH_HOME || join(homedir(), '.dsh')
  const root = typeof homePath === 'function' ? homePath('tech-brief') : join(home, 'tech-brief')
  const collectionPromptFile = join(root, 'COLLECTION_PROMPT.md')
  const sessionRoot = join(root, 'agent-sessions')
  let nextSessionCleanup = 0

  function pruneAgentSessions() {
    const now = Date.now()
    if (now < nextSessionCleanup || !existsSync(sessionRoot)) return
    nextSessionCleanup = now + 24 * HOUR
    for (const entry of readdirSync(sessionRoot, { withFileTypes: true })) {
      const match = /^(\d{13})-[\da-f-]{36}$/.exec(entry.name)
      if (entry.isDirectory() && match && Number(match[1]) < now - 30 * 24 * HOUR) {
        rmSync(join(sessionRoot, entry.name), { recursive: true, force: true })
      }
    }
  }
  let store
  let setupError
  try {
    mkdirSync(root, { recursive: true })
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      const path = join(root, entry.name)
      if (entry.isDirectory() && /^agent-[A-Za-z\d]{6}$/.test(entry.name)
          && Date.now() - statSync(path).mtimeMs > HOUR) {
        rmSync(path, { recursive: true, force: true })
      }
    }
    store = openStore(join(root, 'tech-brief.sqlite'))
    if (!store.setting('scheduleTime')) {
      store.saveSchedule(store.setting('scheduleEnabled') !== '0', DEFAULT_SCHEDULE_TIME,
        nextScheduledRun(DEFAULT_SCHEDULE_TIME, Date.now()))
    }
    store.pruneRuns()
  } catch (error) {
    setupError = '资讯数据初始化失败：' + error.message
  }
  const sources = createSources(root, home)
  const controller = new AbortController()
  const queued = new Map()
  const memory = store && createMemory(root, store, (prompt, tools, callTool) =>
    runAgent(ctx, store.setting('model'), prompt, tools, callTool, controller.signal,
      { reminderAt: null, submitTool: 'submit_memory', timeoutMessage: '记忆整理超时' }))
  let active
  let draining
  let tidying
  let manualTidy = false
  let queueError = ''
  let account = existsSync(join(root, 'bili-account.json')) ? 'unknown' : 'disconnected'

  function readCollectionPrompt() {
    try { return readFileSync(collectionPromptFile, 'utf8') } catch (error) {
      if (error.code === 'ENOENT') return defaultCollectionPrompt
      throw new Error('读取搜索策略文件失败：' + error.message, { cause: error })
    }
  }
  let biliProfile
  const searchKeys = () => JSON.parse(store.setting('webSearchKeys') || '{}')
  function searchSettings() {
    const keys = searchKeys()
    const keyView = (provider) => {
      const key = keys[provider.id] || ''
      const visible = Math.min(4, Math.floor(key.length / 3))
      const maskedKey = visible ? key.slice(0, visible) + '****' + key.slice(-visible) : '****'
      return { ...provider, configured: Boolean(key), maskedKey: key ? maskedKey : '' }
    }
    return { selected: store.setting('webSearchProvider'), providers: searchProviders.map(keyView),
      zhihu: keyView(zhihuKey) }
  }

  function avatarVersion(avatar) {
    return createHash('sha256').update(avatar).digest('hex').slice(0, 16)
  }

  function accountView() {
    if (account !== 'connected' || !biliProfile) return { account }
    const { nickname, avatar } = biliProfile
    return { account, profile: { nickname, avatar: avatar ? API + '/bili/avatar?v=' + avatarVersion(avatar) : '' } }
  }

  async function models() {
    const llm = ctx.get?.('llm')
    if (!llm?.listProviders || !llm?.listModels) return []
    const providers = await llm.listProviders()
    const rows = await Promise.allSettled(providers.map(async (provider) =>
      (await llm.listModels(provider.id)).map((model) => ({
        id: `${provider.id}/${model.id}`, label: `${provider.name || provider.id} · ${model.name || model.id}`,
      }))))
    return rows.flatMap((row) => row.status === 'fulfilled' ? row.value : [])
  }

  function enqueue(id, automated) {
    if (queued.has(id) || active?.id === id) return
    queued.set(id, { id, automated })
  }

  function drain() {
    if (draining || tidying || !queued.size || controller.signal.aborted) return
    draining = (async () => {
      while (queued.size && !controller.signal.aborted) {
        active = queued.values().next().value
        queued.delete(active.id)
        const topic = store.topics().find((row) => row.id === active.id)
        if (!topic || (!topic.rss && !topic.bili && !topic.web && !topic.zhihu) ||
          (active.automated && (store.setting('scheduleEnabled') !== '1' || !topic.enabled || topic.nextRun > Date.now()))) {
          active = undefined
          continue
        }
        const start = Date.now()
        const automated = active.automated
        const nextRun = automated ? nextScheduledRun(store.setting('scheduleTime'), start) : undefined
        try {
          memory.flushExperiences()
          const collectionPrompt = readCollectionPrompt()
          const model = store.setting('model')
          const keys = topic.web || topic.zhihu ? searchKeys() : {}
          const rssSubscriptions = topic.rss ? store.rssSubscriptions().filter(({ id }) => topic.rssIds.includes(id)) : []
          const { info, submitted } = await collect(topic, {
            store, sources, rssSubscriptions, start, automated, nextRun, signal: controller.signal,
            appendExperiences: memory.flushExperiences,
            search: topic.web
              ? createWebSearch(keys, controller.signal, store.setting('webSearchProvider')) : undefined,
            zhihuSearch: topic.zhihu
              ? (keyword, signal) => searchZhihu(keys.zhihu, keyword, signal) : undefined,
            runAgent: (prompt, tools, callTool) => runAgent(ctx, model, prompt, tools, callTool, controller.signal,
              { collectionRole, collectionPrompt, memory: memory.read() }),
          })
          controller.signal.throwIfAborted()
          if (info.sources.some((source) => source.action === 'bili')) account = 'disconnected'
          else if (info.sources.some((source) => source.key.startsWith('bili:') && source.succeeded)) account = 'connected'
          if (!submitted) store.saveRun(topic, start, info, [], [], automated, nextRun)
        } catch (error) {
          if (controller.signal.aborted) break
          store.saveRun(topic, start, { topic: topic.name, trigger: automated ? '自动' : '手动',
            status: '失败', error: error.message, sources: [], finished: Date.now() }, [], [], automated, nextRun)
        } finally {
          active = undefined
        }
      }
    })().catch((error) => { queueError = '无法保存查找记录：' + error.message })
      .finally(() => { active = undefined; draining = undefined; drain(); tidyMemory() })
  }

  function tidyMemory() {
    if (draining || tidying || queued.size || controller.signal.aborted) return
    try {
      if (!memory.flushExperiences() && !manualTidy) return
      const scheduledFor = manualTidy ? undefined : memory.due()
      if (!manualTidy && scheduledFor === undefined) return
      manualTidy = false
      tidying = memory.tidy({ scheduledFor, signal: controller.signal })
        .catch((error) => { queueError = '记忆整理记录写入失败：' + error.message })
        .finally(() => { tidying = undefined; drain() })
    } catch (error) { queueError = '记忆整理调度失败：' + error.message }
  }

  function tick() {
    try {
      if (store.setting('scheduleEnabled') === '1') {
        for (const topic of store.topics()) if (topic.enabled && topic.nextRun <= Date.now()) enqueue(topic.id, true)
      }
      store.pruneRuns()
      pruneAgentSessions()
      drain()
      tidyMemory()
    } catch (error) { queueError = '无法安排查找：' + error.message }
  }

  async function handle(req) {
    if (!store) throw fail(setupError, 503)
    const url = new URL(req.url, 'http://localhost')
    const path = url.pathname.slice(API.length)
    if (req.method === 'GET') {
      if (path === '/topics') return store.topics()
      if (path === '/rss') return store.rssSubscriptions()
      if (path === '/bili/status') return { runtime: await sources.biliRuntime(), ...accountView() }
      if (path === '/models') return { options: await models(), selected: store.setting('model') }
      if (path === '/memory/runs') return store.recentMemoryRuns()
      if (path === '/web-search') return searchSettings()
      if (path === '/runs') return store.recentRuns(url.searchParams.has('before')
        ? number(url.searchParams.get('before'), 1, Number.MAX_SAFE_INTEGER, '运行游标') : undefined)
      if (path === '/status') {
        const history = store.recentRuns()
        const latestByTopic = new Map()
        for (const run of history) if (!latestByTopic.has(run.topicId)) latestByTopic.set(run.topicId, run)
        const modelIssue = [...latestByTopic.values()].find((run) => run.action === 'model')
        const biliEnabled = store.topics().some((topic) => topic.bili && topic.enabled)
        return { unread: store.unread(), active: active?.id, pending: queued.size, account, biliEnabled,
          scheduleEnabled: store.setting('scheduleEnabled') === '1', scheduleTime: store.setting('scheduleTime'),
          memory: { ...memory.status(), running: Boolean(tidying), queued: manualTidy },
          issue: queueError, modelIssueRun: modelIssue?.id }
      }
      if (path === '/articles') {
        const before = url.searchParams.get('before')?.split(',')
        if (before && (before.length !== 4 || !before.every((value) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value))))) {
          throw fail('资讯游标无效')
        }
        const feedback = url.searchParams.get('feedback') || ''
        if (!['', '1', '-1'].includes(feedback)) throw fail('反馈筛选无效')
        const articles = store.list({ topic: url.searchParams.get('topic'), origin: url.searchParams.get('origin'),
          favorite: url.searchParams.get('favorite') === '1',
          feedback: feedback ? Number(feedback) : undefined,
          before: before?.map(Number) })
        const last = articles.at(-1)
        return { articles, through: store.newestId(),
          next: articles.length === 40 ? `${last.collected},${last.runId},${last.rank},${last.id}` : '' }
      }
    }
    if (req.method !== 'POST') throw fail('接口不存在', 404)
    const data = await body(req)
    if (path === '/collection-prompt/open') {
      try { writeFileSync(collectionPromptFile, defaultCollectionPrompt, { flag: 'wx' }) } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
      await revealLocalFile(collectionPromptFile)
      return { opened: true }
    }
    if (path === '/collection-prompt/reset') {
      rmSync(collectionPromptFile, { force: true })
      return { restored: true }
    }
    if (path === '/memory/open') {
      await memory.open()
      return { opened: true }
    }
    if (path === '/memory/tidy') {
      if (!tidying) {
        manualTidy = true
        tidyMemory()
      }
      return { running: Boolean(tidying), queued: manualTidy }
    }
    if (path === '/rss') {
      const subscriptions = store.rssSubscriptions()
      const previous = subscriptions.find((subscription) => subscription.id === data.id)
      if (data.id && !previous) throw fail('RSS 订阅不存在', 404)
      if (data.delete === true) {
        if (!previous) throw fail('请选择要删除的 RSS 订阅')
        store.deleteRssSubscription(previous.id)
      } else {
        const name = typeof data.name === 'string' ? data.name.trim() : ''
        if (!name || name.length > 100) throw fail('RSS 订阅名称须为 1 至 100 个字符')
        let address
        try {
          if (typeof data.url !== 'string') throw fail('请输入有效的 RSS 或 Atom 地址')
          address = webUrl(data.url.trim()).href
        } catch { throw fail('请输入有效的 RSS 或 Atom 地址') }
        if (subscriptions.some(({ id, url }) => url === address && id !== previous?.id)) {
          throw fail('此 RSS 地址已添加', 409)
        }
        store.saveRssSubscription({ id: previous?.id || randomUUID(), name, url: address })
      }
      return store.rssSubscriptions()
    }
    if (path === '/topics/delete' || path === '/runs/delete' || path === '/articles/delete') {
      const values = data.ids ?? [data.id]
      if (!Array.isArray(values) || !values.length || values.length > 1000) throw fail('请选择 1 至 1000 条记录')
      if (path === '/topics/delete') {
        const existing = new Set(store.topics().map((topic) => topic.id))
        if (values.some((id) => !existing.has(id))) throw fail('有关注已不存在，请刷新后重试', 404)
        if (values.includes(active?.id)) throw fail('正在为选中的关注查找资讯，请稍后再删除', 409)
        store.deleteTopics(values)
        for (const id of values) queued.delete(id)
      } else {
        const ids = values.map((id) => number(id, 1, Number.MAX_SAFE_INTEGER, '记录标识'))
        if (path === '/runs/delete') store.deleteRuns(ids)
        else store.deleteArticles(ids)
      }
      return { deleted: true }
    }
    if (path === '/topics') {
      const previous = store.topics().find((topic) => topic.id === data.id)
      if (data.id && !previous) throw fail('关注不存在', 404)
      if (data.delete === true) {
        if (!previous) throw fail('请选择要删除的关注')
        if (active?.id === previous.id) throw fail('正在为此关注查找资讯，请稍后再删除', 409)
        queued.delete(previous.id)
        store.deleteTopic(previous.id)
        return { deleted: true }
      }
      const topic = form(data, previous?.id || randomUUID(), store.rssSubscriptions())
      const nextRun = previous?.enabled
        ? previous.nextRun : nextScheduledRun(store.setting('scheduleTime'), Date.now())
      store.saveTopic(topic, nextRun)
      return { ...topic, nextRun }
    }
    if (path === '/run') {
      const topics = store.topics().filter((topic) => data.id ? topic.id === data.id : topic.enabled)
      if (!topics.length) throw fail('请选择一条关注，或让至少一条关注参与定时查找')
      if (topics.some((topic) => !topic.rss && !topic.bili && !topic.web && !topic.zhihu)) {
        throw fail('请先为要查找的关注启用至少一个来源')
      }
      queueError = ''
      for (const topic of topics) enqueue(topic.id, false)
      drain()
      return { active: active?.id, pending: queued.size }
    }
    if (path === '/read') {
      store.clearUnread(number(data.through, 0, Number.MAX_SAFE_INTEGER, '已读范围'))
      return { unread: store.unread() }
    }
    if (path === '/articles/favorite') {
      const id = number(data.id, 1, Number.MAX_SAFE_INTEGER, '资讯标识')
      store.favorite(id, data.favorite === true)
      return { saved: true }
    }
    if (path === '/articles/feedback') {
      const id = number(data.id, 1, Number.MAX_SAFE_INTEGER, '资讯标识')
      if (data.value !== undefined && ![-1, 0, 1].includes(data.value)) throw fail('请选择有效的反馈')
      if (data.reason !== undefined && (typeof data.reason !== 'string' || data.reason.length > 1000)) {
        throw fail('反馈原因最多 1000 字')
      }
      const result = store.feedback(id, data.value, data.reason?.trim())
      if (!result) throw fail('资讯已不存在，请刷新后重试', 404)
      return result
    }
    if (path === '/settings') {
      if (data.model !== '' && !(await models()).some((row) => row.id === data.model)) throw fail('请选择宿主已配置的模型')
      store.set('model', data.model)
      return { saved: true }
    }
    if (path === '/web-search/key') {
      if (data.provider !== zhihuKey.id && !searchProviders.some(({ id }) => id === data.provider)) throw fail('搜索服务不存在')
      return { key: searchKeys()[data.provider] || '' }
    }
    if (path === '/web-search') {
      if (Object.hasOwn(data, 'selected')) {
        if (data.selected !== '' && !searchProviders.some(({ id }) => id === data.selected)) throw fail('搜索服务不存在')
        store.set('webSearchProvider', data.selected)
        return searchSettings()
      }
      if (data.provider !== zhihuKey.id && !searchProviders.some(({ id }) => id === data.provider)) throw fail('搜索服务不存在')
      if (typeof data.key !== 'string' || data.key.length > 512 || !/^[\x21-\x7e]*$/.test(data.key)) {
        throw fail('密钥格式无效')
      }
      const keys = searchKeys()
      if (data.key) keys[data.provider] = data.key
      else delete keys[data.provider]
      store.set('webSearchKeys', JSON.stringify(keys))
      return searchSettings()
    }
    if (path === '/schedule') {
      const wasEnabled = store.setting('scheduleEnabled') === '1'
      const previousTime = store.setting('scheduleTime')
      const { enabled = wasEnabled, time = previousTime } = data
      if (typeof enabled !== 'boolean') throw fail('请选择是否开启定时查找')
      if (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw fail('请输入有效的每日查找时间')
      const timeChanged = time !== previousTime
      if (enabled !== wasEnabled || timeChanged) {
        const reset = timeChanged || enabled
        store.saveSchedule(enabled, time, reset ? nextScheduledRun(time, Date.now()) : undefined)
        if (!enabled || timeChanged) {
          for (const [id, job] of queued) if (job.automated) queued.delete(id)
        }
      }
      return { scheduleEnabled: enabled, scheduleTime: time }
    }
    if (path === '/bili/install') return sources.install()
    if (path === '/bili/login' || path === '/bili/poll' || path === '/bili/logout' || path === '/bili/check') {
      const action = path.split('/').at(-1)
      const result = await sources.bili(action)
      if (action === 'check') account = result.auth ? 'connected' : 'disconnected'
      else if (result.state === 'connected' || result.state === 'disconnected') account = result.state
      if (account === 'disconnected') biliProfile = undefined
      else if (result.profile) biliProfile = result.profile
      return { ...result, profile: undefined, ...accountView() }
    }
    throw fail('接口不存在', 404)
  }

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: API, handler: async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    try {
      const url = new URL(req.url, 'http://localhost')
      if (req.method === 'GET' && url.pathname === API + '/client.css') {
        const css = readFileSync(clientStyles)
        res.setHeader('Content-Type', 'text/css; charset=utf-8')
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.end(css)
        return
      }
      if (req.method === 'GET' && url.pathname === API + '/bili/avatar') {
        const avatar = account === 'connected' ? biliProfile?.avatar : undefined
        if (!avatar || url.searchParams.get('v') !== avatarVersion(avatar)) {
          throw fail('头像不可用', 404)
        }
        const image = await fetch(avatar, {
          signal: AbortSignal.timeout(8000), redirect: 'error',
          headers: { Referer: 'https://www.bilibili.com/', Accept: 'image/*' },
        })
        const type = image.headers.get('content-type')?.split(';')[0].trim()
        if (!image.ok || !['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'].includes(type)) {
          await image.body?.cancel()
          throw fail('头像无法加载', 502)
        }
        const parts = []
        let size = 0
        for await (const part of image.body) {
          size += part.length
          if (size > 1024 * 1024) throw fail('头像文件过大', 502)
          parts.push(part)
        }
        res.setHeader('Content-Type', type)
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.end(Buffer.concat(parts))
        return
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(JSON.stringify(await handle(req)))
    } catch (error) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.statusCode = error.status || 500
      res.end(JSON.stringify({ error: error.message }))
    }
  } }), '技术资讯接口')

  ctx.effect(() => {
    const interval = store ? setInterval(tick, 30000) : undefined
    if (store) tick()
    return () => {
      clearInterval(interval)
      controller.abort()
      queued.clear()
      sources.close()
      if (draining || tidying) void Promise.allSettled([draining, tidying]).then(() => store.close())
      else store?.close()
    }
  }, '技术资讯调度')
}
