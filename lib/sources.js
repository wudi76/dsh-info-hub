import { execFile, spawn } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { existsSync } from 'node:fs'
import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { BlockList, isIP } from 'node:net'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execPython = promisify(execFile)

export function webUrl(value, base) {
  const url = new URL(value, base)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('请输入 HTTP 或 HTTPS 地址')
  }
  url.hash = ''
  return url
}

const blocked = new BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
]) blocked.addSubnet(address, prefix, 'ipv4')
for (const [address, prefix] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]]) {
  blocked.addSubnet(address, prefix, 'ipv6')
}
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')

const timeoutErrors = new Set(['ABORT_ERR', 'ETIMEDOUT', 'ERR_SOCKET_TIMEOUT'])

async function readPublic(value, { maxMiB = 3, redirects = 0, roundSignal } = {}) {
  const url = webUrl(value)
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  const family = isIP(hostname)
  const timeout = AbortSignal.timeout(15000)
  const signal = roundSignal ? AbortSignal.any([roundSignal, timeout]) : timeout
  signal.throwIfAborted()
  const addresses = family ? [{ address: hostname, family }] : await new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    lookup(hostname, { all: true }).then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort))
  })
  const publicAddresses = addresses.filter(({ address, family }) =>
    family === 4 ? !blocked.check(address, 'ipv4')
      : globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6'))
  const target = publicAddresses.find((address) => address.family === 4) || publicAddresses[0]
  if (!target) throw new Error('来源地址必须指向公网')
  const response = await new Promise((resolve, reject) => {
    const request = url.protocol === 'https:' ? https : http
    const outgoing = request(url, {
      signal,
      agent: false,
      family: target.family,
      lookup: (_, __, done) => done(null, target.address, target.family),
      headers: { 'User-Agent': 'DSH-Tech-Brief/0.1', Accept: 'application/rss+xml, application/atom+xml, text/html, */*' },
    }, resolve)
    outgoing.once('error', reject)
    outgoing.end()
  })
  if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
    response.resume()
    if (redirects >= 3) throw new Error('来源重定向过多')
    return readPublic(webUrl(response.headers.location, url), { maxMiB, redirects: redirects + 1, roundSignal })
  }
  if (response.statusCode < 200 || response.statusCode >= 300) {
    response.resume()
    const error = new Error(`来源返回 HTTP ${response.statusCode}`)
    const retryAfter = response.headers['retry-after']
    if (retryAfter) {
      const delay = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now()
      if (Number.isFinite(delay)) error.retryMs = Math.max(0, delay)
    }
    throw error
  }
  const parts = []
  let bytes = 0
  for await (const part of response) {
    bytes += part.length
    if (bytes > maxMiB * 1024 * 1024) throw new Error(`来源内容超过 ${maxMiB} MiB`)
    parts.push(part)
  }
  const data = Buffer.concat(parts)
  const declared = /charset\s*=\s*["']?([\w-]+)/i.exec(response.headers['content-type'] || '')?.[1]
    || /<\?xml[^>]+encoding=["']([\w-]+)/i.exec(data.subarray(0, 200).toString('ascii'))?.[1]
  return { raw: new TextDecoder(declared || 'utf-8').decode(data), url }
}

export function createSources(dataPath, dshHome) {
  const publicWorker = { queue: Promise.resolve() }
  const biliWorker = { queue: Promise.resolve() }
  let closed = false
  let installation
  let runtimeProbe
  const runtimeImports = 'import aiohttp, qrcode, PIL; from bilibili_api import Credential, user'
  const installAbort = new AbortController()
  const worker = fileURLToPath(new URL('./source_worker.py', import.meta.url))
  const requirements = fileURLToPath(new URL('./requirements.txt', import.meta.url))
  const windows = process.platform === 'win32'
  const pythonPath = windows ? ['python.exe'] : ['bin', 'python3']
  const venv = join(dataPath, '.venv')
  const venvPython = join(venv, ...(windows ? ['Scripts', 'python.exe'] : pythonPath))
  const pythonCandidates = [
    dshHome && join(dshHome, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', ...pythonPath),
    process.resourcesPath && join(process.resourcesPath, 'runtime', 'primary-runtime', 'dependencies', 'python', ...pythonPath),
  ]
  const basePython = () => process.env.TECH_BRIEF_PYTHON ||
    pythonCandidates.find((file) => file && existsSync(file)) || (windows ? 'python' : 'python3')

  function install() {
    if (closed) throw new Error('插件已停止')
    if (installation) return installation
    const options = { cwd: dataPath, windowsHide: true, timeout: 240000, signal: installAbort.signal }
    installation = (async () => {
      if (!existsSync(venvPython)) {
        try {
          await execPython(basePython(), ['-m', 'venv', venv], options)
        } catch (error) {
          throw new Error(error.code === 'ENOENT' ? '未找到可用的 Python' : '创建插件 Python 环境失败')
        }
      }
      try {
        await execPython(venvPython, ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '-r', requirements], options)
        await execPython(venvPython, ['-c', runtimeImports], options)
      } catch {
        throw new Error('B 站依赖安装失败，请检查网络和插件目录权限后重试')
      }
      runtimeProbe = Promise.resolve(true)
      return { installed: true }
    })().finally(() => { installation = undefined })
    return installation
  }

  function run(command, data, signal) {
    const publicContent = command === 'feed' || command === 'html'
    const workerState = publicContent ? publicWorker : biliWorker
    const task = workerState.queue.then(() => new Promise((resolve, reject) => {
      signal?.throwIfAborted()
      if (closed) { reject(new Error('来源读取已结束')); return }
      if (!publicContent && installation) { reject(new Error('B 站运行环境正在安装')); return }
      const interpreter = !installation && existsSync(venvPython) ? venvPython : basePython()
      if (workerState.process?.interpreter !== interpreter) {
        workerState.process?.child.kill()
        workerState.process = undefined
      }
      if (!workerState.process) {
        const child = spawn(interpreter, [
          '-X', 'utf8', '-u', worker, join(dataPath, 'bili-account.json'),
        ], { cwd: dataPath, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
        child.stdin.on('error', () => {})
        child.on('error', () => {})
        workerState.process = { child, interpreter, lines: createInterface({ input: child.stdout }) }
        child.once('close', () => {
          if (workerState.process?.child === child) workerState.process = undefined
        })
      }
      const { child, lines } = workerState.process
      const stop = (error) => {
        if (workerState.process?.child === child) workerState.process = undefined
        finish(error)
        child.kill()
      }
      const aborted = () => stop(signal.reason)
      const timer = setTimeout(() => stop(new Error('来源读取超时')), 25000)
      const failed = (error) => finish(new Error(error.code === 'ENOENT'
        ? '未找到 DSH 或系统 Python，请检查运行环境或配置 TECH_BRIEF_PYTHON' : '来源进程退出'))
      const exited = () => failed({})
      const received = (line) => {
        try {
          const response = JSON.parse(line)
          finish(response.ok ? null : new Error(response.error), response.result)
        } catch (error) {
          finish(error)
        }
      }
      function finish(error, result) {
        clearTimeout(timer)
        signal?.removeEventListener('abort', aborted)
        lines.off('line', received)
        child.off('error', failed)
        child.off('close', exited)
        if (error) reject(error)
        else resolve(result)
      }
      lines.once('line', received)
      child.once('error', failed)
      child.once('close', exited)
      signal?.addEventListener('abort', aborted, { once: true })
      child.stdin.write(JSON.stringify({ command, data }) + '\n', (error) => {
        if (error) failed(error)
      })
    }))
    workerState.queue = task.catch(() => {})
    return task
  }

  return {
    async feed(address, roundSignal) {
      let response
      try {
        response = await readPublic(address, { maxMiB: 8, roundSignal })
      } catch (error) {
        roundSignal?.throwIfAborted()
        if (timeoutErrors.has(error.code) || error.name === 'TimeoutError') {
          throw new Error('RSS 源连接或读取超时', { cause: error })
        }
        if (error.code === 'ENOTFOUND' || error.code === 'EAI_AGAIN') {
          throw new Error('无法解析 RSS 源域名，请检查网络或 DNS', { cause: error })
        }
        throw error
      }
      const { raw, url } = response
      const items = await run('feed', { raw }, roundSignal)
      return items.flatMap((item) => {
        if (!item.url || !item.title) return []
        try {
          const link = webUrl(item.url, url).href
          return [{ ...item, entryId: item.id, id: link, url: link, origin: 'rss' }]
        } catch {
          return []
        }
      })
    },
    async article(address, roundSignal) {
      const { raw } = await readPublic(address, { roundSignal })
      return run('html', { raw }, roundSignal)
    },
    bili: run,
    biliRuntime() {
      if (installation) return Promise.resolve('installing')
      if (!runtimeProbe) {
        const interpreter = existsSync(venvPython) ? venvPython : basePython()
        runtimeProbe = execPython(interpreter, ['-B', '-c', runtimeImports], {
          cwd: dataPath, windowsHide: true, timeout: 10000, signal: installAbort.signal,
        }).then(() => true, () => false)
      }
      return runtimeProbe.then((ready) => ready ? 'ready' : 'missing')
    },
    install,
    close() {
      closed = true
      installAbort.abort()
      publicWorker.process?.child.kill()
      biliWorker.process?.child.kill()
    },
  }
}

export function createRssTool(sources, subscriptions) {
  return {
    name: 'rss_list',
    description: '分页查看指定 RSS 订阅源本轮新增的文章，默认第 1 页。',
    properties: {
      subscriptionId: { type: 'string', enum: subscriptions.map(({ id }) => id) },
      page: { type: 'integer', minimum: 1 },
    },
    required: ['subscriptionId'],
    query({ subscriptionId }, signal) {
      const subscription = subscriptions.find(({ id }) => id === subscriptionId)
      if (!subscription) throw Error('请选择已配置的 RSS 订阅')
      const { url, name } = subscription
      return { key: 'rss:' + url, label: 'RSS · ' + name, load: () => sources.feed(url, signal) }
    },
  }
}

function biliLoginError(message) {
  return Object.assign(Error(message), { action: 'bili', hint: '请在资讯设置中扫码登录 B 站' })
}

export function createBiliTools(sources, creators) {
  let auth
  const page = { type: 'integer', minimum: 1, maximum: 5 }
  return [
    { name: 'bili_search', description: '按关键词搜索 B 站视频，每页按发布时间排序。', command: 'search',
      properties: { query: { type: 'string', minLength: 2, maxLength: 100 }, page }, required: ['query'] },
    ...(creators.length ? [{ name: 'bili_uploads', description: '查看已配置 UP 主的投稿。', command: 'uploads',
      properties: { uid: { type: 'string', enum: creators }, page }, required: ['uid'] }] : []),
  ].map(({ command, ...tool }) => ({
    ...tool,
    query(args, signal) {
      const pageNumber = args.page ?? 1
      if (pageNumber > 5) throw Error('页码须在 1 至 5 之间')
      const uploads = command === 'uploads'
      const value = uploads ? args.uid : (typeof args.query === 'string' ? args.query.trim() : '')
      if (uploads ? !creators.includes(value) : value.length < 2 || value.length > 100) {
        throw Error(uploads ? '请选择已配置的 UP 主' : '关键词须为 2 至 100 字符')
      }
      return { key: 'bili:' + command + ':' + value, label: 'B 站 · ' + value, async load() {
        auth ??= (async () => {
          const account = await sources.bili('check', undefined, signal)
          if (!account.auth) throw biliLoginError('请扫码登录 B 站')
        })().catch((error) => { auth = undefined; throw error })
        await auth
        signal.throwIfAborted()
        const rows = await sources.bili(command, { [uploads ? 'uid' : 'keyword']: value, page: pageNumber }, signal)
        if (!Array.isArray(rows)) {
          auth = undefined
          throw biliLoginError('B 站登录已过期，请重新扫码')
        }
        return rows.filter(({ id }) => /^BV[\dA-Za-z]{10}$/.test(id)).map((row) =>
          ({ ...row, url: 'https://www.bilibili.com/video/' + row.id, origin: 'bili' }))
      } }
    },
  }))
}

export async function readBiliCandidate(sources, id, signal) {
  const result = await sources.bili('subtitle', { id, comments: true }, signal)
  if (result.auth === false) throw biliLoginError('B 站登录已过期，请重新扫码')
  return { ...result, evidenceSource: 'B 站字幕' }
}

export async function readWebCandidate(sources, item, signal) {
  return { ...await sources.article(item.url, signal), evidenceSource: '原文正文' }
}

export async function readRssCandidate(sources, item, signal) {
  const body = item.body || ''
  if (body.trim().length >= 100) return { body, evidenceSource: 'RSS 正文' }
  try {
    const article = await readWebCandidate(sources, item, signal)
    if (article.body?.trim()) return article
    return { ...article, body, evidenceSource: 'RSS 摘要' }
  } catch (error) {
    signal.throwIfAborted()
    if (!body.trim()) throw error
    return { body, evidenceSource: 'RSS 摘要', failure: error }
  }
}
