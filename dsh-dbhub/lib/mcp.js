'use strict'

/**
 * dsh-dbhub — Kestrel 風格的 MCP 客戶端。
 *
 * 只做兩件事：
 *   1. 用 storage 給的認證跟位址建立 MCP 工作階段（streamable-http）；
 *   2. 列出伺服器提供的工具（`tools/list`）。
 *
 * 為什麼只有這些：DBHub 的資料項目要等看到實際的 MCP 端點與工具形狀再定
 * （見 README 的〈下一步〉）。所以這裡**刻意不做**統計彙總，先把「連得上、
 * 有哪些工具」講清楚。
 *
 * 回應格式有兩種，都要處理：
 *   - 純 JSON：`{"jsonrpc":"2.0","id":1,"result":{…}}`
 *   - SSE：`event: message` 與 `data: {…}` 在同一行（實測就是這樣）
 */

/** 預設逾時（毫秒）。 */
const DEFAULT_TIMEOUT_MS = 30000

/**
 * 解析 JSON-RPC 回應的 body。
 *
 * @param {string} raw - 回應文字。
 * @returns {object} 解析後的物件。
 */
function parseRpcBody(raw) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (text === '') throw new Error('MCP 回應是空的')
  if (text.startsWith('{') || text.startsWith('[')) return JSON.parse(text)
  // SSE：找 `data:` 後面那段 JSON。實測 event 與 data 會在同一行。
  const match = /data:\s*(\{[\s\S]*\})/.exec(text)
  if (match) return JSON.parse(match[1])
  throw new Error('MCP 回應不是 JSON，也不是可辨識的 SSE')
}

/**
 * 從工具呼叫結果取出真正的內容。
 *
 * MCP 的 `tools/call` 回 `content: [{type:'text', text:'…'}]`，而 text 通常又是
 * 一段 JSON 字串，所以要再 parse 一次。
 *
 * @param {object} result - `tools/call` 的 result。
 * @returns {*} 解析後的內容。
 */
function extractToolPayload(result) {
  if (!result || typeof result !== 'object') return result
  if (result.isError) {
    const text = (result.content || []).map((part) => part && part.text).filter(Boolean).join(' ')
    throw new Error(text || 'MCP 工具回報錯誤')
  }
  const content = result.content
  if (!Array.isArray(content) || content.length === 0) return result
  const first = content.find((part) => part && part.type === 'text')
  if (!first || typeof first.text !== 'string') return result
  try {
    return JSON.parse(first.text)
  } catch (_) {
    return first.text
  }
}

/**
 * MCP 客戶端（streamable-http）。
 */
class McpClient {
  /**
   * @param {object} options - `{url, headers, timeoutMs, tenant}`。
   */
  constructor(options) {
    const opts = options || {}
    this.url = opts.url || ''
    this.headers = Object.assign({}, opts.headers || {})
    this.timeoutMs = opts.timeoutMs || DEFAULT_TIMEOUT_MS
    this.tenant = opts.tenant || ''
    this.sessionId = ''
    this.tools = null
    this.serverInfo = null
  }

  /**
   * 送一個 JSON-RPC 請求。
   *
   * @param {string} method - 方法名。
   * @param {object} params - 參數。
   * @param {boolean} withSession - 是否帶上 session 標頭。
   * @returns {Promise<object>} 回應的 result。
   */
  async _post(method, params, withSession) {
    const headers = Object.assign({}, this.headers, {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    })
    if (withSession && this.sessionId) headers['mcp-session-id'] = this.sessionId
    const response = await fetch(this.url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params: params || {} }),
      signal: AbortSignal.timeout(this.timeoutMs),
    })
    const text = await response.text()
    if (!response.ok) {
      throw new Error('MCP 回 ' + response.status + '：' + text.replace(/\s+/g, ' ').slice(0, 200))
    }
    const body = parseRpcBody(text)
    if (body.error) {
      const message = body.error && body.error.message ? body.error.message : JSON.stringify(body.error)
      throw new Error('MCP 錯誤：' + message)
    }
    const session = response.headers && typeof response.headers.get === 'function'
      ? response.headers.get('mcp-session-id')
      : null
    if (session) this.sessionId = session
    return body.result
  }

  /**
   * 建立工作階段（initialize + notifications/initialized）。
   *
   * @returns {Promise<object>} initialize 的結果（含 serverInfo）。
   */
  async handshake() {
    const result = await this._post('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'dsh-dbhub', version: '0.1.0' },
    }, false)
    this.serverInfo = (result && result.serverInfo) || null
    // 通知（不期待回應，所以不解析）
    const headers = Object.assign({}, this.headers, {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    })
    if (this.sessionId) headers['mcp-session-id'] = this.sessionId
    try {
      await fetch(this.url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch (_) { /* 通知失敗不影響後續 */ }
    return result
  }

  /**
   * 確保工作階段已建立。
   *
   * @returns {Promise<void>}
   */
  async ensureSession() {
    if (this.sessionId) return
    await this.handshake()
  }

  /**
   * 列出工具。
   *
   * @returns {Promise<Array<object>>} 工具清單。
   */
  async listTools() {
    if (this.tools) return this.tools
    await this.ensureSession()
    const result = await this._post('tools/list', {}, true)
    this.tools = (result && Array.isArray(result.tools)) ? result.tools : []
    return this.tools
  }

  /**
   * 呼叫一個工具。
   *
   * @param {string} name - 工具名。
   * @param {object} args - 參數。
   * @returns {Promise<*>} 工具的內容。
   */
  async callTool(name, args) {
    await this.ensureSession()
    const result = await this._post('tools/call', { name, arguments: args || {} }, true)
    return extractToolPayload(result)
  }
}

/**
 * 連線摘要：端點、主機、實例名稱、伺服器資訊、工具清單。
 *
 * 這是「資料項目還沒定」之前的全部內容 —— 先把 MCP 端點與工具形狀看清楚。
 *
 * @param {McpClient} client - MCP 客戶端。
 * @returns {Promise<object>} 摘要。
 */
async function describeServer(client) {
  const tools = await client.listTools()
  let host = ''
  try {
    host = new URL(client.url).hostname
  } catch (_) {
    host = ''
  }
  return {
    endpoint: client.url,
    host: host,
    instanceName: host ? host.split('.')[0] : null,
    serverInfo: client.serverInfo,
    toolCount: tools.length,
    tools: tools.map((tool) => ({
      name: tool.name,
      title: tool.title || null,
      description: tool.description || null,
    })),
  }
}

/**
 * 可以查的資料物件類型。
 *
 * `search_objects` 的 `object_type` 列舉值（實測自 DBHub MCP Server 2.1.0）。
 */
const OBJECT_TYPES = ['schema', 'table', 'view', 'column', 'procedure', 'function', 'index']

/**
 * 統計資料物件（schema / table / view / column / …）。
 *
 * 呼叫策略（控制在 8 次以內）：
 *   - 每個類型各一次 `search_objects`（detail_level: names）拿數量；
 *   - 表另外一次 `detail_level: full`，拿列數、行數、註釋。
 *
 * **只回彙總與清單**，不把每個欄位的明細搬回瀏覽器（那是給人看的，統計用不到）。
 *
 * @param {McpClient} client - MCP 客戶端。
 * @param {object} options - `{types}`（預設全部類型）。
 * @returns {Promise<object>} 統計結果。
 */
async function collectObjectStats(client, options) {
  const opts = options || {}
  const types = Array.isArray(opts.types) && opts.types.length ? opts.types : OBJECT_TYPES

  const perType = await Promise.all(types.map(async (type) => {
    try {
      const payload = await client.callTool('search_objects', { object_type: type, detail_level: 'names' })
      const data = (payload && payload.data) || {}
      const results = Array.isArray(data.results) ? data.results : []
      return {
        type,
        count: typeof data.count === 'number' ? data.count : results.length,
        truncated: data.truncated === true,
        error: null,
        names: type === 'schema' ? results.map((row) => row && row.name).filter(Boolean) : null,
      }
    } catch (error) {
      // 某一個類型查不到不影響其他類型（例如這個庫沒有 procedure）。
      return {
        type,
        count: 0,
        truncated: false,
        error: (error && error.message) || String(error),
        names: null,
      }
    }
  }))

  // 表的詳細：列數、行數、註釋。
  const tables = []
  let tablesError = null
  try {
    const payload = await client.callTool('search_objects', { object_type: 'table', detail_level: 'full' })
    const data = (payload && payload.data) || {}
    for (const row of (Array.isArray(data.results) ? data.results : [])) {
      if (!row) continue
      const columns = Array.isArray(row.columns) ? row.columns : []
      tables.push({
        name: row.name || null,
        schema: row.schema || null,
        columnCount: typeof row.column_count === 'number' ? row.column_count : null,
        rowCount: typeof row.row_count === 'number' ? row.row_count : null,
        comment: row.comment || null,
        // 有說明的欄位數（算註釋覆蓋率用）。
        documentedColumns: columns.filter((column) => column && column.description).length,
      })
    }
  } catch (error) {
    tablesError = (error && error.message) || String(error)
  }

  const countOf = (type) => {
    const found = perType.find((entry) => entry.type === type)
    return found ? found.count : 0
  }

  const columnsTotal = tables.reduce((sum, table) => sum + (table.columnCount || 0), 0)
  const rowsTotal = tables.reduce((sum, table) => sum + (table.rowCount || 0), 0)

  const byRows = tables.filter((table) => table.rowCount !== null).sort((a, b) => b.rowCount - a.rowCount)
  const byColumns = tables.filter((table) => table.columnCount !== null).sort((a, b) => b.columnCount - a.columnCount)

  return {
    byType: perType.map((entry) => ({
      type: entry.type,
      count: entry.count,
      truncated: entry.truncated,
      error: entry.error,
    })),
    // 每個類型各自一個數，面板直接取用（取不到的就不給）。
    schemas: countOf('schema'),
    tables: countOf('table'),
    views: countOf('view'),
    columns: countOf('column'),
    procedures: countOf('procedure'),
    functions: countOf('function'),
    indexes: countOf('index'),
    total: perType.reduce((sum, entry) => sum + (entry.count || 0), 0),
    schemaNames: (perType.find((entry) => entry.type === 'schema') || {}).names || [],
    tables_detail: tables,
    tablesError: tablesError,
    columnsTotal: tables.length ? columnsTotal : null,
    rowsTotal: tables.length ? rowsTotal : null,
    largestTables: byRows.slice(0, 5),
    widestTables: byColumns.slice(0, 5),
  }
}

/**
 * 跑一句**只讀** SQL，回結果列。
 *
 * `execute_sql` 回 `{success, data:{statements:[{sql, rows:[…], count}]}}`，
 * 而且欄位值都是**字串**（數字也回字串），所以要自己轉數字。
 *
 * @param {McpClient} client - MCP 客戶端。
 * @param {string} sql - SQL。
 * @returns {Promise<Array<object>>} 結果列。
 */
async function queryRows(client, sql) {
  const payload = await client.callTool('execute_sql', { sql })
  const data = (payload && payload.data) || {}
  const statements = Array.isArray(data.statements) ? data.statements : []
  if (!statements.length) return []
  const rows = statements[0].rows
  return Array.isArray(rows) ? rows : []
}

/** 字串 → 數字（拿不到就 null，不猜）。 */
function toNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/**
 * 用只讀 SQL 補上「有現實意義」的資產指標。
 *
 * 這些是 `search_objects` 給不出來、但真的有人會問的：
 *   - 資料庫多大、多大（pg_database_size）
 *   - 哪張表最占空間（pg_total_relation_size，含索引）
 *   - 空表幾張（資料資產的品質）
 *   - 註釋覆蓋率（元資料完整度）
 *   - 最後統計時間（資料新鮮度）
 *
 * @param {McpClient} client - MCP 客戶端。
 * @returns {Promise<object>} 資產指標。
 */
async function collectAssetMetrics(client) {
  const tableSql = [
    "SELECT n.nspname AS schema_name, c.relname AS name, c.relkind AS kind,",
    "  pg_total_relation_size(c.oid) AS total_bytes,",
    "  pg_relation_size(c.oid) AS table_bytes,",
    "  pg_indexes_size(c.oid) AS index_bytes,",
    "  c.reltuples::bigint AS est_rows,",
    "  (SELECT count(*) FROM information_schema.columns cc",
    "    WHERE cc.table_schema = n.nspname AND cc.table_name = c.relname) AS cols,",
    "  obj_description(c.oid, 'pg_class') AS comment,",
    "  (SELECT max(COALESCE(s.last_analyze, s.last_autoanalyze))",
    "    FROM pg_stat_user_tables s WHERE s.relid = c.oid) AS last_analyze",
    "FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace",
    "WHERE c.relkind IN ('r','v','m')",
    "  AND n.nspname NOT IN ('pg_catalog','information_schema')",
    "ORDER BY pg_total_relation_size(c.oid) DESC",
  ].join('\n')

  const emptySql = [
    "SELECT count(*) FILTER (WHERE c.reltuples = 0) AS empty_tables,",
    "       count(*) AS total_tables",
    "FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace",
    "WHERE c.relkind = 'r'",
    "  AND n.nspname NOT IN ('pg_catalog','information_schema')",
  ].join('\n')

  const [sizeRows, tableRows, emptyRows] = await Promise.all([
    queryRows(client, 'SELECT pg_database_size(current_database()) AS bytes'),
    queryRows(client, tableSql),
    queryRows(client, emptySql),
  ])

  const dbBytes = toNumber(sizeRows[0] && sizeRows[0].bytes)

  const tables = tableRows.map((row) => ({
    name: row.name || null,
    schema: row.schema_name || null,
    kind: row.kind || null,
    totalBytes: toNumber(row.total_bytes),
    tableBytes: toNumber(row.table_bytes),
    indexBytes: toNumber(row.index_bytes),
    estRows: toNumber(row.est_rows),
    columnCount: toNumber(row.cols),
    comment: row.comment || null,
    lastAnalyze: row.last_analyze || null,
  }))

  // 按 schema 聚合（分布区块用）。
  const schemaMap = new Map()
  for (const table of tables) {
    const key = table.schema || '(無)'
    const entry = schemaMap.get(key) || { name: key, tables: 0, columns: 0, bytes: 0 }
    entry.tables += 1
    entry.columns += table.columnCount || 0
    entry.bytes += table.totalBytes || 0
    schemaMap.set(key, entry)
  }
  const schemas = Array.from(schemaMap.values()).sort((a, b) => b.tables - a.tables || b.bytes - a.bytes)

  const emptyTables = toNumber(emptyRows[0] && emptyRows[0].empty_tables)
  const totalTables = toNumber(emptyRows[0] && emptyRows[0].total_tables)

  const analyzed = tables.map((table) => table.lastAnalyze).filter(Boolean).sort()
  const lastAnalyze = analyzed.length ? analyzed[analyzed.length - 1] : null

  return {
    dbBytes: dbBytes === null ? null : dbBytes,
    tables: tables,
    schemas: schemas,
    emptyTables: emptyTables === null ? null : emptyTables,
    totalTables: totalTables === null ? tables.length : totalTables,
    lastAnalyze: lastAnalyze,
    largestBySize: tables.filter((table) => table.totalBytes !== null).slice(0, 5),
    largestByRows: tables.filter((table) => table.estRows !== null).sort((a, b) => b.estRows - a.estRows).slice(0, 5),
  }
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  McpClient,
  OBJECT_TYPES,
  collectAssetMetrics,
  collectObjectStats,
  describeServer,
  extractToolPayload,
  parseRpcBody,
  queryRows,
  toNumber,
}
