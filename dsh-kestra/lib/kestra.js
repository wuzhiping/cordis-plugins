'use strict'

/**
 * dsh-kestra — Kestra MCP 客户端與 dashboard 彙總（宿主半邊）
 *
 * 設定從哪來：`lib/storage.js` 用遮蔽金鑰去
 * `abc.feg.com.tw/BDD/API/AI/dsh/storage/kestra` 換回 Kestra 的位址與認證。
 * **帳密只在宿主記憶體裡**，面板只拿得到這裡彙總好的統計數字。
 *
 * 資料從哪來：用設定裡的 Kestra MCP 端點（streamable-http）呼叫 Kestra 自己的
 * MCP 工具 —— `read_instance_info`、`list_flows`、`list_namespaces`、
 * `list_executions` —— 再在本機彙總成 dashboard JSON。形狀照著參考頁
 * `https://kestra.feg.cn/api/v2/health?format=json` 的 `backend` 物件，方便對照。
 *
 * 彙總策略（呼叫次數要可控，否則每次刷新都在打 API）：
 *   - 視窗內（24 小時）把執行一頁頁抓下來，**在本機算**所有統計 —— 成功/失敗/
 *     耗時/每小時/命名空間/flow 都是同一批資料算出來的，不必為每個數字再打一次 API。
 *   - 累計數字另外打三次（total / SUCCESS / FAILED）。
 *   - flow 總數與命名空間清單各一次。
 */

/** MCP 工具的預設逾時。 */
const DEFAULT_TIMEOUT_MS = 20000

/** 一次刷新最多抓幾頁執行（每頁 50 筆）。 */
const MAX_EXECUTION_PAGES = 6

/** dashboard 的時間視窗（小時）。 */
const WINDOW_HOURS = 24

/**
 * 解析 MCP 回應。
 *
 * 回應可能是三種形狀：
 *   1. 純 JSON（initialize 會這樣）
 *   2. SSE：`event: message\ndata: {...}`
 *   3. SSE 但 event 與 data 在同一行：`event: message data: {...}`
 * 所以不能只做「逐行找 data:」—— 那會漏掉第 3 種。
 *
 * @param raw - 回應文字。
 * @returns {object|null} 解析後的 JSON-RPC 物件。
 */
function parseRpcBody(raw) {
  if (typeof raw !== 'string' || raw === '') return null
  const trimmed = raw.trim()
  if (trimmed.startsWith('{')) {
    try { return JSON.parse(trimmed) } catch (_) { /* 落到 SSE 分支 */ }
  }
  const match = /data:\s*(\{[\s\S]*\})/.exec(raw)
  if (match) {
    try { return JSON.parse(match[1]) } catch (_) { return null }
  }
  return null
}

/**
 * 從 tools/call 的結果取出內容。
 *
 * Kestra 的工具回傳 `content[0].text`，而那個 text 本身是 **JSON 字串** ——
 * 所以要再 parse 一次（與 MCP 的通用慣例一致）。
 *
 * @param result - JSON-RPC 的 result 物件。
 * @returns {any} 解析後的內容；解析不出來就回原始文字。
 */
function extractToolPayload(result) {
  if (!result || typeof result !== 'object') return null
  if (result.isError === true) {
    const text = result.content && result.content[0] && result.content[0].text
    throw new Error(typeof text === 'string' ? text : 'Kestra 工具回報錯誤')
  }
  const text = result.content && result.content[0] && result.content[0].text
  if (typeof text !== 'string') return null
  try { return JSON.parse(text) } catch (_) { return text }
}

/**
 * Kestra MCP 客戶端（streamable-http）。
 *
 * 一次 session：`initialize` → `notifications/initialized` → 之後每個呼叫帶
 * `mcp-session-id`。session 失效（上游回 4xx）時重做一次握手。
 */
class KestraClient {
  constructor(options) {
    const opts = options || {}
    this.url = opts.url
    this.headers = opts.headers || {}
    this.tenant = opts.tenant || ''
    this.timeoutMs = Number(opts.timeoutMs || DEFAULT_TIMEOUT_MS)
    this.fetchImpl = opts.fetchImpl || globalThis.fetch
    this._sessionId = ''
  }

  /** 目前的 session id（沒有就空字串）。 */
  get sessionId() {
    return this._sessionId
  }

  /** 送出一次 POST，回傳 {status, raw}。 */
  async _post(body) {
    if (typeof this.fetchImpl !== 'function') throw new Error('沒有可用的 fetch')
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null
    const timer = ctrl ? setTimeout(() => { try { ctrl.abort() } catch (_) {} }, this.timeoutMs) : null
    try {
      const headers = Object.assign({ 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, this.headers)
      if (this._sessionId) headers['mcp-session-id'] = this._sessionId
      const res = await this.fetchImpl(this.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: ctrl ? ctrl.signal : undefined,
      })
      const raw = await res.text()
      return { status: res.status, raw }
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  /** 握手：initialize + notifications/initialized。
   *
   * session id 在**回應標頭**裡，所以這一步必須用能取回標頭的請求；用兩次
   * initialize 會在服務端留下兩個 session（第一個閒置到過期），所以只打一次。
   */
  async _handshake() {
    const init = await this._postWithHeaders({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'dsh-kestra', version: '1.0.0' },
      },
    })
    if (init.status !== 200) {
      throw new Error(`Kestra MCP initialize 失敗（HTTP ${init.status}）`)
    }
    const parsed = parseRpcBody(init.raw)
    if (!parsed || !parsed.result) {
      throw new Error('Kestra MCP initialize 回應不是 JSON-RPC')
    }
    this._sessionId = init.sessionId || ''
    // notifications/initialized 會回 202 空內容 —— 那是正常的。
    await this._post({ jsonrpc: '2.0', method: 'notifications/initialized' })
    return parsed.result
  }

  /** 送出一次 POST 並取回標頭（initialize 需要 session id）。 */
  async _postWithHeaders(body) {
    if (typeof this.fetchImpl !== 'function') throw new Error('沒有可用的 fetch')
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null
    const timer = ctrl ? setTimeout(() => { try { ctrl.abort() } catch (_) {} }, this.timeoutMs) : null
    try {
      const headers = Object.assign({ 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, this.headers)
      const res = await this.fetchImpl(this.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: ctrl ? ctrl.signal : undefined,
      })
      const raw = await res.text()
      return { status: res.status, raw, sessionId: res.headers && res.headers.get ? res.headers.get('mcp-session-id') : null }
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  /** 確保有 session（必要時握手）。 */
  async ensureSession() {
    if (this._sessionId) return
    await this._handshake()
  }

  /**
   * 呼叫一個 MCP 工具。
   *
   * @param name - 工具名。
   * @param args - 工具參數。
   * @returns {any} 工具回傳的內容（已解析）。
   */
  async callTool(name, args) {
    await this.ensureSession()
    const body = { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args || {} } }
    if (this.tenant) body.params.tenant = this.tenant
    let res = await this._post(body)
    if (res.status === 400 || res.status === 404 || res.status === 409) {
      // session 過期 → 重做握手再試一次。
      this._sessionId = ''
      await this.ensureSession()
      res = await this._post(body)
    }
    if (res.status !== 200) {
      throw new Error(`Kestra MCP 呼叫 ${name} 失敗（HTTP ${res.status}）`)
    }
    const parsed = parseRpcBody(res.raw)
    if (!parsed) throw new Error(`Kestra MCP 呼叫 ${name} 回應不是 JSON-RPC`)
    if (parsed.error) {
      throw new Error(`Kestra MCP 呼叫 ${name} 回報錯誤：${parsed.error.message || JSON.stringify(parsed.error)}`)
    }
    return extractToolPayload(parsed.result)
  }

  /** 列出這個 server 暴露的工具。 */
  async listTools() {
    await this.ensureSession()
    const res = await this._post({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} })
    const parsed = parseRpcBody(res.raw)
    const tools = parsed && parsed.result && parsed.result.tools
    return Array.isArray(tools) ? tools : []
  }
}

/** 空白的計數器。 */
function emptyCounters() {
  return { total: 0, success: 0, failed: 0, running: 0, pending: 0, paused: 0, other: 0, finished: 0, success_ratio: null }
}

/** 把計數器補上完成數與成功率。 */
function finishCounters(counters) {
  const total = counters.total || 0
  const finished = counters.success + counters.failed + counters.other
  counters.finished = finished
  counters.success_ratio = finished > 0 ? counters.success / finished : null
  return counters
}

/** 一筆執行的狀態歸類。 */
function classifyState(state) {
  const value = String(state || '').toUpperCase()
  if (value === 'SUCCESS') return 'success'
  if (value === 'FAILED' || value === 'KILLED' || value === 'CANCELLED') return 'failed'
  if (value === 'RUNNING' || value === 'PAUSING' || value === 'KILLING') return 'running'
  if (value === 'CREATED' || value === 'QUEUED' || value === 'SUBMITTED') return 'pending'
  if (value === 'PAUSED') return 'paused'
  return 'other'
}

/** ISO 時間字串 → 小時桶標籤（本地時區）。 */
function hourBucket(iso, timeZone) {
  const parts = hourBucketParts(iso, timeZone)
  return parts ? parts.label : ''
}

/**
 * ISO 時間字串 → 小時桶的各個部分。
 *
 * 光給一個 '04-12 08:00' 字串不夠用：X 軸要的是「小時」，跨日時還要單獨標出日期，
 * tooltip 才要完整標籤。所以後端把三樣都給齊，前端不用再自己切字串
 * （之前前端切前 5 個字元，結果 24 根柱子的標籤全都變成同一個日期）。
 *
 * @param iso - ISO 時間字串。
 * @param timeZone - IANA 時區。
 * @returns {{label: string, date: string, hour: string, iso: string}|null}
 */
function hourBucketParts(iso, timeZone) {
  if (typeof iso !== 'string' || iso === '') return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timeZone || undefined,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', hour12: false,
    }).formatToParts(date)
    const get = (type) => (parts.find((p) => p.type === type) || {}).value
    const day = get('day') + '-' + get('month')
    const hour = get('hour') === '24' ? '00' : get('hour')
    return {
      label: day + ' ' + hour + ':00',
      date: day,
      hour: hour + ':00',
      iso: iso,
    }
  } catch (_) {
    const fallback = date.toISOString()
    const day = fallback.slice(8, 10) + '-' + fallback.slice(5, 7)
    const hour = fallback.slice(11, 13)
    return { label: day + ' ' + hour + ':00', date: day, hour: hour + ':00', iso: iso }
  }
}

/** 耗時字串（ISO-8601 duration）→ 秒。 */
function durationSeconds(value) {
  if (typeof value !== 'string' || value === '') return null
  const match = /^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(value)
  if (!match) return null
  const hours = match[1] ? Number(match[1]) : 0
  const minutes = match[2] ? Number(match[2]) : 0
  const seconds = match[3] ? Number(match[3]) : 0
  if (!match[1] && !match[2] && !match[3]) return null
  return hours * 3600 + minutes * 60 + seconds
}

/** 分位數（線性插值）。 */
function percentile(sorted, p) {
  if (!Array.isArray(sorted) || sorted.length === 0) return null
  if (sorted.length === 1) return sorted[0]
  const rank = (sorted.length - 1) * p
  const low = Math.floor(rank)
  const high = Math.ceil(rank)
  if (low === high) return sorted[low]
  return sorted[low] + (sorted[high] - sorted[low]) * (rank - low)
}

/** 一併跑幾個 Promise，失敗的回 null（單一數字不值得讓整張卡片死掉）。 */
async function settleAll(tasks) {
  const results = await Promise.all(tasks.map((task) => task.then((value) => ({ value }), (error) => ({ error }))))
  return results.map((entry) => (entry.error ? null : entry.value))
}

/**
 * 用 MCP 工具抓一頁執行，回傳陣列。
 *
 * @param client - KestraClient。
 * @param args - list_executions 的參數。
 * @returns {Promise<Array>} 執行陣列（形狀是工具回傳的 executions）。
 */
async function fetchExecutions(client, args) {
  const payload = await client.callTool('list_executions', args)
  if (!payload || typeof payload !== 'object') return []
  const list = Array.isArray(payload.executions) ? payload.executions
    : Array.isArray(payload) ? payload
      : Array.isArray(payload.results) ? payload.results : []
  return list
}

/**
 * 篩選條件的形狀：Kestra 的 MCP 工具每個篩選欄位都是
 * `{operator, value}`（不是直接給值）。時間欄位的 value 可以是 ISO-8601 的
 * 日期時間或相對時長（`PT24H`）。
 *
 * @param operator - 運算子。
 * @param value - 值。
 * @returns {object} 篩選物件。
 */
function filter(operator, value) {
  return { operator, value }
}

/**
 * 視窗起點的篩選（最近 N 小時）。
 *
 * 值必須是**絕對的 ISO-8601 時間**（`ZonedDateTime`）—— 工具說明雖然寫著也接受
 * `PT24H` 這種時長，實測上游會回 `Cannot convert value 'PT24H' to ZonedDateTime`。
 *
 * @param hours - 往前幾小時。
 * @param now - 基準時間。
 * @returns {object} 篩選物件。
 */
function windowFilter(hours, now) {
  const base = now ? new Date(now) : new Date()
  const from = new Date(base.getTime() - hours * 3600 * 1000).toISOString()
  return filter('GREATER_THAN_OR_EQUAL_TO', from)
}

/**
 * 彙總成 dashboard。
 *
 * @param client - KestraClient。
 * @param options - `{ timeZone, windowHours, now }`。
 * @returns {Promise<object>} dashboard 的 `backend` 物件（形狀照參考頁）。
 */
async function collectDashboard(client, options) {
  const opts = options || {}
  const timeZone = opts.timeZone || 'Asia/Shanghai'
  const hours = Number(opts.windowHours || WINDOW_HOURS)
  const startedAt = Date.now()
  const now = opts.now ? new Date(opts.now) : new Date()
  const since = windowFilter(hours, now)

  // 1) 視窗內的執行：逐頁抓下來，之後所有統計都在本機算。
  const windowTotal = await client.callTool('list_executions', { START_DATE: since })
  const windowTotalCount = windowTotal && typeof windowTotal.total === 'number' ? windowTotal.total : 0
  const pages = Math.min(MAX_EXECUTION_PAGES, Math.max(1, Math.ceil(windowTotalCount / 50)))
  const pageLists = await settleAll(
    Array.from({ length: pages }, (unused, index) => fetchExecutions(client, { START_DATE: since, page: index + 1 })),
  )
  const executions = []
  const seen = new Set()
  for (const list of pageLists) {
    for (const execution of list || []) {
      const id = execution && execution.id
      if (!id || seen.has(id)) continue
      seen.add(id)
      executions.push(execution)
    }
  }

  // 2) 累計數字。
  const allTime = await settleAll([
    client.callTool('list_executions', {}),
    client.callTool('list_executions', { STATE: filter('EQUALS', 'SUCCESS') }),
    client.callTool('list_executions', { STATE: filter('EQUALS', 'FAILED') }),
  ])

  // 3) flow / 命名空間 / 實例資訊。
  const [flowPayload, namespacePayload, instancePayload] = await settleAll([
    client.callTool('list_flows', {}),
    client.callTool('list_namespaces', {}),
    client.callTool('read_instance_info', {}),
  ])

  // ---- 視窗內的統計（全部由抓到的執行算出來）----
  const windowCounters = emptyCounters()
  const hourlyMap = new Map()
  const byNamespace = {}
  const byFlow = {}
  const durations = []
  let activeFlows = 0
  const flowSeen = new Set()

  for (const execution of executions) {
    const kind = classifyState(execution.state)
    windowCounters.total += 1
    windowCounters[kind] += 1

    const bucket = hourBucket(execution.startDate, timeZone)
    if (bucket) {
      if (!hourlyMap.has(bucket)) hourlyMap.set(bucket, emptyCounters())
      const cell = hourlyMap.get(bucket)
      cell.total += 1
      cell[kind] += 1
    }

    const namespace = execution.namespace || '—'
    if (!byNamespace[namespace]) byNamespace[namespace] = emptyCounters()
    byNamespace[namespace].total += 1
    byNamespace[namespace][kind] += 1

    const flowId = execution.flowId || execution.flow_id || '—'
    const key = namespace + '.' + flowId
    if (!byFlow[key]) byFlow[key] = { namespace, flow_id: flowId, total: 0, success: 0, failed: 0, other: 0, success_ratio: null, last_run: null }
    byFlow[key].total += 1
    byFlow[key][kind] += 1
    if (execution.startDate && (!byFlow[key].last_run || execution.startDate > byFlow[key].last_run)) {
      byFlow[key].last_run = execution.startDate
    }
    if (kind === 'success' || kind === 'failed' || kind === 'other') byFlow[key].finished += 1
    else byFlow[key].finished += 0

    const seconds = durationSeconds(execution.duration)
    if (seconds !== null) durations.push(seconds)
    if (execution.startDate && !flowSeen.has(key)) {
      flowSeen.add(key)
      activeFlows += 1
    }
  }
  finishCounters(windowCounters)
  for (const namespace of Object.keys(byNamespace)) finishCounters(byNamespace[namespace])
  for (const key of Object.keys(byFlow)) {
    const flow = byFlow[key]
    flow.finished = flow.success + flow.failed + flow.other
    flow.success_ratio = flow.finished > 0 ? flow.success / flow.finished : null
  }

  // 累計計數器
  const allTimeCounters = emptyCounters()
  allTimeCounters.total = allTime[0] && typeof allTime[0].total === 'number' ? allTime[0].total : 0
  allTimeCounters.success = allTime[1] && typeof allTime[1].total === 'number' ? allTime[1].total : 0
  allTimeCounters.failed = allTime[2] && typeof allTime[2].total === 'number' ? allTime[2].total : 0
  allTimeCounters.other = Math.max(0, allTimeCounters.total - allTimeCounters.success - allTimeCounters.failed)
  finishCounters(allTimeCounters)

  // 每小時趨勢：補滿視窗內的每一小時（沒有資料的就是 0）。
  const hourly = []
  const labels = []
  const bucketParts = []
  for (let offset = hours - 1; offset >= 0; offset -= 1) {
    const iso = new Date(now.getTime() - offset * 3600 * 1000).toISOString()
    const parts = hourBucketParts(iso, timeZone)
    labels.push(parts ? parts.label : '')
    bucketParts.push(parts)
  }
  const seenLabels = new Set()
  for (let index = 0; index < labels.length; index += 1) {
    const label = labels[index]
    if (seenLabels.has(label)) continue
    seenLabels.add(label)
    const cell = hourlyMap.get(label)
    if (cell) finishCounters(cell)
    const parts = bucketParts[index]
    hourly.push({
      bucket: label,
      // X 軸用「小時」，跨日時另外標日期；tooltip 用完整標籤。
      date: parts ? parts.date : null,
      hour: parts ? parts.hour : null,
      iso: parts ? parts.iso : null,
      total: cell ? cell.total : 0,
      success: cell ? cell.success : 0,
      failed: cell ? cell.failed : 0,
      running: cell ? cell.running : 0,
      pending: cell ? cell.pending : 0,
      paused: cell ? cell.paused : 0,
      other: cell ? cell.other : 0,
      success_ratio: cell ? cell.success_ratio : null,
    })
  }

  // flow 總數與命名空間分佈
  const flowList = flowPayload && Array.isArray(flowPayload.flows) ? flowPayload.flows : []
  const flowsByNamespace = {}
  for (const flow of flowList) {
    const namespace = flow.namespace || '—'
    flowsByNamespace[namespace] = (flowsByNamespace[namespace] || 0) + 1
  }
  const flowTotal = flowPayload && typeof flowPayload.total === 'number'
    ? flowPayload.total
    : flowList.length

  const namespaceList = namespacePayload && Array.isArray(namespacePayload.namespaces)
    ? namespacePayload.namespaces.map((entry) => (typeof entry === 'string' ? entry : entry.id))
    : []

  // Top flows：依視窗內的執行次數排序。
  const topFlows = Object.values(byFlow)
    .sort((a, b) => b.total - a.total)
    .slice(0, 8)

  // 耗時統計
  const sortedDurations = durations.slice().sort((a, b) => a - b)
  const sum = sortedDurations.reduce((acc, value) => acc + value, 0)
  const summary = {
    active_flows: activeFlows,
    rate_per_minute: windowCounters.total / (hours * 60),
    avg_duration_s: sortedDurations.length ? sum / sortedDurations.length : null,
    p50_duration_s: percentile(sortedDurations, 0.5),
    p95_duration_s: percentile(sortedDurations, 0.95),
    max_duration_s: sortedDurations.length ? sortedDurations[sortedDurations.length - 1] : null,
    duration_samples: sortedDurations.length,
  }

  const instance = instancePayload && typeof instancePayload === 'object'
    ? {
      version: instancePayload.version || null,
      edition: instancePayload.edition || null,
      commit: instancePayload.commitId || null,
      commit_date: instancePayload.commitDate || null,
    }
    : { version: null, edition: null, commit: null, commit_date: null }

  return {
    status: 'ok',
    code: 200,
    latency_ms: Date.now() - startedAt,
    instance,
    window: {
      hours,
      from: new Date(now.getTime() - hours * 3600 * 1000).toISOString(),
      to: now.toISOString(),
      executions_fetched: executions.length,
      executions_total: windowTotalCount,
    },
    executions: {
      window: windowCounters,
      all_time: allTimeCounters,
      all_time_total: allTimeCounters.total,
    },
    by_namespace: byNamespace,
    top_flows: topFlows,
    hourly,
    flows: {
      total: flowTotal,
      listed: flowList.length,
      by_namespace: flowsByNamespace,
    },
    namespaces: namespaceList,
    summary,
    // PDP 決策統計**不在** Kestra 的 MCP 工具裡（那是 FEG 閘道側的資料），
    // 所以這裡根本不給這個欄位 —— 拿不到的欄位就不要，別放 null 讓面板去顯示「不可用」。
  }
}

/**
 * 由「租戶 MCP 端點」推出「platform server 端點」。
 *
 * 為什麼需要：storage 記錄給的 `MCP_URL` 是**租戶** MCP server
 * （`/api/v1/{namespace}/mcp/{serverId}`），它只暴露「挂了 MCP Tool trigger 的
 * flow」—— 實測只有 1 個（`oauth2_ip_ping`）。dashboard 要的統計工具
 * （`list_executions` / `list_flows` / `list_namespaces` / `read_instance_info`）
 * 在 **platform server**（`<base>/api/v1/mcp`）上，同一台主機、同一份認證。
 *
 * 已經是 platform server 時原樣回傳。
 *
 * @param mcpUrl - 設定裡的 MCP 端點。
 * @returns {string} 推測出來的 platform 端點。
 */
function derivePlatformUrl(mcpUrl) {
  if (typeof mcpUrl !== 'string' || mcpUrl === '') return ''
  const match = /^(https?:\/\/[^/]+)\/api\/(v\d+)\/(?:[^/]+\/)?mcp(?:\/[^/]+)?\/?$/.exec(mcpUrl)
  if (!match) return mcpUrl
  return `${match[1]}/api/${match[2]}/mcp`
}

/**
 * 挑一個真的帶統計工具的 client。
 *
 * 依序試：platform server → 設定裡的端點。第一個 `tools/list` 裡有
 * `list_executions` 的就用它；都沒有就回第一個（讓呼叫去回真實錯誤）。
 *
 * @param clients - 候選的 KestraClient。
 * @returns {Promise<{client, tools, endpoint}>}
 */
async function resolveStatsClient(clients) {
  let first = null
  for (const client of clients) {
    if (!client) continue
    if (!first) first = client
    let tools = []
    try {
      tools = await client.listTools()
    } catch (_) {
      continue
    }
    if (tools.some((tool) => tool.name === 'list_executions')) {
      return { client, tools, endpoint: client.url }
    }
  }
  return { client: first, tools: [], endpoint: first ? first.url : '' }
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  KestraClient,
  MAX_EXECUTION_PAGES,
  WINDOW_HOURS,
  classifyState,
  collectDashboard,
  derivePlatformUrl,
  durationSeconds,
  emptyCounters,
  extractToolPayload,
  fetchExecutions,
  finishCounters,
  hourBucket,
  hourBucketParts,
  parseRpcBody,
  percentile,
  resolveStatsClient,
}
