// Host half of dsh-deepseek-usage-card. Pure ESM, zero runtime dependencies.

import { timingSafeEqual } from 'node:crypto'
import { bindCleanup, resolveWebServer } from './adapter/dsh.js'
import { createUsageService, defaultDataDir } from './service.js'
import { createHolidayUpdater } from './holiday-updater.js'

export const name = 'deepseek-usage-card'
export const API_PATH = '/dsh-usage-card/api'
export const inject = ['webServer']

const MAX_BODY_BYTES = 12 * 1024 * 1024

function sendJson(res, status, body) {
  if (res.writableEnded) return
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(text)
}

function isLoopback(address) {
  if (!address) return true
  return address === '::1' || address === '127.0.0.1' || address.startsWith('::ffff:127.') || address === '::ffff:7f00:1'
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += value.length
    if (size > MAX_BODY_BYTES) throw new Error('请求体过大')
    chunks.push(value)
  }
  if (size === 0) return {}
  let parsed
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new Error('请求体不是有效的 JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('请求体必须是 JSON 对象')
  return parsed
}

export function apply(ctx) {
  const logger = console
  const dataDir = process.env.DSH_USAGE_CARD_DATA_DIR || defaultDataDir()
  const service = createUsageService({ dataDir, logger })
  const holidayUpdater = createHolidayUpdater({ dataDir, logger })
  let removeRoute = null
  let disposed = false

  const cleanup = () => {
    if (disposed) return
    disposed = true
    service.dispose()
    holidayUpdater.dispose()
    if (removeRoute !== null) {
      try {
        removeRoute()
      } catch {
        // ignore route removal failure
      }
      removeRoute = null
    }
  }
  bindCleanup(ctx, cleanup)
  void holidayUpdater.start().catch((error) => logger.warn?.('[deepseek-usage-card] 节假日更新检查失败：', error && error.message ? error.message : String(error)))

  const webServer = resolveWebServer(ctx)
  if (!webServer || typeof webServer.register !== 'function') {
    logger.warn?.('[deepseek-usage-card] webServer 服务不可用；将只运行后台拉取，界面无法连接')
  } else {
    const handler = async (req, res) => {
      try {
        if (!isLoopback(req.socket?.remoteAddress)) {
          sendJson(res, 403, { ok: false, error: '仅允许本机回环访问' })
          return
        }
        const url = new URL(req.url ?? API_PATH, 'http://127.0.0.1')
        if (req.method === 'GET') {
          if (url.pathname === `${API_PATH}/state`) {
            const view = url.searchParams.get('view') || 'week'
            sendJson(res, 200, await service.getState(view))
            return
          }
          sendJson(res, 404, { ok: false, error: '未知接口' })
          return
        }
        if (req.method !== 'POST') {
          res.setHeader('allow', 'GET, POST')
          sendJson(res, 405, { ok: false, error: 'method not allowed' })
          return
        }
        if (url.pathname !== `${API_PATH}/action`) {
          sendJson(res, 404, { ok: false, error: '未知接口' })
          return
        }
        if (!safeEqual(req.headers['x-dsuc-token'], service.csrf)) {
          sendJson(res, 403, { ok: false, error: '缺少或无效的请求令牌' })
          return
        }
        const body = await readJsonBody(req)
        const action = typeof body.action === 'string' ? body.action : ''
        const view = typeof body.view === 'string' ? body.view : 'week'
        switch (action) {
          case 'state':
            sendJson(res, 200, await service.getState(view))
            return
          case 'refresh':
            sendJson(res, 200, await service.refresh(view))
            return
          case 'config': {
            await service.setConfig(body.config)
            sendJson(res, 200, await service.getState(view))
            return
          }
          case 'token': {
            await service.setToken(body.token)
            // Saving a token validates it against the real platform on the first pull.
            sendJson(res, 200, await service.refresh(view))
            return
          }
          case 'clear-token': {
            await service.clearToken()
            sendJson(res, 200, await service.getState(view))
            return
          }
          case 'delete': {
            const fromDate = String(body.fromDate ?? '')
            const toDate = String(body.toDate ?? '')
            const result = await service.deleteRange(fromDate, toDate)
            sendJson(res, 200, { ok: true, deleted: result, state: await service.getState(view) })
            return
          }
          case 'export': {
            const result = await service.exportBackup(body.format, body.month ?? null)
            sendJson(res, 200, { ok: true, ...result })
            return
          }
          case 'import': {
            const stats = await service.importBackup({
              format: body.format,
              content: body.content,
              mode: body.mode,
            })
            sendJson(res, 200, { ok: true, stats, state: await service.getState(view) })
            return
          }
          default:
            sendJson(res, 400, { ok: false, error: '未知操作' })
        }
      } catch (error) {
        const message = error && error.message ? String(error.message).slice(0, 500) : '请求处理失败'
        logger.warn?.('[deepseek-usage-card] 请求失败：', message)
        sendJson(res, 400, { ok: false, error: message })
      }
    }
    try {
      // wildcard subpaths: the handler itself routes /state and /action.
      removeRoute = webServer.register({ kind: 'prefix', path: API_PATH, handler })
    } catch (error) {
      logger.error?.('[deepseek-usage-card] 注册路由失败：', error && error.message)
      removeRoute = null
    }
  }

  service
    .init()
    .then(() => {
      if (!disposed) service.start()
    })
    .catch((error) => {
      logger.error?.('[deepseek-usage-card] 初始化失败：', error && error.message)
    })
}

export { createUsageService } from './service.js'
