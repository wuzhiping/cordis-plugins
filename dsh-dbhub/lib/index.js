'use strict'

/**
 * dsh-dbhub — 宿主半邊。
 *
 * 兩件事：
 *   1. `/status`    —— 連線狀態（不含秘密）
 *   2. `/dashboard` —— 目前只回「MCP 端點 + 工具清單」；資料項目等看到實際
 *                      端點與工具形狀再定（見 README 的〈下一步〉）
 *
 * 憑證從哪來：本機 `refs.<金鑰>` 依 MASK.md 遮蔽後，POST 到
 * `https://abc.feg.com.tw/BDD/API/AI/dsh/storage/dbhub`，換回 DBHub 的 MCP 位址與
 * 認證。**認證只在宿主記憶體裡**；瀏覽器半邊只跟同源路由對話。
 *
 * 唯一的例外是 `POST /export`：使用者在面板上按下「複製設定」時，宿主才把設定
 * 回給瀏覽器，好讓他複製到別的工具。那一條受自訂標頭、POST-only 與
 * `DSH_DBHUB_NO_EXPORT` 三道限制（與 dsh-minio-s3 的 /export 同一套做法）。
 */

const { ConfigProvider, DEFAULT_STORAGE_URL } = require('./storage')
const { McpClient, collectAssetMetrics, collectObjectStats, describeServer } = require('./mcp')

const name = 'dsh-dbhub'
const BASE = '/plugins/dsh-dbhub'

/** 對外可見的版本（/status 會回，方便確認線上跑的是哪一版）。 */
const VERSION = '0.1.0'

/** 這個外掛自己的路由。 */
const ROUTE = {
  status: `${BASE}/status`,
  dashboard: `${BASE}/dashboard`,
  export: `${BASE}/export`,
}

/** dashboard 的快取時間。 */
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
      storageUrl: DEFAULT_STORAGE_URL,
      cacheTtlMs: DASHBOARD_TTL_MS,
    })

    /**
     * 只回「有沒有連上、從哪來的、失敗在哪一步」—— 不回位址、帳密或任何標頭。
     *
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
          tried: Array.isArray(result.tried) ? result.tried : [],
        })
        return
      }
      const config = result.config
      sendJson(res, 200, {
        ok: true,
        version: VERSION,
        mcp_host: hostnameOf(config.mcpUrl),
        credential_ref: config.ref,
        credential_source: config.source,
        storage_url: config.storageUrl,
        fetched_at: new Date(config.fetchedAt).toISOString(),
        expires_at: new Date(config.expiresAt).toISOString(),
      })
    }

    // dashboard 的快取：同一份資料在 TTL 內不重算。
    let dashboardCache = null
    let dashboardInflight = null

    /**
     * 目前只回「MCP 端點 + 工具清單」—— 資料項目還沒定。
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
        const client = new McpClient({ url: config.mcpUrl, headers: config.headers })
        try {
          const backend = await describeServer(client)
          backend.mcp_endpoint = client.url
          // 資料物件統計：用 storage 給的認證走 MCP 的 search_objects 工具。
          const stats = await collectObjectStats(client)
          backend.objects = stats
          // 資產指標：用只讀 SQL 補體積、空表、註釋覆蓋率、最後統計時間。
          const assets = await collectAssetMetrics(client)
          // 註釋覆蓋率 = 有說明的欄位 ÷ 全部欄位（欄位說明來自 search_objects full）。
          const detailed = stats.tables_detail || []
          const columns = detailed.reduce((sum, table) => sum + (table.columnCount || 0), 0)
          const documentedColumns = (stats.tables_detail || []).reduce((sum, table) => sum + (table.documentedColumns || 0), 0)
          const tablesWithComment = detailed.filter((table) => table.comment).length
          assets.documentedTables = tablesWithComment
          assets.documentedColumns = documentedColumns
          assets.totalColumns = columns || null
          assets.commentCoverage = columns > 0 ? documentedColumns / columns : null
          assets.tableCommentCoverage = detailed.length ? tablesWithComment / detailed.length : null
          backend.assets = assets
          const generatedAt = new Date().toISOString()
          dashboardCache = { backend, generatedAt, expiresAt: Date.now() + DASHBOARD_TTL_MS }
          return { ok: true, cached: false, generated_at: generatedAt, backend }
        } catch (error) {
          return {
            ok: false,
            stage: 'mcp',
            error: 'DBHub MCP 呼叫失敗：' + ((error && error.message) || String(error)),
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
     * 匯出連線設定（使用者按下「複製設定」才會走到這裡）。
     *
     * 三道防：`DSH_DBHUB_NO_EXPORT=1` 可整個關掉；只接受 POST（不被預取）；
     * 要求自訂標頭 `X-DSH-Dbhub: export`（跨站「簡單請求」帶不出自訂標頭）。
     * 只記「有人匯出過」，不記內容。
     */
    async function handleExport(req, res) {
      if (process.env.DSH_DBHUB_NO_EXPORT === '1') {
        sendJson(res, 403, { ok: false, error: '此部署已停用匯出（DSH_DBHUB_NO_EXPORT=1）' })
        return
      }
      if (!req || req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' })
        return
      }
      const headers = req.headers || {}
      if (String(headers['x-dsh-dbhub'] || '') !== 'export') {
        sendJson(res, 400, { ok: false, error: '缺少 X-DSH-Dbhub: export 標頭' })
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
      console.log('[dsh-dbhub] 使用者匯出了連線設定（含認證）')
      sendJson(res, 200, {
        ok: true,
        provider: 'dbhub',
        mcpUrl: config.mcpUrl,
        mcpHost: host || null,
        instanceName: host ? host.split('.')[0] : null,
        authHeader: config.headers && config.headers.Authorization ? config.headers.Authorization : null,
        source: 'BDD storage /BDD/API/AI/dsh/storage/dbhub',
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
          }
        },
      }), 'dsh-dbhub:route ' + routePath)
    }
  },
}
