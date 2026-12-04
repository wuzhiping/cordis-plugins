'use strict'

/**
 * dsh-kestra — 宿主半邊
 *
 * 目前只做一件事：把 Kestra 的連線設定解析出來，並用一條同源路由把**不含秘密**
 * 的狀態交給瀏覽器半邊的面板。
 *
 * 設定從哪來（lib/storage.js）：本機 `refs.AIFE_API_KEY` 依 MASK.md 遮蔽後 POST
 * 到 `abc.feg.com.tw/BDD/API/AI/dsh/storage/kestra`，換回 Kestra 的位址與認證。
 * **帳密只在宿主記憶體裡** —— 面板拿不到、也不需要。
 *
 * 面板接下來要用的 Kestra MCP 端點與認證，也從同一份設定長出來（見
 * lib/kestra.js）；這個外掛不會把它們送進瀏覽器。
 */

const { ConfigProvider, DEFAULT_STORAGE_URL } = require('./storage')
const { KestraClient, collectDashboard, derivePlatformUrl, resolveStatsClient } = require('./kestra')

const name = 'dsh-kestra'
const BASE = '/plugins/dsh-kestra'

/** 對外可見的版本（/status 會回，方便確認線上跑的是哪一版）。 */
const VERSION = '0.1.0'

/** 這個外掛自己的路由。 */
const ROUTE = {
  status: `${BASE}/status`,
  dashboard: `${BASE}/dashboard`,
  export: `${BASE}/export`,
}

/** dashboard 的快取時間（參考頁面也是 5 分鐘刷新）。 */
const DASHBOARD_TTL_MS = 5 * 60 * 1000

/** JSON 回應的小工具。 */
function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/** URL → 主機名（壞掉的網址回空字串，不讓它炸掉整個 dashboard）。 */
function hostnameOf(url) {
  if (typeof url !== 'string' || url === '') return ''
  try {
    return new URL(url).hostname
  } catch (_) {
    return ''
  }
}

module.exports = {
  name,
  inject: ['webServer'],
  apply(ctx) {
    const provider = new ConfigProvider({
      storageUrl: process.env.DSH_KESTRA_STORAGE_URL || DEFAULT_STORAGE_URL,
    })

    /**
     * 只回「有沒有連上、從哪來的、失敗在哪一步」—— 不回位址、帳密或任何標頭。
     * @param res - HTTP 回應。
     * @param force - true 時跳過快取重查一次 storage。
     */
    async function handleStatus(res, force) {
      const result = await provider.get({ force: force === true })
      if (!result.ok) {
        sendJson(res, 200, {
          ok: false,
          version: VERSION,
          stage: result.stage || 'request',
          error: result.error || '未知錯誤',
          status: typeof result.status === 'number' ? result.status : null,
          storage_url: provider.storageUrl,
          // 試過哪幾把（ref × 遮蔽形狀）—— 讓人一眼看出「請求形狀對，是鑰匙不對」。
          tried: Array.isArray(result.tried) ? result.tried : [],
        })
        return
      }
      const config = result.config
      let host = ''
      try {
        host = new URL(config.mcpUrl).hostname
      } catch (_) {
        host = ''
      }
      sendJson(res, 200, {
        ok: true,
        version: VERSION,
        mcp_host: host,
        tenant: config.tenant || null,
        namespace: config.namespace || null,
        credential_ref: config.ref,
        credential_source: config.source,
        storage_url: config.storageUrl,
        fetched_at: new Date(config.fetchedAt).toISOString(),
        expires_at: new Date(config.expiresAt).toISOString(),
      })
    }

    // dashboard 的快取：同一份資料在 TTL 內不重算（每次重算都要打十幾次 MCP）。
    let dashboardCache = null
    let dashboardInflight = null

    /**
     * 用設定裡的 Kestra MCP 端點算一張 dashboard。
     *
     * 設定（位址 + 認證）來自 storage/kestra，**只在宿主記憶體裡**；這裡回給瀏覽器
     * 的只有彙總好的統計數字。
     *
     * @param res - HTTP 回應。
     * @param force - true 時跳過快取重算。
     */
    async function handleDashboard(res, force) {
      const cached = dashboardCache
      if (!force && cached && cached.expiresAt > Date.now()) {
        sendJson(res, 200, { ok: true, cached: true, generated_at: cached.generatedAt, backend: cached.backend })
        return
      }
      if (dashboardInflight) {
        const result = await dashboardInflight
        sendJson(res, 200, result)
        return
      }

      dashboardInflight = (async () => {
        const configResult = await provider.get()
        if (!configResult.ok) {
          return {
            ok: false,
            stage: configResult.stage || 'request',
            error: configResult.error || '未知錯誤',
            status: typeof configResult.status === 'number' ? configResult.status : null,
            tried: Array.isArray(configResult.tried) ? configResult.tried : [],
          }
        }
        const config = configResult.config
        // 統計工具在 platform server 上；設定給的可能是租戶 server（只有 flow 工具），
        // 所以兩個候選都試，用第一個真的有 list_executions 的。
        const candidates = []
        const platformUrl = derivePlatformUrl(config.mcpUrl)
        if (platformUrl && platformUrl !== config.mcpUrl) {
          candidates.push(new KestraClient({ url: platformUrl, headers: config.headers, tenant: config.tenant }))
        }
        candidates.push(new KestraClient({ url: config.mcpUrl, headers: config.headers, tenant: config.tenant }))
        try {
          const resolved = await resolveStatsClient(candidates)
          const backend = await collectDashboard(resolved.client, { timeZone: process.env.DSH_KESTRA_TZ || 'Asia/Shanghai' })
          backend.mcp_endpoint = resolved.endpoint
          backend.mcp_tools = resolved.tools.length
          // 實例名稱 = 設定裡的域名首段（例如 aife-kestra.saas.feg.cn → aife-kestra）。
          // 面板要顯示的是這個，而不是 edition（OSS/EE 那是版本類型，不是名字）。
          const host = hostnameOf(resolved.endpoint) || hostnameOf(config.mcpUrl)
          backend.instance = Object.assign({}, backend.instance, {
            host: host || null,
            name: host ? host.split('.')[0] : null,
          })
          const generatedAt = new Date().toISOString()
          dashboardCache = { backend, generatedAt, expiresAt: Date.now() + DASHBOARD_TTL_MS }
          return { ok: true, cached: false, generated_at: generatedAt, backend }
        } catch (error) {
          return {
            ok: false,
            stage: 'mcp',
            error: 'Kestra MCP 呼叫失敗：' + ((error && error.message) || String(error)),
          }
        }
      })()

      try {
        const result = await dashboardInflight
        sendJson(res, 200, result)
      } finally {
        dashboardInflight = null
      }
    }

    /**
     * 匯出連線設定（使用者在面板上按下「複製設定」才會走到這裡）。
     *
     * 這是**唯一**會把認證交給瀏覽器的路徑，所以照 dsh-minio-s3 的做法加三道防：
     *   1. `DSH_KESTRA_NO_EXPORT=1` 可整個關掉（維運面的斷路器）；
     *   2. 只接受 POST（不被預取、不被快取）；
     *   3. 要求自訂標頭 `X-DSH-Kestra: export` —— 跨站表單或 <img> 這種
     *      「簡單請求」帶不出自訂標頭，必須先過 CORS 預檢。
     *
     * 只記「有人匯出過」，不記內容 —— 認證不進日誌。
     */
    async function handleExport(req, res) {
      if (process.env.DSH_KESTRA_NO_EXPORT === '1') {
        sendJson(res, 403, { ok: false, error: '此部署已停用匯出（DSH_KESTRA_NO_EXPORT=1）' })
        return
      }
      if (!req || req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' })
        return
      }
      const headers = req.headers || {}
      if (String(headers['x-dsh-kestra'] || '') !== 'export') {
        sendJson(res, 400, { ok: false, error: '缺少 X-DSH-Kestra: export 標頭' })
        return
      }
      const result = await provider.get()
      if (!result.ok) {
        sendJson(res, 200, {
          ok: false,
          stage: result.stage || 'config',
          error: result.error || '連線不可用',
        })
        return
      }
      const config = result.config
      const host = hostnameOf(config.mcpUrl)
      console.log('[dsh-kestra] 使用者匯出了連線設定（含認證）')
      sendJson(res, 200, {
        ok: true,
        provider: 'kestra',
        mcpUrl: config.mcpUrl,
        mcpHost: host || null,
        instanceName: host ? host.split('.')[0] : null,
        authHeader: config.headers && config.headers.Authorization ? config.headers.Authorization : null,
        tenant: config.tenant || null,
        namespace: config.namespace || null,
        source: 'BDD storage /BDD/API/AI/dsh/storage/kestra',
      })
    }

    const table = [
      [ROUTE.status, (req, res) => handleStatus(res, false)],
      [ROUTE.dashboard, (req, res) => handleDashboard(res, false)],
      [ROUTE.export, (req, res) => handleExport(req, res)],
    ]

    for (const [routePath, handler] of table) {
      ctx.effect(() => ctx.webServer.register({
        kind: 'exact',
        path: routePath,
        handler: async (req, res) => {
          try {
            await handler(req, res)
          } catch (error) {
            if (!res.headersSent) sendJson(res, 500, { ok: false, error: (error && error.message) || String(error) })
            else try { res.end() } catch (_) { /* already sent */ }
          }
        },
      }), `dsh-kestra: route ${routePath}`)
    }
  },
  /** 離線測試面：純函式值得釘住。 */
  __test: {
    BASE,
    ROUTE,
    VERSION,
  },
}
