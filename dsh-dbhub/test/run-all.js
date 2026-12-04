'use strict'

/**
 * dsh-dbhub — 離線測試。
 *
 * 覆蓋：
 *   1. 遮蔽金鑰與 refs
 *   2. 只准把遮蔽金鑰送到 abc.feg.com.tw
 *   3. storage 回應的欄位容錯（含 **header 值帶引號** 的實際形狀）
 *   4. MCP 回應解析（純 JSON / SSE）
 *   5. host 路由與 dashboard
 *   6. client 靜態 bundle 的形狀
 *   7. 安全：憑證與 email 不出現在程式碼與文件裡
 */

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
let passed = 0

function check(label, fn) {
  try {
    fn()
    passed += 1
    console.log('  [ok]   ' + label)
  } catch (error) {
    console.log('  [FAIL] ' + label + ' :: ' + error.message)
    throw error
  }
}

async function section(title, fn) {
  console.log('\n=== ' + title + ' ===')
  await fn()
}

async function main() {
  const storage = require(path.join(ROOT, 'lib', 'storage.js'))
  const mcp = require(path.join(ROOT, 'lib', 'mcp.js'))

  // -------------------------------------------------------------------------
  await section('1. storage —— 遮蔽與 refs', async () => {
    // 遮蔽長度取決於金鑰長度（實測的金鑰是 25 字元 → 遮蔽 71 字元）。
    const sampleKey = 'sk-QbHxxxxxxxxxxxxxxxxxx'
    check('遮蔽是 71 字元', () => {
      const masked = storage.maskKey(sampleKey)
      assert.equal(masked.length, 71)
      assert.ok(masked.startsWith('sk-'))
    })
    check('遮蔽可以還原成原值（BASE64 是可逆的）', () => {
      const key = sampleKey
      const masked = storage.maskKey(key)
      const raw = Buffer.from(masked.slice(3), 'base64').toString('utf8')
      assert.equal(raw.slice(0, key.length), key)
    })
    check('refs 順序：DBHUB_API_KEY 最前', () => {
      assert.equal(storage.CREDENTIAL_REFS[0], 'DBHUB_API_KEY')
      assert.ok(storage.CREDENTIAL_REFS.includes('AIFE_API_KEY'))
    })
    check('storage 端點是 /storage/dbhub', () => {
      assert.equal(storage.DEFAULT_STORAGE_URL, 'https://abc.feg.com.tw/BDD/API/AI/dsh/storage/dbhub')
    })
  })

  // -------------------------------------------------------------------------
  await section('2. storage —— 只准送到 abc.feg.com.tw', async () => {
    check('其他主機被拒', () => {
      assert.throws(
        () => storage.requireStorageUrl('https://evil.example.com/BDD/API/AI/dsh/storage/dbhub'),
        /拒絕/,
      )
    })
    check('abc.feg.com.tw 放行', () => {
      const url = storage.requireStorageUrl('https://abc.feg.com.tw/BDD/API/AI/dsh/storage/dbhub')
      assert.equal(url, 'https://abc.feg.com.tw/BDD/API/AI/dsh/storage/dbhub')
    })
  })

  // -------------------------------------------------------------------------
  await section('3. storage —— 回應的欄位容錯', async () => {
    check('實際形狀：MCP_URL + header（值帶引號）', () => {
      const config = storage.extractDbhubConfig({
        MCP_URL: 'http://aife-dbhub.saas.feg.cn/mcp',
        header: 'Authorization: "Bearer TEST-TOKEN-VALUE"',
      })
      assert.equal(config.ok, true)
      assert.equal(config.mcpUrl, 'http://aife-dbhub.saas.feg.cn/mcp')
      // 帶引號的 token 必須被剝掉 —— 帶著引號送出去對方會回 401（實測）
      assert.equal(config.headers.Authorization, 'Bearer TEST-TOKEN-VALUE')
    })
    check('header 值不帶引號時原樣保留', () => {
      const config = storage.extractDbhubConfig({
        MCP_URL: 'http://x/mcp',
        header: 'Authorization: Basic abc123',
      })
      assert.equal(config.headers.Authorization, 'Basic abc123')
    })
    check('只有 url 時推導 /mcp', () => {
      const config = storage.extractDbhubConfig({ DBHUB_URL: 'http://aife-dbhub.saas.feg.cn', DBHUB_TOKEN: 'x' })
      assert.equal(config.mcpUrl, 'http://aife-dbhub.saas.feg.cn/mcp')
      assert.equal(config.headers.Authorization, 'Bearer x')
    })
    check('空回應 → 講清楚是記錄沒內容', () => {
      const config = storage.extractDbhubConfig({})
      assert.equal(config.ok, false)
      assert.match(config.error, /空的/)
    })
    check('有欄位但沒有認證 → 講清楚缺什麼', () => {
      const config = storage.extractDbhubConfig({ MCP_URL: 'http://x/mcp' })
      assert.equal(config.ok, false)
      assert.match(config.error, /沒有認證資訊/)
    })
  })

  // -------------------------------------------------------------------------
  await section('4. mcp —— 回應解析', async () => {
    check('純 JSON 回應', () => {
      assert.deepEqual(mcp.parseRpcBody('{"jsonrpc":"2.0","id":1,"result":{"ok":true}}').result, { ok: true })
    })
    check('SSE：event 與 data 同一行（實測形狀）', () => {
      const body = 'event: message data: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n\n'
      assert.equal(mcp.parseRpcBody(body).result.ok, true)
    })
    check('工具結果的 text 是 JSON 字串時要再 parse 一次', () => {
      const payload = mcp.extractToolPayload({ content: [{ type: 'text', text: '{"total":5}' }] })
      assert.deepEqual(payload, { total: 5 })
    })
    check('工具報錯時拋出可讀訊息', () => {
      assert.throws(
        () => mcp.extractToolPayload({ isError: true, content: [{ type: 'text', text: 'boom' }] }),
        /boom/,
      )
    })
  })

  // -------------------------------------------------------------------------
  await section('5. host —— 路由與 dashboard', async () => {
    const routes = []
    const plugin = require(path.join(ROOT, 'lib', 'index.js'))
    const ctx = {
      webServer: { register(spec) { routes.push(spec); return function () {} } },
      effect(fn) { fn() },
    }
    plugin.apply(ctx)
    check('註冊了 status / dashboard / export 三條 exact 路由', () => {
      const paths = routes.map((r) => r.path).sort()
      assert.deepEqual(paths, [
        '/plugins/dsh-dbhub/dashboard',
        '/plugins/dsh-dbhub/export',
        '/plugins/dsh-dbhub/status',
      ])
      assert.ok(routes.every((r) => r.kind === 'exact'))
    })

    // 假 storage + 假 MCP：整條鏈路離線可測。
    const originalFetch = globalThis.fetch
    globalThis.fetch = async (url, init) => {
      const target = String(url)
      if (target.includes('/storage/dbhub')) {
        return {
          ok: true, status: 200,
          async text() {
            return JSON.stringify({
              MCP_URL: 'http://aife-dbhub.saas.feg.cn/mcp',
              header: 'Authorization: "Bearer TEST-TOKEN-VALUE"',
            })
          },
        }
      }
      if (target.includes('/mcp')) {
        const body = JSON.parse(init.body)
        if (body.method === 'initialize') {
          return {
            ok: true, status: 200,
            headers: { get: () => 'sess-1' },
            async text() {
              return JSON.stringify({
                jsonrpc: '2.0', id: 1,
                result: { serverInfo: { name: 'dbhub', version: '1.0.0' } },
              })
            },
          }
        }
        if (body.method === 'tools/list') {
          return {
            ok: true, status: 200,
            headers: { get: () => null },
            async text() {
              return 'event: message data: ' + JSON.stringify({
                jsonrpc: '2.0', id: 2,
                result: {
                  tools: [
                    { name: 'execute_sql', description: '執行 SQL' },
                    { name: 'search_objects', description: '瀏覽資料庫結構' },
                  ],
                },
              })
            },
          }
        }
        return { ok: true, status: 200, async text() { return JSON.stringify({ jsonrpc: '2.0', id: 3, result: {} }) } }
      }
      throw new Error('unexpected fetch ' + target)
    }

    const res = { headersSent: false, setHeader() {}, end(body) { this.body = body } }
    try {
      const route = routes.find((r) => r.path.endsWith('/dashboard'))
      await route.handler({}, res)
    } finally {
      globalThis.fetch = originalFetch
    }
    const payload = JSON.parse(res.body)
    check('dashboard 回 ok:true + 端點與工具清單', () => {
      assert.equal(payload.ok, true, JSON.stringify(payload).slice(0, 200))
      assert.equal(payload.backend.endpoint, 'http://aife-dbhub.saas.feg.cn/mcp')
      assert.equal(payload.backend.host, 'aife-dbhub.saas.feg.cn')
      assert.equal(payload.backend.instanceName, 'aife-dbhub')
      assert.equal(payload.backend.toolCount, 2)
      assert.deepEqual(payload.backend.tools.map((tool) => tool.name), ['execute_sql', 'search_objects'])
    })
    check('dashboard 不含任何認證值', () => {
      assert.equal(res.body.indexOf('TEST-TOKEN-VALUE'), -1, '回應裡出現了 token')
      assert.equal(res.body.indexOf('Bearer'), -1, '回應裡出現了 Authorization')
    })
  })

  // -------------------------------------------------------------------------
  await section('5b. mcp —— 資料物件統計', async () => {
    const originalFetch = globalThis.fetch
    const calls = []
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(init.body)
      calls.push(body.method)
      if (body.method === 'initialize') {
        return {
          ok: true, status: 200, headers: { get: () => 'sess-1' },
          async text() { return JSON.stringify({ jsonrpc: '2.0', id: 1, result: { serverInfo: { name: 'dbhub' } } }) },
        }
      }
      if (body.method === 'tools/call') {
        const args = body.params.arguments || {}
        // 模擬「某一類查不到」（這個庫沒有 procedure）—— 其他類型要照常有數字。
        if (args.object_type === 'procedure') {
          return {
            ok: false, status: 400, headers: { get: () => null },
            async text() { return 'no such object type' },
          }
        }
        const results = args.detail_level === 'full'
          ? [{ name: '學員表', schema: 'public', column_count: 11, row_count: 50, comment: '學員基本資料' }]
          : [{ name: 'x' }]
        return {
          ok: true, status: 200, headers: { get: () => null },
          async text() {
            return 'event: message data: ' + JSON.stringify({
              jsonrpc: '2.0', id: 2,
              result: { content: [{ type: 'text', text: JSON.stringify({ success: true, data: { count: results.length, results } }) }] },
            })
          },
        }
      }
      return { ok: true, status: 200, headers: { get: () => null }, async text() { return JSON.stringify({ jsonrpc: '2.0', id: 3, result: {} }) } }
    }
    let stats
    try {
      const client = new mcp.McpClient({ url: 'http://example.test/mcp', headers: {} })
      stats = await mcp.collectObjectStats(client)
    } finally {
      globalThis.fetch = originalFetch
    }
    check('每一種物件類型都查一次', () => {
      assert.deepEqual(mcp.OBJECT_TYPES, ['schema', 'table', 'view', 'column', 'procedure', 'function', 'index'])
      const toolCalls = calls.filter((method) => method === 'tools/call')
      assert.equal(toolCalls.length, mcp.OBJECT_TYPES.length + 1, '應該是各類一次 + 表的明細一次')
    })
    check('統計欄位齊全', () => {
      assert.equal(typeof stats.total, 'number')
      assert.equal(typeof stats.tables, 'number')
      assert.equal(typeof stats.columns, 'number')
      assert.equal(stats.byType.length, mcp.OBJECT_TYPES.length)
      assert.equal(stats.tables_detail.length, 1)
      assert.equal(stats.tables_detail[0].name, '學員表')
      assert.equal(stats.tables_detail[0].columnCount, 11)
      assert.equal(stats.tables_detail[0].rowCount, 50)
      assert.equal(stats.columnsTotal, 11)
      assert.equal(stats.rowsTotal, 50)
    })
    check('某一類查不到不影響其他類', () => {
      const failed = stats.byType.find((entry) => entry.error)
      assert.ok(failed, '應該有一個類型是失敗的')
      assert.equal(failed.type, 'procedure')
      assert.equal(failed.count, 0)
      // 其他類型照常有數字
      const tables = stats.byType.find((entry) => entry.type === 'table')
      assert.equal(tables.error, null)
      assert.equal(tables.count, 1)
      assert.equal(typeof stats.tables, 'number')
    })
  })

  // -------------------------------------------------------------------------
  await section('5c. mcp —— 資產指標（只讀 SQL）', async () => {
    const originalFetch = globalThis.fetch
    const executed = []
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(init.body)
      if (body.method === 'initialize') {
        return {
          ok: true, status: 200, headers: { get: () => 'sess-1' },
          async text() { return JSON.stringify({ jsonrpc: '2.0', id: 1, result: { serverInfo: { name: 'dbhub' } } }) },
        }
      }
      if (body.method === 'tools/call') {
        const sql = (body.params.arguments || {}).sql || ''
        executed.push(sql)
        const rows = sql.indexOf('pg_database_size') >= 0
          ? [{ bytes: '8124095' }]
          : sql.indexOf('empty_tables') >= 0
            ? [{ empty_tables: '1', total_tables: '3' }]
            : [{
              schema_name: 'public', name: '學員表', kind: 'r',
              total_bytes: '57344', table_bytes: '16384', index_bytes: '16384',
              est_rows: '50', cols: '11', comment: '學員基本資料',
              last_analyze: '2026-12-01 06:37:41.266968+00',
            }]
        return {
          ok: true, status: 200, headers: { get: () => null },
          async text() {
            return JSON.stringify({
              jsonrpc: '2.0', id: 2,
              result: { content: [{ type: 'text', text: JSON.stringify({ success: true, data: { statements: [{ sql, rows, count: rows.length }] } }) }] },
            })
          },
        }
      }
      return { ok: true, status: 200, headers: { get: () => null }, async text() { return JSON.stringify({ jsonrpc: '2.0', id: 3, result: {} }) } }
    }
    let assets
    try {
      const client = new mcp.McpClient({ url: 'http://example.test/mcp', headers: {} })
      assets = await mcp.collectAssetMetrics(client)
    } finally {
      globalThis.fetch = originalFetch
    }
    check('指標都拿得到（數字是字串，要自己轉）', () => {
      assert.equal(assets.dbBytes, 8124095)
      assert.equal(assets.emptyTables, 1)
      assert.equal(assets.totalTables, 3)
      assert.equal(assets.tables.length, 1)
      assert.equal(assets.tables[0].estRows, 50)
      assert.equal(assets.tables[0].totalBytes, 57344)
      assert.equal(assets.tables[0].columnCount, 11)
      assert.equal(assets.schemas.length, 1)
      assert.equal(assets.schemas[0].name, 'public')
      assert.equal(assets.schemas[0].tables, 1)
      assert.ok(assets.lastAnalyze)
    })
    check('只跑 SELECT，不會改到資料', () => {
      assert.ok(executed.length >= 3, '應該跑了不少於 3 句')
      for (const sql of executed) {
        const head = sql.trim().toUpperCase()
        assert.ok(head.indexOf('SELECT') === 0, '不是 SELECT：' + sql.slice(0, 60))
        for (const word of ['INSERT', 'UPDATE', 'DELETE', 'DROP', 'ALTER', 'TRUNCATE', 'CREATE']) {
          assert.equal(head.indexOf(word + ' '), -1, 'SQL 裡有 ' + word + '：' + sql.slice(0, 80))
        }
      }
    })
  })

  // -------------------------------------------------------------------------
  await section('6. client —— 靜態 bundle 形狀', async () => {
    const source = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8')
    check('呼叫了 window.__ModuleLoader__.load', () => {
      assert.ok(source.indexOf('window.__ModuleLoader__.load({') >= 0)
      assert.ok(source.indexOf("id: 'dsh-dbhub'") >= 0)
    })
    check('不能有 module.exports（瀏覽器裡的 module 是唯讀的）', () => {
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
      assert.equal(code.indexOf('module.exports'), -1)
    })
    check('樣式只用出貨的 token', () => {
      const names = source.match(/var\((--[a-z0-9-]+)/gi) || []
      const offenders = names.map((n) => n.slice(4)).filter((n) => !n.startsWith('--dsw-'))
      assert.deepEqual(offenders, [], '自創 token：' + offenders.join(', '))
      const hardcoded = source.match(/#[0-9a-fA-F]{6}\b|\brgba?\(/g) || []
      assert.deepEqual(hardcoded, [], '硬編碼顏色：' + hardcoded.join(', '))
    })
    check('按鈕用圖標（文字放 title／aria-label）', () => {
      assert.ok(source.indexOf('function IconCopy(') >= 0)
      assert.ok(source.indexOf('function IconRefresh(') >= 0)
      assert.ok(source.indexOf("'aria-label': t('copySettings')") >= 0)
    })
    check('面板只顯示統計，不顯示技術細節（端點／主機／工具數）', () => {
      // 連線細節仍在 API 與匯出裡，但不該出現在面板上。
      assert.equal(source.indexOf("t('endpoint')"), -1, '面板不該顯示 MCP 端點')
      assert.equal(source.indexOf("t('host')"), -1, '面板不該顯示主機')
      assert.equal(source.indexOf("t('serverInfo')"), -1, '面板不該顯示伺服器資訊')
      assert.equal(source.indexOf("t('toolCount')"), -1, '面板不該顯示工具數量')
      assert.equal(source.indexOf('function Kv('), -1, '連線資訊元件已經不需要了')
      // 統計的東西要在
      assert.ok(source.indexOf("t('tables')") >= 0)
      assert.ok(source.indexOf("t('bySchema')") >= 0)
      assert.ok(source.indexOf("t('byType')") >= 0)
      assert.ok(source.indexOf("t('tableList')") >= 0)
      assert.ok(source.indexOf("t('ranking')") >= 0)
      assert.ok(source.indexOf("t('dbSize')") >= 0)
      assert.ok(source.indexOf("t('emptyTables')") >= 0)
      assert.ok(source.indexOf("t('commentCoverage')") >= 0)
      assert.ok(source.indexOf("t('lastAnalyze')") >= 0)
    })
    check('沒有單位混加的「資料物件總數」這種統計', () => {
      // schema + table + column + index 加在一起沒有意義（單位不同），要拿掉。
      assert.equal(source.indexOf("t('objects')"), -1, '不該有混合單位的總數')
      // 卡片定義裡不該有這些（圖例裡仍需按類型標示）：
      assert.equal(source.indexOf("{ label: t('columnsTotal')"), -1, '欄位總計和欄位數重複')
      assert.equal(source.indexOf("{ label: t('functions')"), -1, '函式幾乎永遠是 0')
      assert.equal(source.indexOf("{ label: t('procedures')"), -1, '預存程序幾乎永遠是 0')
      // 新增的四項要真的在卡片裡
      assert.ok(source.indexOf("{ label: t('dbSize')") >= 0)
      assert.ok(source.indexOf("{ label: t('emptyTables')") >= 0)
      assert.ok(source.indexOf("{ label: t('commentCoverage')") >= 0)
      assert.ok(source.indexOf("{ label: t('lastAnalyze')") >= 0)
    })
    check('指標卡每行五個（不是 auto-fit）', () => {
      assert.match(source, /\.dshk-metrics\s*\{[^}]*grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\)/,
        '指標卡必須是五欄')
      assert.match(source, /className: 'dshk-metrics'/, '指標容器要用 dshk-metrics class')
      assert.equal(source.indexOf('repeat(auto-fit'), -1, '不該用 auto-fit 的統計格線')
    })
    check('非數值的統計值不會變成 NaN（體積／百分比／日期都是字串）', () => {
      // useCountUp 只能對真數字滾動；字串（例如「7.8 MB」）轉數字會變 NaN。
      const countUp = /function useCountUp\([\s\S]*?return numeric \? value : target/.exec(source)
      assert.ok(countUp, '找不到 useCountUp')
      assert.match(countUp[0], /typeof target === 'number'/, 'useCountUp 要先判斷是不是數字')
      assert.match(countUp[0], /Number\.isFinite/, '還要擋掉 NaN / Infinity')
      // StatCard 的顯示：數字才格式化，字串原樣顯示
      assert.match(source, /typeof animated === 'number' \? num\(animated\) : String\(animated\)/,
        'StatCard 必須區分數字與字串')
      // num() 自己也不能把字串轉成 NaN 顯示出去
      assert.equal(source.indexOf('function num(value) {'), source.indexOf('function num(value) {'))
      const numBody = /function num\(value\) \{([\s\S]*?)\n {4}\}/.exec(source)
      assert.ok(numBody, '找不到 num')
      assert.match(numBody[0], /Number\.isFinite\(number\)/, 'num 要擋掉非數字')
      // 卡片的值確實有字串型（bytes/percent/dayOf）
      assert.match(source, /bytes\(assets\.dbBytes\)/)
      assert.match(source, /percent\(assets\.commentCoverage\)/)
      assert.match(source, /dayOf\(assets\.lastAnalyze\)/)
    })
    check('中文名稱：繁體「數據資產」／簡體「数据资产」', () => {
      assert.ok(source.indexOf("title: '數據資產'") >= 0, '繁體名稱不對')
      assert.ok(source.indexOf("title: '数据资产'") >= 0, '簡體名稱不對')
      const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
      assert.equal(manifest.meta.title, '數據資產', 'Plugins 頁顯示名不對')
    })
  })

  // -------------------------------------------------------------------------
  await section('7. 安全 —— 憑證與 email 不出現在程式碼與文件裡', async () => {
    const credentialsFile = process.env.DSH_CREDENTIALS_PATH
      || path.join(process.env.DSH_HOME || 'D:/Refine/Books/ntop/AI/dsh', '.credentials.yaml')
    check('這個套件裡沒有任何真實憑證', () => {
      if (!fs.existsSync(credentialsFile)) {
        console.log('        （找不到 ' + credentialsFile + '，略過比對）')
        return
      }
      const text = fs.readFileSync(credentialsFile, 'utf8')
      const secrets = []
      for (const key of ['AIFE_API_KEY', 'DEEPSEEK_API_KEY', 'FEG_API_KEY', 'KESTRA_MCP_AUTH', 'DBHUB_MCP_AUTH']) {
        const match = new RegExp('^\\s+' + key + '\\s*:\\s*(.+)$', 'm').exec(text)
        if (!match) continue
        const value = match[1].trim().replace(/^["']|["']$/g, '')
        if (value.length > 6) secrets.push({ key, value })
      }
      assert.ok(secrets.length > 0, '沒有從憑證檔讀到可比對的值')
      const skip = new Set(['node_modules', '.git', 'dist', 'build', 'coverage'])
      const offenders = []
      const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (skip.has(entry.name)) continue
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) { walk(full); continue }
          if (!/\.(js|mjs|cjs|ts|tsx|jsx|json|md|yml|yaml|txt|html|css|env|sh|ps1)$/i.test(entry.name)) continue
          let content
          try { content = fs.readFileSync(full, 'utf8') } catch (_) { continue }
          for (const secret of secrets) {
            if (content.includes(secret.value)) offenders.push(path.relative(ROOT, full) + ' ← ' + secret.key)
          }
        }
      }
      walk(ROOT)
      assert.deepEqual(offenders, [], '憑證出現在：\n    ' + offenders.join('\n    '))
    })
    check('沒有任何 email 個資', () => {
      const skip = new Set(['node_modules', '.git', 'dist', 'build', 'coverage'])
      const offenders = []
      const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (skip.has(entry.name)) continue
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) { walk(full); continue }
          if (!/\.(js|mjs|cjs|ts|tsx|jsx|json|md|yml|yaml|txt|html|css|env|sh|ps1)$/i.test(entry.name)) continue
          let content
          try { content = fs.readFileSync(full, 'utf8') } catch (_) { continue }
          const pattern = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
          let match
          while ((match = pattern.exec(content)) !== null) {
            offenders.push(path.relative(ROOT, full) + ' ← ' + match[0].replace(/^(.).*@/, '$1***@'))
          }
        }
      }
      walk(ROOT)
      assert.deepEqual(offenders, [], '檔案裡有 email 個資：\n    ' + offenders.join('\n    '))
    })
  })

  console.log('\nAll ' + passed + ' checks passed.')
}

main().catch((error) => {
  console.error('\nTEST FAILED\n' + ((error && error.stack) || error))
  process.exit(1)
})
