'use strict'

/**
 * dsh-dbhub — 憑證與連線設定從哪來（遮蔽金鑰 → BDD storage 查詢）
 *
 * 與 dsh-minio-s3 / kaneo-web / ov-memory / ntfy-teams 同一條路：本機
 * `refs.AIFE_API_KEY` 依 MASK.md 遮蔽後 POST 到
 * `abc.feg.com.tw/BDD/API/AI/dsh/storage/<name>`，換回該服務的連線資料。
 * 這裡拿的是 Kestra：
 *
 *   POST https://abc.feg.com.tw/BDD/API/AI/dsh/storage/dbhub
 *   body { "apiKey": "<masked>" }
 *   → 200 { …DBHub 的 base url、認證… }
 *
 * 實測（2026-12-04）：71 字元的 mask 形式是這一族端點會回真資料的那個形狀
 * （`/storage/s3`、`/storage/ov`、`/storage/kaneo`、`/storage/ntfy` 都量過；
 * 67 字元變體回 502）。`/storage/dbhub` 目前由上游回 502（上游說「apiKey無效」，
 * 見 README「已知問題」）—— 所以本模組**永不拋**，把失敗分成
 * `credential` / `config` / `request` / `response` 四個 stage 交給面板顯示。
 *
 * 安全邊界（MASK.md）：masked 形式本身就是一把金鑰，只能送去
 * `abc.feg.com.tw`，其餘任何主機一律拒絕。**DBHub 的帳密只在宿主記憶體裡**，
 * 不寫檔、不進瀏覽器（面板只拿得到彙總後的統計數字）。
 */

/** 唯一可以收到 masked apiKey 的主機。 */
const STORAGE_HOST = 'abc.feg.com.tw'

/** 本外掛的 storage 端點。 */
const DEFAULT_STORAGE_URL = `https://${STORAGE_HOST}/BDD/API/AI/dsh/storage/dbhub`

/** 依序嘗試的憑證 ref。
 *
 * `DBHUB_API_KEY` 放最前面：dbhub 這筆 storage 記錄很可能綁的是一把專用的
 * 金鑰（實測 2026-12-04：`refs.AIFE_API_KEY` 的遮蔽形式對 `/storage/dbhub` 被上游
 * 判為「apiKey無效」，而同一把對 `/storage/s3`、`/storage/ov`、`/storage/kaneo`、
 * `/storage/ntfy` 都正常）。所以這裡**不只試第一把**——每一把存在的 ref 都會被
 * 拿去問一次端點，用第一把被認的。
 */
const CREDENTIAL_REFS = ['DBHUB_API_KEY', 'AIFE_API_KEY', 'FEG_API_KEY', 'DEEPSEEK_API_KEY']

/**
 * 遮蔽形狀。
 *
 * - `mask71`：`sk-` + base64(key + '@' + ISO)，71 字元。這族端點實測會回真資料的
 *   形狀（`/storage/s3`、`/storage/ov`、`/storage/kaneo`、`/storage/ntfy` 都量過）。
 * - `mask67`：MASK.md〈API contract: apiKey for abc.feg.com.tw〉寫的形狀——內層是
 *   **去掉 `sk-` 前綴**的 key，67 字元。對 `/storage/s3` 回 502，所以這一族實際上
 *   用 71；但 dbhub 這筆記錄由較新的服務端寫入，仍可能按 MASK.md 的契約驗 67，
 *   因此放在第二順位試。
 */
const MASK_FORMS = ['mask71', 'mask67']

/** storage 查詢的逾時。 */
const DEFAULT_TIMEOUT_MS = 8000

/**
 * storage 回應的欄位名（每個欄位一組候選，取第一個有值的）。
 *
 * 這些記錄是人工維護的，命名沒有穩定契約 —— s3 記錄在 2026-10-16 兩次查詢之間
 * 就從 `S3_UID/S3_PWD/S3_BUCK` 變成 `UID/PWD/BUCKET`。所以硬綁一組名字會在某天
 * 變成「請求合法、回應沒有資料」的靜默失效；改成認得多種寫法。
 */
const FIELD_CANDIDATES = {
  url: [
    'DBHUB_URL', 'DBHUB_BASE_URL', 'DBHUB_API_URL', 'DBHUB_HOST',
    'URL', 'BASE_URL', 'ENDPOINT', 'HOST', 'API_URL',
  ],
  mcpUrl: ['MCP_URL', 'DBHUB_MCP_URL', 'MCP_ENDPOINT', 'MCP_SERVER_URL', 'MCP_SERVER'],
  username: ['DBHUB_USER', 'DBHUB_USERNAME', 'USERNAME', 'USER', 'UID', 'LOGIN', 'ACCOUNT'],
  password: ['DBHUB_PASSWORD', 'DBHUB_PWD', 'PASSWORD', 'PWD', 'PASS', 'SECRET'],
  token: ['DBHUB_TOKEN', 'API_TOKEN', 'ACCESS_TOKEN', 'TOKEN', 'API_KEY', 'DBHUB_API_KEY'],
  // `header` 是 dbhub 這筆記錄實際用的欄位名（小寫），值是一整行
  // `Authorization: Basic …`；所以除了純值，也要認整行。
  authHeader: ['AUTHORIZATION', 'AUTH_HEADER', 'HEADER_AUTHORIZATION', 'HEADER', 'HEADERS', 'HTTP_HEADER'],
  tenant: ['TENANT', 'DBHUB_TENANT'],
  namespace: ['NAMESPACE', 'DBHUB_NAMESPACE', 'FLOW_NAMESPACE', 'DEFAULT_NAMESPACE'],
}

/**
 * 把「整行 header」或「純值」收成 {name, value}。
 *
 * 記錄裡可能是 `"header": "Authorization: Basic xxx"`（整行），也可能只是
 * `"AUTHORIZATION": "Basic xxx"`（純值）。
 *
 * @param raw - 記錄裡的原始字串。
 * @returns {{name: string, value: string}|null}
 */
function parseHeaderLine(raw) {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (value === '') return null
  const match = /^([A-Za-z0-9-]+)\s*:\s*(.+)$/.exec(value)
  if (match) return { name: match[1], value: stripOuterQuotes(match[2].trim()) }
  return { name: 'Authorization', value: stripOuterQuotes(value) }
}

/**
 * 去掉字串最外層的一對引號（`"Bearer x"` → `Bearer x`）。
 *
 * dbhub 那筆 storage 記錄的 header 值，整個 token 外面還帶著一對引號；帶著引號
 * 送出去對方會回 401（實測過：去掉引號 200 + 工具清單，帶著引號 401）。
 *
 * @param value - 原始值。
 * @returns {string} 去掉外層引號的值。
 */
function stripOuterQuotes(value) {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (trimmed.length >= 2) {
    const first = trimmed[0]
    const last = trimmed[trimmed.length - 1]
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1).trim()
    }
  }
  return trimmed
}

/**
 * 憑證檔位置：`DSH_CREDENTIALS_PATH`（測試與搬檔）→ `$DSH_HOME/.credentials.yaml`
 * → `$HOME/.dsh/.credentials.yaml`。
 */
function credentialsFilePath(env) {
  const source = env || process.env
  const override = source.DSH_CREDENTIALS_PATH
  if (typeof override === 'string' && override.trim() !== '') return override.trim()
  const home = source.DSH_HOME || require('node:path').join(require('node:os').homedir(), '.dsh')
  return require('node:path').join(home, '.credentials.yaml')
}

/**
 * 讀 `refs.<name>`。手寫解析而不用 YAML 套件：DSH 寫這個檔，形狀固定
 * （`refs:` 底下兩格縮排的 `name: value`），這個外掛沒有執行期依賴。
 */
function readCredentialRef(text, name) {
  if (typeof text !== 'string' || typeof name !== 'string' || name === '') return null
  let inRefs = false
  let refsIndent = -1
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*#/.test(line) || line.trim() === '') continue
    const indent = line.length - line.trimStart().length
    const trimmed = line.trim()

    if (/^refs:\s*$/.test(trimmed)) {
      inRefs = true
      refsIndent = indent
      continue
    }
    if (!inRefs) continue
    if (indent <= refsIndent) {
      inRefs = false
      continue
    }

    const match = trimmed.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/)
    if (!match || match[1] !== name) continue
    let value = match[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    return value === '' ? null : value
  }
  return null
}

/**
 * 遮蔽金鑰：`sk-` + base64(key + "@" + ISO)，71 字元。
 *
 * 這是 storage 端點家族實測會回真資料的那個形狀（`/storage/s3`、`/storage/ov`、
 * `/storage/kaneo`、`/storage/ntfy` 都量過）。MASK.md 記載的 67 字元變體在這一族
 * 回 502，所以維持 71。
 */
function maskKey(key, now) {
  if (typeof key !== 'string' || key.length === 0) {
    throw new TypeError('maskKey: key 必須是非空字串')
  }
  const at = now instanceof Date ? now : new Date(now === undefined ? Date.now() : now)
  return `sk-${Buffer.from(key + '@' + at.toISOString(), 'utf8').toString('base64')}`
}

/**
 * MASK.md 的 67 字元變體：內層是**去掉 `sk-` 前綴**的 key。
 *
 * 對 `/storage/s3` 這種較舊的記錄會回 502；dbhub 這筆較新的記錄仍可能依
 * MASK.md 的契約驗它，所以當 71 形不通時當第二順位試。
 */
function maskKey67(key, now) {
  if (typeof key !== 'string' || key.length === 0) {
    throw new TypeError('maskKey67: key 必須是非空字串')
  }
  const at = now instanceof Date ? now : new Date(now === undefined ? Date.now() : now)
  const inner = key.startsWith('sk-') ? key.slice(3) : key
  return `sk-${Buffer.from(inner + '@' + at.toISOString(), 'utf8').toString('base64')}`
}

/** 依形狀產生遮蔽值。 */
function maskByForm(key, form, now) {
  return form === 'mask67' ? maskKey67(key, now) : maskKey(key, now)
}

/** 讀第一個存在的 ref 並遮蔽。 */
function readMaskedCredential(options) {
  const opts = options || {}
  const env = opts.env || process.env
  const refs = opts.refs || CREDENTIAL_REFS
  const readFile = opts.readFile || require('node:fs').readFileSync
  const file = credentialsFilePath(env)

  let text
  try {
    text = readFile(file, 'utf8')
  } catch (error) {
    return { ok: false, stage: 'credential', error: `讀不到憑證檔（${file}）：${(error && error.message) || error}` }
  }

  for (const ref of refs) {
    const key = readCredentialRef(text, ref)
    if (!key) continue
    try {
      return { ok: true, masked: maskKey(key, opts.now), ref, source: file }
    } catch (error) {
      return { ok: false, stage: 'credential', error: `無法遮蔽 refs.${ref}：${(error && error.message) || error}` }
    }
  }

  return { ok: false, stage: 'credential', error: `${file} 裡沒有可用的金鑰（試過 ${refs.join('、')}）` }
}

/** 拒絕任何不是 `abc.feg.com.tw` 的 storage URL。 */
function requireStorageUrl(url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`storage URL 不是 URL：${url}`)
  }
  if (parsed.protocol !== 'https:') throw new Error(`storage URL 必須是 https：${url}`)
  if (parsed.hostname !== STORAGE_HOST) {
    throw new Error(`拒絕把 masked 金鑰送到 ${parsed.hostname}：只有 ${STORAGE_HOST} 可以收`)
  }
  return url
}

/** 欄位候選名（大小寫不敏感）。 */
function pickField(data, candidates) {
  const lowered = new Map()
  for (const [key, value] of Object.entries(data)) lowered.set(key.toLowerCase(), value)
  for (const name of candidates) {
    const value = lowered.get(name.toLowerCase())
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return ''
}

/**
 * 把 storage 回應收成一組可用的連線設定。
 *
 * 認得的形狀（皆為「至少一個 url + 一組認證」）：
 *   - `{DBHUB_URL, DBHUB_USER, DBHUB_PWD}` → Basic
 *   - `{URL, TOKEN}` / `{API_KEY}` → Bearer
 *   - `{URL, AUTHORIZATION: "Basic …"}` → 原樣帶著
 *
 * 認不出來時回一份可讀的失敗 —— 這一族的端點最常見的失敗模式是 `200` + 空 body
 * （「請求合法、但沒有這個憑證的資料」），那看起來跟成功一模一樣，所以錯誤訊息
 * 要列出實際收到的欄位。
 */
function extractDbhubConfig(payload) {
  const data = payload && typeof payload === 'object' ? payload : {}
  const keys = Object.keys(data)

  const url = pickField(data, FIELD_CANDIDATES.url)
  const mcpUrlRaw = pickField(data, FIELD_CANDIDATES.mcpUrl)
  const username = pickField(data, FIELD_CANDIDATES.username)
  const password = pickField(data, FIELD_CANDIDATES.password)
  const token = pickField(data, FIELD_CANDIDATES.token)
  const authHeader = pickField(data, FIELD_CANDIDATES.authHeader)
  const tenant = pickField(data, FIELD_CANDIDATES.tenant)
  const namespace = pickField(data, FIELD_CANDIDATES.namespace)

  if (!url && !mcpUrlRaw) {
    // 空物件 = 那筆 storage 記錄**目前沒有內容**（被清空／還沒填）——
    // 跟「欄位名不在我們的清單裡」是兩回事，要講清楚。
    if (keys.length === 0) {
      return {
        ok: false,
        stage: 'response',
        empty: true,
        error: 'storage 回應是空的（{}）—— 那筆 dbhub 記錄目前沒有內容，請先把 MCP 位址與認證填回去',
      }
    }
    return {
      ok: false,
      stage: 'response',
      empty: true,
      error: `storage 回應缺少 DBHub 的位址（找過 ${FIELD_CANDIDATES.url.join('/')} 與 ${FIELD_CANDIDATES.mcpUrl.join('/')}；收到：${keys.join('、')}）`,
    }
  }

  // 兩種位址：base url 與 MCP 端點。給了 MCP 端點就用它；只給 base url 時，
  // platform server 的慣例是 `<base>/api/v1/mcp`。
  let mcpUrl = mcpUrlRaw
  if (!mcpUrl) {
    const base = url.replace(/\/+$/, '')
    mcpUrl = /\/mcp(\/|$)/.test(base) ? base : `${base}/mcp`
  }

  let headers = {}
  if (authHeader) {
    // 可能是整行 `Authorization: Basic xxx`，也可能只是值。
    const parsed = parseHeaderLine(authHeader)
    if (parsed) headers[parsed.name] = parsed.value
  } else if (token) {
    headers.Authorization = `Bearer ${token}`
  } else if (username && password) {
    headers.Authorization = `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`
  } else if (username) {
    headers.Authorization = `Basic ${Buffer.from(`${username}:`, 'utf8').toString('base64')}`
  }

  // dbhub 這筆記錄的 header 值，整行 token 外面還帶著一對引號（例如
  // `Authorization: "<scheme> <token>"`）。**帶引號送出去會 401**（實測：去掉引號
  // 200 + 工具清單，帶著引號 401 Unauthorized），所以這裡把外層引號剝掉。
  for (const name of Object.keys(headers)) {
    headers[name] = stripOuterQuotes(headers[name])
  }

  if (Object.keys(headers).length === 0) {
    return {
      ok: false,
      stage: 'response',
      error: `storage 回應沒有認證資訊（找過 ${FIELD_CANDIDATES.authHeader.join('/')}／${FIELD_CANDIDATES.token.join('/')}／${FIELD_CANDIDATES.username.join('/')}+${FIELD_CANDIDATES.password.join('/')}）`,
    }
  }

  return {
    ok: true,
    url: url || mcpUrl,
    mcpUrl,
    headers,
    tenant: tenant || '',
    namespace: namespace || '',
    /** 原始欄位名（除錯用；值不外洩，所以留著無妨）。 */
    fields: keys,
  }
}

/**
 * 列出所有「可以拿去問端點」的候選：每一把存在的 ref × 每一種遮蔽形狀。
 *
 * 為什麼要逐一試：storage 記錄是人工維護的，每筆記錄綁的金鑰不一定相同。
 * 實測（2026-12-04）：`refs.AIFE_API_KEY` 的 71 字元遮蔽對 `/storage/s3` 回 200，
 * 對 `/storage/dbhub` 卻被上游判為「apiKey無效」。所以「找到第一把 ref 就用」
 * 是不夠的 —— 得讓端點自己決定哪一把被認。
 *
 * @param options - `{ env, refs, now, readFile }`。
 * @returns `{ ok: true, candidates: [{ref, form, masked, source}] }` 或
 *          `{ ok: false, stage: 'credential', error }`。
 */
function readCredentialCandidates(options) {
  const opts = options || {}
  const env = opts.env || process.env
  const refs = opts.refs || CREDENTIAL_REFS
  const readFile = opts.readFile || require('node:fs').readFileSync
  const file = credentialsFilePath(env)

  let text
  try {
    text = readFile(file, 'utf8')
  } catch (error) {
    return { ok: false, stage: 'credential', error: `讀不到憑證檔（${file}）：${(error && error.message) || error}` }
  }

  const candidates = []
  const seen = new Set()
  for (const ref of refs) {
    const key = readCredentialRef(text, ref)
    if (!key || seen.has(key)) continue
    seen.add(key)
    for (const form of MASK_FORMS) {
      try {
        candidates.push({ ref, form, masked: maskByForm(key, form, opts.now), source: file })
      } catch (error) {
        return { ok: false, stage: 'credential', error: `無法遮蔽 refs.${ref}：${(error && error.message) || error}` }
      }
    }
  }

  if (candidates.length === 0) {
    return { ok: false, stage: 'credential', error: `${file} 裡沒有可用的金鑰（試過 ${refs.join('、')}）` }
  }
  return { ok: true, candidates, source: file }
}

/**
 * 查一次 BDD storage，取得 DBHub 的連線設定。永不拋。
 *
 * 逐一試候選（ref × 遮蔽形狀），用第一把被端點認的；全部不通時回最後一個錯誤，
 * 並附上「試過什麼」。
 */
async function fetchDbhubConfig(options) {
  const opts = options || {}
  const env = opts.env || process.env
  const fetchImpl = opts.fetchImpl || globalThis.fetch
  const timeoutMs = Number(opts.timeoutMs || DEFAULT_TIMEOUT_MS)
  const requested = opts.storageUrl || env.DSH_DBHUB_STORAGE_URL || DEFAULT_STORAGE_URL

  let url
  try {
    url = requireStorageUrl(requested)
  } catch (error) {
    return { ok: false, stage: 'config', error: error.message }
  }

  const candidates = readCredentialCandidates({ env, now: opts.now, refs: opts.refs, readFile: opts.readFile })
  if (!candidates.ok) return candidates

  if (typeof fetchImpl !== 'function') {
    return { ok: false, stage: 'request', error: '沒有可用的 fetch' }
  }

  const tried = []
  let last = null

  for (const candidate of candidates.candidates) {
    let response
    let raw
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: candidate.masked }),
        signal: AbortSignal.timeout(timeoutMs),
      })
      raw = await response.text()
    } catch (error) {
      last = { ok: false, stage: 'request', status: 0, error: `storage 查詢失敗：${(error && error.message) || error}` }
      tried.push(`${candidate.ref}/${candidate.form}: 網路錯誤`)
      continue
    }

    let payload = null
    try {
      payload = raw ? JSON.parse(raw) : null
    } catch {
      payload = null
    }

    if (response.status === 500) {
      last = {
        ok: false,
        stage: 'request',
        status: 500,
        error: `storage 端點拒絕了這次請求（HTTP 500）${payload && payload.error ? '：' + payload.error : ''}`,
      }
      tried.push(`${candidate.ref}/${candidate.form}: HTTP 500`)
      continue
    }
    if (!response.ok) {
      // 502 是上游壞掉或上游拒了這把金鑰 —— 網關把上游的回應換成了自己的錯誤頁。
      const hint = response.status === 502
        ? '（上游說「apiKey無效」，多半是這筆 storage 記錄綁的不是這把金鑰）'
        : ''
      last = { ok: false, stage: 'request', status: response.status, error: `storage 端點回 HTTP ${response.status}${hint}` }
      tried.push(`${candidate.ref}/${candidate.form}: HTTP ${response.status}`)
      continue
    }
    if (!payload || typeof payload !== 'object') {
      last = { ok: false, stage: 'response', status: response.status, error: 'storage 端點沒有回 JSON' }
      tried.push(`${candidate.ref}/${candidate.form}: 回應不是 JSON`)
      continue
    }

    const config = extractDbhubConfig(payload)
    if (!config.ok) {
      last = { ...config, status: response.status }
      tried.push(`${candidate.ref}/${candidate.form}: 回應沒有可用的欄位`)
      continue
    }
    return {
      ...config,
      ref: candidate.ref,
      form: candidate.form,
      source: candidate.source,
      storageUrl: url,
      tried,
    }
  }

  return { ...last, tried, storageUrl: url }
}

/**
 * 連線提供者：把「查 BDD storage」與「拿到設定」收成一個帶快取的物件。
 *
 * 快取是必要的：面板每 5 分鐘刷新一次，���次都打 storage 端點既慢又吵。
 * 失敗**不進快取**，所以下一個刷新就會重試。
 */
class ConfigProvider {
  constructor(options) {
    const opts = options || {}
    this.storageUrl = opts.storageUrl || DEFAULT_STORAGE_URL
    this.refs = opts.refs
    this.timeoutMs = opts.timeoutMs
    this.ttlMs = Number(opts.ttlMs === undefined ? 5 * 60 * 1000 : opts.ttlMs)
    this.fetchImpl = opts.fetchImpl
    this.readFile = opts.readFile
    this.env = opts.env
    this._cached = null
    this._error = null
    this._inflight = null
  }

  /** 目前快取的設定（不觸發查詢）；未過期才有值。 */
  peek() {
    if (!this._cached) return null
    if (this._cached.expiresAt <= Date.now()) return null
    return this._cached
  }

  /** 取得設定（必要時查 storage 端點）。 */
  async get(options) {
    const opts = options || {}
    if (!opts.force) {
      const cached = this.peek()
      if (cached) return { ok: true, config: cached }
    } else {
      this._cached = null
    }
    if (this._inflight) return this._inflight

    this._inflight = (async () => {
      const result = await fetchDbhubConfig({
        storageUrl: this.storageUrl,
        refs: this.refs,
        timeoutMs: this.timeoutMs,
        fetchImpl: this.fetchImpl,
        readFile: this.readFile,
        env: this.env,
      })
      this._inflight = null
      if (!result.ok) {
        this._error = result
        this._cached = null
        return result
      }
      const now = Date.now()
      const config = {
        url: result.url,
        mcpUrl: result.mcpUrl,
        headers: result.headers,
        tenant: result.tenant,
        namespace: result.namespace,
        fields: result.fields,
        ref: result.ref,
        source: result.source,
        storageUrl: result.storageUrl,
        fetchedAt: now,
        expiresAt: now + this.ttlMs,
      }
      this._cached = config
      this._error = null
      return { ok: true, config }
    })()

    try {
      return await this._inflight
    } catch (error) {
      this._inflight = null
      return { ok: false, stage: 'request', error: `設定解析失敗：${(error && error.message) || error}` }
    }
  }

  /** 丟掉快取（例如上游記錄改了）。 */
  invalidate() {
    this._cached = null
  }

  /** 上一次失敗（給 /status 顯示，不觸發查詢）。 */
  lastError() {
    return this._error
  }
}

module.exports = {
  CREDENTIAL_REFS,
  DEFAULT_STORAGE_URL,
  DEFAULT_TIMEOUT_MS,
  MASK_FORMS,
  ConfigProvider,
  FIELD_CANDIDATES,
  STORAGE_HOST,
  credentialsFilePath,
  extractDbhubConfig,
  fetchDbhubConfig,
  maskByForm,
  maskKey,
  maskKey67,
  parseHeaderLine,
  stripOuterQuotes,
  pickField,
  readCredentialCandidates,
  readCredentialRef,
  readMaskedCredential,
  requireStorageUrl,
}
