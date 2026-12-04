'use strict'

/**
 * dsh-kestra 的離線測試：不碰真網路。
 *
 *   node test/run-all.js
 *
 * 覆蓋三塊：
 *   1. storage —— 遮蔽公式、refs 解析、storage 回應的欄位容錯、host 白名單。
 *   2. host —— 外掛形狀、路由註冊、/status 在 storage 失敗時怎麼回。
 *   3. client —— 靜態 bundle 形狀（loader wrapper、兩個 slot、React 來自 require）。
 */

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const storage = require(path.join(ROOT, 'lib', 'storage.js'))
const plugin = require(path.join(ROOT, 'lib', 'index.js'))

/**
 * 以「瀏覽器」方式載入 client.js：沒有 `module`，只有 window.__ModuleLoader__。
 * 回傳 { factory, registrations }。
 */
function loadClientBrowserLike() {
  const vm = require('node:vm')
  const source = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8')
  const registrations = []
  const sandbox = {
    console,
    navigator: { language: 'zh-TW' },
    document: {
      documentElement: { setAttribute() {} },
      head: { appendChild() {} },
      createElement: () => ({ setAttribute() {}, textContent: '', appendChild() {} }),
    },
    window: { __ModuleLoader__: { load(spec) { registrations.push(spec) } } },
  }
  sandbox.globalThis = sandbox
  sandbox.window.document = sandbox.document
  vm.createContext(sandbox)
  vm.runInContext(source, sandbox, { filename: 'client.js' })
  if (!registrations.length) throw new Error('client.js 沒有向 __ModuleLoader__ 註冊')
  return { factory: registrations[0].factory, registrations }
}

/** 從 client.js 原始碼取出 LOCALE 物件（用 vm 求值，不靠正則硬解）。 */
function extractLocale() {
  const vm = require('node:vm')
  const source = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8')
  const start = source.indexOf('const LOCALE = {')
  if (start < 0) throw new Error('找不到 LOCALE')
  const end = source.indexOf('const subscribers', start)
  if (end < 0) throw new Error('找不到 LOCALE 結尾')
  const body = source.slice(start + 'const LOCALE = '.length, end).trim().replace(/;$/, '')
  return vm.runInNewContext('(' + body + ')')
}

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

/**
 * 假的 locale 服務：外掛的 client 半會 `ctx.locale.register(ns, dicts)` 註冊字典、
 * `ctx.locale.bind(ns)` 取翻譯函式、`ctx.locale.subscribe(fn)` 訂閱語言變化。
 * @param localeTable - 已註冊的字典（ns → {lang → {key → text}}）。
 * @param active - 目前生效的語系。
 */
function makeFakeLocale(localeTable, activeRef) {
  const dicts = new Map()
  return {
    dicts,
    getSnapshot() { return { active: activeRef.value } },
    register(ns, table) {
      const locales = new Map()
      for (const [lang, entries] of Object.entries(table)) locales.set(lang.toLowerCase(), entries)
      dicts.set(ns, locales)
      return function () { dicts.delete(ns) }
    },
    bind(ns) {
      return function (key, params) {
        const locales = dicts.get(ns)
        const active = activeRef.value
        const chain = active === 'zh-TW' ? ['zh-tw', 'zh', 'en'] : active === 'zh' ? ['zh', 'en'] : ['en']
        for (const lang of chain) {
          const entries = locales && locales.get(lang)
          if (entries && entries[key] !== undefined) {
            let text = entries[key]
            if (params) {
              for (const name of Object.keys(params)) text = text.split('{' + name + '}').join(params[name])
            }
            return text
          }
        }
        return key
      }
    },
    subscribe(fn) { subscribers.push(fn); return function () {} },
  }
}

/** 所有假 locale 服務收到過的訂閱者（外掛訂閱語言變化時會進來）。 */
const subscribers = []

/**
 * 假的 client scope：`locale` 是**可選**服務，必須用 ctx.inject() 延遲解析。
 * 這裡用 `late` 模擬「服務比外plug晚到」—— 那种情况下外掛也不能挂起。
 * @param locale - 假 locale 服務。
 * @param late - true 表示服務要等外掛套用之後才出現。
 */
function makeFakeCtx(locale, late) {
  const registrations = []
  const ctx = {
    slots: {
      inject(slot, fn) { fn() },
      register(options, component) { registrations.push({ options, component }); return function () {} },
    },
    effect(fn) { fn() },
  }
  if (late) {
    // locale 還沒上線：ctx.inject 的回呼先擱著，之後才叫。
    ctx.pendingLocales = []
    ctx.inject = function (names, callback) {
      ctx.pendingLocales.push(callback)
    }
    ctx.deliverLocale = function (scope) {
      ctx.pendingLocales.forEach((callback) => callback(scope))
    }
  } else {
    ctx.inject = function (names, callback) { callback({ locale }) }
  }
  ctx.registrations = registrations
  return ctx
}

async function section(title, fn) {
  console.log('\n=== ' + title + ' ===')
  await fn()
}

async function main() {
  // -------------------------------------------------------------------------
  await section('1. storage —— 遮蔽金鑰與 refs', async () => {
    const stamp = new Date('2026-01-01T00:00:00.000Z')
    check('maskKey 產生 71 字元的 sk- 形式', () => {
      const masked = storage.maskKey('sk-ExampleKeyReplaceMe001', stamp)
      assert.equal(masked.length, 71)
      assert.equal(masked, 'sk-' + Buffer.from('sk-ExampleKeyReplaceMe001@2026-01-01T00:00:00.000Z', 'utf8').toString('base64'))
    })
    check('maskKey 拒絕空字串', () => {
      assert.throws(() => storage.maskKey(''), /非空字串/)
    })
    check('readCredentialRef 讀得到 refs 底下那一格', () => {
      const text = 'version: 1\nrefs:\n  AIFE_API_KEY: sk-abc\n  OTHER: x\n'
      assert.equal(storage.readCredentialRef(text, 'AIFE_API_KEY'), 'sk-abc')
    })
    check('readCredentialRef 會去掉引號', () => {
      assert.equal(storage.readCredentialRef('refs:\n  K: "sk-q"\n', 'K'), 'sk-q')
    })
    check('readCredentialRef 不會跨到後面的區塊抓同名鍵', () => {
      const text = 'refs:\n  A: 1\nrecords:\n  A: 2\n'
      assert.equal(storage.readCredentialRef(text, 'A'), '1')
    })
    check('readMaskedCredential 找得到第一把存在的 ref', () => {
      const creds = path.join(os.tmpdir(), 'dshk-test-creds-' + process.pid + '.yaml')
      fs.writeFileSync(creds, 'refs:\n  AIFE_API_KEY: sk-abc\n', 'utf8')
      const result = storage.readMaskedCredential({ env: { DSH_CREDENTIALS_PATH: creds }, now: stamp })
      assert.equal(result.ok, true)
      assert.equal(result.ref, 'AIFE_API_KEY')
      // 長度取決於金鑰長度；這裡驗的是形狀：'sk-' + base64(key + '@' + ISO)。
      assert.ok(result.masked.startsWith('sk-'))
      const inner = Buffer.from(result.masked.slice(3), 'base64').toString('utf8')
      assert.equal(inner, 'sk-abc@2026-01-01T00:00:00.000Z')
      fs.rmSync(creds, { force: true })
    })
    check('readMaskedCredential 找不到時回 stage=credential', () => {
      const creds = path.join(os.tmpdir(), 'dshk-test-empty-' + process.pid + '.yaml')
      fs.writeFileSync(creds, 'refs:\n  OTHER: x\n', 'utf8')
      const result = storage.readMaskedCredential({ env: { DSH_CREDENTIALS_PATH: creds } })
      assert.equal(result.ok, false)
      assert.equal(result.stage, 'credential')
      fs.rmSync(creds, { force: true })
    })
  })

  // -------------------------------------------------------------------------
  await section('2. storage —— 只准把遮蔽金鑰送到 abc.feg.com.tw', async () => {
    check('拒絕非 https 的 storage URL', () => {
      assert.throws(() => storage.requireStorageUrl('http://abc.feg.com.tw/BDD/API/AI/dsh/storage/kestra'), /https/)
    })
    check('拒絕其他主機', () => {
      assert.throws(() => storage.requireStorageUrl('https://evil.example/BDD/API/AI/dsh/storage/kestra'), /拒絕/)
    })
    check('接受正確的 storage URL', () => {
      const url = 'https://abc.feg.com.tw/BDD/API/AI/dsh/storage/kestra'
      assert.equal(storage.requireStorageUrl(url), url)
    })
  })

  // -------------------------------------------------------------------------
  await section('3. storage —— 回應的欄位容錯', async () => {
    check('認得 {KESTRA_URL, KESTRA_USER, KESTRA_PWD} → Basic', () => {
      const result = storage.extractKestraConfig({ KESTRA_URL: 'https://kestra.example.cn', KESTRA_USER: 'u', KESTRA_PWD: 'p' })
      assert.equal(result.ok, true)
      assert.equal(result.headers.Authorization, 'Basic ' + Buffer.from('u:p').toString('base64'))
    })
    check('認得 {URL, TOKEN} → Bearer', () => {
      const result = storage.extractKestraConfig({ URL: 'https://kestra.example.cn', TOKEN: 'tk' })
      assert.equal(result.ok, true)
      assert.equal(result.headers.Authorization, 'Bearer tk')
    })
    check('認得 {URL, AUTHORIZATION} → 原樣帶著', () => {
      const result = storage.extractKestraConfig({ URL: 'https://kestra.example.cn', AUTHORIZATION: 'Basic zz' })
      assert.equal(result.ok, true)
      assert.equal(result.headers.Authorization, 'Basic zz')
    })
    check('只有 base url 時推導出 MCP 端點 <base>/mcp', () => {
      const result = storage.extractKestraConfig({ URL: 'https://kestra.example.cn/api/v1', TOKEN: 'tk' })
      assert.equal(result.mcpUrl, 'https://kestra.example.cn/api/v1/mcp')
    })
    check('已經是 MCP 端點時不再加 /mcp', () => {
      const result = storage.extractKestraConfig({ URL: 'https://kestra.example.cn/api/v1/main/mcp/u1', TOKEN: 'tk' })
      assert.equal(result.mcpUrl, 'https://kestra.example.cn/api/v1/main/mcp/u1')
    })
    check('有位址但沒認證 → 回可讀的失敗', () => {
      const result = storage.extractKestraConfig({ KESTRA_URL: 'https://kestra.example.cn' })
      assert.equal(result.ok, false)
      assert.equal(result.stage, 'response')
      assert.match(result.error, /認證/)
    })
    check('空回應 → 回可讀的失敗並列出收到的欄位', () => {
      const result = storage.extractKestraConfig({ SOMETHING: 'x' })
      assert.equal(result.ok, false)
      assert.match(result.error, /SOMETHING/)
    })
  })

  // -------------------------------------------------------------------------
  await section('4. storage —— 查詢流程', async () => {
    const creds = path.join(os.tmpdir(), 'dshk-test-fetch-' + process.pid + '.yaml')
    fs.writeFileSync(creds, 'refs:\n  AIFE_API_KEY: sk-abc\n', 'utf8')
    let sent = null
    const fakeFetch = async (url, init) => {
      sent = { url, init }
      return { ok: true, status: 200, async text() { return JSON.stringify({ URL: 'https://k.example.cn', TOKEN: 'tk' }) } }
    }
    const result = await storage.fetchKestraConfig({ env: { DSH_CREDENTIALS_PATH: creds }, fetchImpl: fakeFetch })
    check('送出的 body 是 {apiKey: <masked>}', () => {
      assert.equal(sent.url, 'https://abc.feg.com.tw/BDD/API/AI/dsh/storage/kestra')
      const body = JSON.parse(sent.init.body)
      assert.deepEqual(Object.keys(body), ['apiKey'])
      assert.ok(body.apiKey.startsWith('sk-'))
      const inner = Buffer.from(body.apiKey.slice(3), 'base64').toString('utf8')
      assert.match(inner, /^sk-abc@\d{4}-\d{2}-\d{2}T/)
    })
    check('回應會被收成連線設定', () => {
      assert.equal(result.ok, true)
      assert.equal(result.mcpUrl, 'https://k.example.cn/mcp')
      assert.equal(result.headers.Authorization, 'Bearer tk')
    })
    const failing = await storage.fetchKestraConfig({
      env: { DSH_CREDENTIALS_PATH: creds },
      fetchImpl: async () => ({ ok: false, status: 502, async text() { return '{"message":"An invalid response was received from the upstream server"}' } }),
    })
    check('上游 502 → stage=request 並說明可能的原因', () => {
      assert.equal(failing.ok, false)
      assert.equal(failing.stage, 'request')
      assert.equal(failing.status, 502)
      assert.match(failing.error, /apiKey/)
    })
    fs.rmSync(creds, { force: true })
  })

  // -------------------------------------------------------------------------
  await section('4b. storage —— 逐一試候選（ref × 遮蔽形狀）', async () => {
    const creds = path.join(os.tmpdir(), 'dshk-test-cands-' + process.pid + '.yaml')
    fs.writeFileSync(creds, 'refs:\n  KESTRA_API_KEY: sk-one\n  AIFE_API_KEY: sk-two\n', 'utf8')
    const candidates = storage.readCredentialCandidates({ env: { DSH_CREDENTIALS_PATH: creds } })
    check('兩把 ref 各產生兩種遮蔽形狀', () => {
      assert.equal(candidates.ok, true)
      assert.equal(candidates.candidates.length, 4)
      assert.deepEqual(candidates.candidates.map((c) => c.ref), ['KESTRA_API_KEY', 'KESTRA_API_KEY', 'AIFE_API_KEY', 'AIFE_API_KEY'])
      assert.deepEqual(candidates.candidates.map((c) => c.form), ['mask71', 'mask67', 'mask71', 'mask67'])
    })
    check('同一把值只算一次（refs 指向同一個 key 時不重複試）', () => {
      const same = storage.readCredentialCandidates({
        env: { DSH_CREDENTIALS_PATH: creds },
        refs: ['AIFE_API_KEY', 'DEEPSEEK_API_KEY'],
      })
      assert.equal(same.candidates.length, 2)
    })
    check('第一把不通時會退到下一把，並記錄試過什麼', async () => {
      const seen = []
      const result = await storage.fetchKestraConfig({
        env: { DSH_CREDENTIALS_PATH: creds },
        fetchImpl: async (url, init) => {
          const body = JSON.parse(init.body)
          seen.push(body.apiKey)
          // 只認第二把的 71 字元遮蔽。
          const inner = Buffer.from(body.apiKey.slice(3), 'base64').toString('utf8')
          if (inner.startsWith('sk-two@')) {
            return { ok: true, status: 200, async text() { return JSON.stringify({ URL: 'https://k.example.cn', TOKEN: 'tk' }) } }
          }
          return { ok: false, status: 502, async text() { return '{"message":"upstream"}' } }
        },
      })
      assert.equal(result.ok, true)
      assert.equal(result.ref, 'AIFE_API_KEY')
      assert.equal(result.form, 'mask71')
      assert.equal(seen.length, 3, '應該試了 KESTRA/mask71、KESTRA/mask67、AIFE/mask71')
      assert.deepEqual(result.tried, ['KESTRA_API_KEY/mask71: HTTP 502', 'KESTRA_API_KEY/mask67: HTTP 502'])
    })
    check('全部不通時回最後一個錯誤並附上試過的清單', async () => {
      const result = await storage.fetchKestraConfig({
        env: { DSH_CREDENTIALS_PATH: creds },
        fetchImpl: async () => ({ ok: false, status: 502, async text() { return '{}' } }),
      })
      assert.equal(result.ok, false)
      assert.equal(result.stage, 'request')
      assert.equal(result.tried.length, 4)
      assert.match(result.error, /apiKey/)
    })
    fs.rmSync(creds, { force: true })
  })

  // -------------------------------------------------------------------------
  await section('5. host —— 外掛形狀與路由', async () => {
    check('外掛形狀是 {name, inject, apply}', () => {
      assert.equal(plugin.name, 'dsh-kestra')
      assert.deepEqual(plugin.inject, ['webServer'])
      assert.equal(typeof plugin.apply, 'function')
    })
    const routes = []
    const ctx = {
      webServer: {
        register(spec) { routes.push(spec); return function () {} },
      },
      effect(fn, label) { const d = fn(); assert.equal(typeof d, 'function', label + ' 必須回傳 disposer') },
    }
    plugin.apply(ctx)
    check('註冊了 status / dashboard / export 三條 exact 路由', () => {
      const paths = routes.map((r) => r.path).sort()
      assert.deepEqual(paths, [
        '/plugins/dsh-kestra/dashboard',
        '/plugins/dsh-kestra/export',
        '/plugins/dsh-kestra/status',
      ])
      assert.ok(routes.every((r) => r.kind === 'exact'))
    })
    check('路由有 handler', () => {
      assert.ok(routes.every((r) => typeof r.handler === 'function'))
    })
  })

  // -------------------------------------------------------------------------
  await section('6. host —— storage 失敗時 /status 怎麼回', async () => {
    const creds = path.join(os.tmpdir(), 'dshk-test-status-' + process.pid + '.yaml')
    fs.writeFileSync(creds, 'refs:\n  AIFE_API_KEY: sk-abc\n', 'utf8')
    const saved = process.env.DSH_CREDENTIALS_PATH
    process.env.DSH_CREDENTIALS_PATH = creds
    // 用假的 webServer 攔下 handler，模擬 storage 失敗。
    const routes = []
    const ctx = {
      webServer: { register(spec) { routes.push(spec); return function () {} } },
      effect(fn) { fn() },
    }
    plugin.apply(ctx)
    const status = routes.find((r) => r.path.endsWith('/status'))
    const res = { headersSent: false, setHeader() {}, end(body) { this.body = body } }
    // 讓 storage 查詢失敗：把 fetch 換成回 502。
    const originalFetch = globalThis.fetch
    globalThis.fetch = async () => ({ ok: false, status: 502, async text() { return '{}' } })
    try {
      await status.handler({}, res)
    } finally {
      globalThis.fetch = originalFetch
      if (saved === undefined) delete process.env.DSH_CREDENTIALS_PATH
      else process.env.DSH_CREDENTIALS_PATH = saved
      fs.rmSync(creds, { force: true })
    }
    const payload = JSON.parse(res.body)
    check('失敗時回 ok:false + stage + error，且不洩漏任何秘密', () => {
      assert.equal(payload.ok, false)
      assert.equal(payload.stage, 'request')
      assert.ok(payload.error)
      assert.equal(res.statusCode, 200)
      const body = res.body
      assert.equal(body.indexOf('sk-'), -1, '回應裡出現了看起來像金鑰的字串')
    })
  })

  // -------------------------------------------------------------------------
  await section('7. client —— 靜態 bundle 形狀', async () => {
    const loadedBundle = loadClientBrowserLike()
    const loaded = { id: 'dsh-kestra', factory: loadedBundle.factory }
    check('client.js 呼叫了 window.__ModuleLoader__.load', () => {
      assert.ok(loadedBundle.registrations.length >= 1, 'loader 從未被呼叫')
      assert.equal(loadedBundle.registrations[0].id, 'dsh-kestra')
      assert.equal(typeof loaded.factory, 'function')
    })
    const registrations = []
    const fakeCtx = makeFakeCtx(makeFakeLocale(new Map(), { value: 'zh-TW' }), false)
    const fakeReact = {
      createElement(type, props) { return { type, props: props || {} } },
      useState(initial) { return [typeof initial === 'function' ? initial() : initial, function () {}] },
      useEffect() {},
      useCallback(fn) { return fn },
        useRef(initial) { return { current: initial } },
    }
    const plugin2 = loaded.factory(function (name) {
      if (name === 'react') return fakeReact
      throw new Error('unexpected require: ' + name)
    })
    plugin2.apply(fakeCtx)
    check('註冊了側欄項目與主欄面板', () => {
      const names = fakeCtx.registrations.map((r) => r.options.name).sort()
      assert.deepEqual(names, ['main', 'sidebar.panellist'])
      const sidebar = fakeCtx.registrations.find((r) => r.options.name === 'sidebar.panellist')
      assert.equal(sidebar.options.id, 'kestra')
      assert.equal(sidebar.options.label(), '智動編排')
      const main = fakeCtx.registrations.find((r) => r.options.name === 'main')
      assert.equal(main.options.key, 'kestra')
    })
    check('locale 是可選相依：不宣告在 inject 裡（宣告了會 park，側欄就不會出現）', () => {
      // plugin2 來自 vm 沙箱，陣列原型跟這邊不同，所以逐項比對。
      assert.equal(plugin2.inject.length, 1, 'inject 只該有 slots，實際：' + JSON.stringify(plugin2.inject))
      assert.equal(plugin2.inject[0], 'slots')
    })
    check('惡劣環境下側欄仍必須註冊（注入/字典/樣式全炸也不能影響掛載）', () => {
      const originalError = console.error
      console.error = function () {}   // 外掛會把失敗記進 console，測試裡不必看到
      try {
        const hostile = {
          // locale 延遲解析直接炸
          inject() { throw new Error('inject exploded') },
          slots: {
            inject(slot, fn) { fn() },
            register(options, component) { registrations.push({ options, component }); return function () {} },
          },
          // 樣式注入前 ctx.effect 就炸
          effect() { throw new Error('effect exploded') },
        }
        const before = registrations.length
        const hostilePlugin = loaded.factory(function (name) {
          if (name === 'react') return fakeReact
          throw new Error('unexpected require: ' + name)
        })
        hostilePlugin.apply(hostile)
        const added = registrations.slice(before).map((r) => r.options.name).sort()
        assert.deepEqual(added, ['main', 'sidebar.panellist'],
          '惡劣環境下沒有註冊側欄/面板：' + JSON.stringify(added))
      } finally {
        console.error = originalError
      }
    })
    check('字典註冊失敗也不影響掛載', () => {
      const originalError = console.error
      console.error = function () {}
      try {
        const throwingLocale = {
          getSnapshot() { return { active: 'zh-TW' } },
          register() { throw new Error('locale backend down') },
          subscribe() { return function () {} },
        }
        const ctx = makeFakeCtx(throwingLocale, false)
        const before = ctx.registrations.length
        const p = loaded.factory(function (name) {
          if (name === 'react') return fakeReact
          throw new Error('unexpected require: ' + name)
        })
        p.apply(ctx)
        const added = ctx.registrations.slice(before).map((r) => r.options.name).sort()
        assert.deepEqual(added, ['main', 'sidebar.panellist'])
      } finally {
        console.error = originalError
      }
    })
    check('在「瀏覽器環境」跑不會爆：沒有 module 也能註冊（classic script 載入）', () => {
      // dsh-client-modules 是用 document.createElement('script') 載入的。
      // 若檔案裡無條件寫 module.exports，整支腳本會丟 ReferenceError →
      // __ModuleLoader__.load 從沒被呼叫 → 外掛從沒掛上去。
      const vm = require('node:vm')
      const source = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8')
      const registrations = []
      const sandbox = {
        console,
        navigator: { language: 'zh-TW' },
        window: {
          __ModuleLoader__: {
            load(spec) { registrations.push(spec) },
          },
        },
        // 刻意**不給** module：這正是沒有 module 的情況。
      }
      sandbox.globalThis = sandbox
      vm.createContext(sandbox)
      vm.runInContext(source, sandbox, { filename: 'client.js' })
      assert.equal(registrations.length, 1, '瀏覽器裡沒有註冊 __ModuleLoader__.load')
      assert.equal(registrations[0].id, 'dsh-kestra')
      assert.equal(typeof registrations[0].factory, 'function')
    })
    check('瀏覽器作用域有「唯讀 module」時也不能爆（兩段獨立 if 的致命寫法）', () => {
      // 這是真的踩過的坑：載入器提供的 module 物件是唯讀的，而檔案開頭是
      // 'use strict' —— 一旦寫成兩段**獨立**的 if，module.exports = … 就會在
      // 嚴格模式下抛 TypeError，腳本在呼叫 __ModuleLoader__.load 之前中斷。
      // 外掛因此永遠不會註冊（側欄、面板都不出現，畫面沒有任何線索）。
      // 正確寫法是 `if (window…) {…} else if (module…) {…}`：瀏覽器分支命中後，
      // module 分支整段不會被求值。
      const vm = require('node:vm')
      const source = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8')
      const registrations = []
      const frozenModule = Object.freeze({})   // 對它賦值 → 嚴格模式 TypeError
      const sandbox = {
        console,
        navigator: { language: 'zh-TW' },
        document: {
          documentElement: { setAttribute() {} },
          head: { appendChild() {} },
          createElement: () => ({ setAttribute() {}, textContent: '', appendChild() {} }),
        },
        module: frozenModule,
        window: {
          __ModuleLoader__: {
            load(spec) { registrations.push(spec) },
          },
        },
      }
      sandbox.globalThis = sandbox
      sandbox.window.document = sandbox.document
      vm.createContext(sandbox)
      vm.runInContext(source, sandbox, { filename: 'client.js' })
      assert.equal(registrations.length, 1, '有 module 物件時腳本中斷了，__ModuleLoader__.load 沒被呼叫')
      assert.equal(registrations[0].id, 'dsh-kestra')
    })
    check('client.js 不寫 module.exports（瀏覽器裡沒有它，也不需要）', () => {
      const source = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8')
      // 剝掉註解再看，否則連說明文字都會被當成程式碼。
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
      assert.equal(code.indexOf('module.exports'), -1,
        'client.js 不該出現 module.exports：載入器提供的 module 是唯讀的，嚴格模式下賦值會讓整支腳本中斷')
      assert.equal(/^\s*export\s/m.test(code), false, 'client.js 不能用 ESM 匯出')
    })
    check('locale 服務晚到時，外掛一樣有側欄條目（不會掛起）', () => {
      const lateCtx = makeFakeCtx(makeFakeLocale(new Map(), { value: 'zh-TW' }), true)
      const latePlugin = loaded.factory(function (name) {
        if (name === 'react') return fakeReact
        throw new Error('unexpected require: ' + name)
      })
      latePlugin.apply(lateCtx)
      const sidebar = lateCtx.registrations.find((r) => r.options.name === 'sidebar.panellist')
      assert.ok(sidebar, 'locale 還沒上線就不註冊側欄了')
      // 服務之後到了 → 標籤照樣是繁體
      lateCtx.deliverLocale({ locale: makeFakeLocale(new Map(), { value: 'zh-TW' }) })
      assert.equal(sidebar.options.label(), '智動編排')
    })
    check('樣式只用出貨的 token（沒有自創變數名）', () => {
      const source = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8')
      const names = source.match(/var\((--[a-z0-9-]+)/gi) || []
      const offenders = names.map((n) => n.slice(4)).filter((n) => !n.startsWith('--dsw-'))
      assert.deepEqual(offenders, [], '自創 token：' + offenders.join(', '))
      // 也不該有硬編碼的顏色（#rrggbb / rgb(...)），顏色一律走 token。
      const hardcoded = source.match(/#[0-9a-fA-F]{6}\b|\brgba?\(/g) || []
      assert.deepEqual(hardcoded, [], '硬編碼顏色：' + hardcoded.join(', '))
    })
    check('側欄順序排在最後（order 比現有條目都大）', () => {
      const source = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8')
      const match = /id: 'kestra', order: (-?\d+)/.exec(source)
      assert.ok(match, '找不到側欄註冊的 order')
      assert.ok(Number(match[1]) > 1000, 'order 要比其他條目（最大 60）大很多，實際：' + match[1])
    })
    check('按鈕盡量用圖標（文字放 title／aria-label）', () => {
      const source = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8')
      // 三個圖標：複製 / 重新整理 / 對勾（或叉）
      assert.match(source, /function IconCopy\(/)
      assert.match(source, /function IconRefresh\(/)
      assert.match(source, /function IconCheck\(/)
      // 按鈕本體只放圖標，文字在 title 與 aria-label
      assert.match(source, /'aria-label': t\('copySettings'\)/)
      assert.match(source, /'aria-label': t\('refresh'\)/)
      // 不該再有把文字直接塞進按鈕的舊寫法
      assert.equal(source.indexOf("e('span', { style: ELLIPSIS }, busy ? t('refreshing')"), -1)
    })
    check('指標卡固定一行六個（不是 auto-fit）', () => {
      const source = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8')
      assert.match(source, /\.dshk-metrics\s*\{[^}]*grid-template-columns:\s*repeat\(6,\s*minmax\(0,\s*1fr\)\)/,
        '指標卡必須是六欄')
      // 統計卡的容器要用這個 class，不能自己再寫 gridTemplateColumns
      assert.match(source, /className: 'dshk-metrics'/, '指標容器要用 dshk-metrics class')
      assert.equal(source.indexOf('repeat(auto-fit, minmax(176px'), -1, '不該再有 auto-fit 的統計格線')
    })
    check('頁首與指標卡固定在頂部（都在捲動區之外）', () => {
      const source = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8')
      // 固定區（sticky）必須同時包含 header 與 dshk-metrics
      const stickyBlock = /const stickyStyle = \{[\s\S]*?\n {10}\}/.exec(source)
      assert.ok(stickyBlock, '找不到 stickyStyle')
      assert.match(stickyBlock[0], /position: 'sticky'/)
      // 指標卡容器必須在**主分支**的捲動區之前（固定在頂部）
      const mainAt = source.indexOf('固定區：頁首 + 指標卡')
      assert.ok(mainAt > 0, '找不到主分支的固定區')
      const scrollAt = source.indexOf("e('div', { style: scrollStyle }", mainAt)
      const metricsAt = source.indexOf("className: 'dshk-metrics' }, cards.map", mainAt)
      assert.ok(scrollAt > mainAt && metricsAt > mainAt, '主分支裡找不到捲動區或指標卡容器')
      assert.ok(metricsAt < scrollAt, '指標卡必須在捲動區之外（固定在頂部）')
      // 頁首也不能自己帶 position: sticky（由外層固定區統一負責）
      const headerStyle = /const header = e\(\s*'header',\s*\{[\s\S]*?style: \{([\s\S]*?)\n {14}\}/.exec(source)
      assert.ok(headerStyle, '找不到 header 的樣式')
      assert.equal(headerStyle[1].indexOf("position: 'sticky'"), -1, 'header 不該自己 sticky')
    })
  })

  // -------------------------------------------------------------------------
  await section('8. kestra —— MCP 回應解析', async () => {
    const kestra = require(path.join(ROOT, 'lib', 'kestra.js'))
    check('純 JSON 回應', () => {
      assert.deepEqual(kestra.parseRpcBody('{"jsonrpc":"2.0","id":1,"result":{"ok":true}}').result, { ok: true })
    })
    check('SSE：event 與 data 分行', () => {
      const body = 'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n\n'
      assert.equal(kestra.parseRpcBody(body).result.ok, true)
    })
    check('SSE：event 與 data 同一行（實測會這樣）', () => {
      const body = 'event: message data: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n\n'
      assert.equal(kestra.parseRpcBody(body).result.ok, true)
    })
    check('工具結果：text 本身是 JSON 字串，要再 parse 一次', () => {
      const payload = kestra.extractToolPayload({ content: [{ type: 'text', text: '{"total":5}' }] })
      assert.deepEqual(payload, { total: 5 })
    })
    check('工具報錯時拋出可讀的訊息', () => {
      assert.throws(
        () => kestra.extractToolPayload({ isError: true, content: [{ type: 'text', text: 'boom' }] }),
        /boom/,
      )
    })
    check('狀態分類', () => {
      assert.equal(kestra.classifyState('SUCCESS'), 'success')
      assert.equal(kestra.classifyState('FAILED'), 'failed')
      assert.equal(kestra.classifyState('RUNNING'), 'running')
      assert.equal(kestra.classifyState('CREATED'), 'pending')
      assert.equal(kestra.classifyState('PAUSED'), 'paused')
      assert.equal(kestra.classifyState('KILLED'), 'failed')
      assert.equal(kestra.classifyState('WEIRD'), 'other')
    })
    check('耗時字串轉秒', () => {
      assert.equal(kestra.durationSeconds('PT1.5S'), 1.5)
      assert.equal(kestra.durationSeconds('PT2M'), 120)
      assert.equal(kestra.durationSeconds('nope'), null)
    })
    check('分位數', () => {
      assert.equal(kestra.percentile([1, 2, 3, 4, 5], 0.5), 3)
      assert.equal(kestra.percentile([], 0.5), null)
    })
    check('小時桶標籤', () => {
      assert.equal(kestra.hourBucket('2026-12-04T01:30:00Z', 'UTC'), '04-12 01:00')
    })
    check('小時桶要分出日期與小時（X 軸與 tooltip 各取所需）', () => {
      const parts = kestra.hourBucketParts('2026-12-04T01:30:00Z', 'UTC')
      assert.equal(parts.label, '04-12 01:00')
      assert.equal(parts.date, '04-12')
      assert.equal(parts.hour, '01:00')
      assert.equal(parts.iso, '2026-12-04T01:30:00Z')
    })
  })

  // -------------------------------------------------------------------------
  await section('9. kestra —— 彙總（假的 MCP 客戶端）', async () => {
    const kestra = require(path.join(ROOT, 'lib', 'kestra.js'))
    // 執行必須落在視窗內（now = 2026-12-04T12:00Z，往前 24 小時 = 12-03T12:00Z 起）。
    const executions = [
      { id: 'e1', namespace: 'tutorial', flowId: 'a', state: 'SUCCESS', startDate: '2026-12-03T13:05:00Z', duration: 'PT1S' },
      { id: 'e2', namespace: 'tutorial', flowId: 'a', state: 'FAILED', startDate: '2026-12-03T13:35:00Z', duration: 'PT2S' },
      { id: 'e3', namespace: 'main', flowId: 'b', state: 'SUCCESS', startDate: '2026-12-04T09:05:00Z', duration: 'PT3S' },
    ]
    const calls = []
    const fakeClient = {
      async callTool(name, args) {
        calls.push({ name, args })
        if (name === 'list_executions') {
          if (args && args.START_DATE) return { executions, total: executions.length }
          if (args && args.STATE) return { executions: [], total: args.STATE.value === 'SUCCESS' ? 7 : 2 }
          return { executions: [], total: 9 }
        }
        if (name === 'list_flows') return { flows: [{ namespace: 'tutorial', id: 'a' }, { namespace: 'main', id: 'b' }], total: 2 }
        if (name === 'list_namespaces') return { namespaces: [{ id: 'main' }, { id: 'tutorial' }], total: 2 }
        if (name === 'read_instance_info') return { version: '2.1.0', edition: 'OSS', commitId: '792fa07' }
        throw new Error('unexpected tool ' + name)
      },
    }
    const dashboard = await kestra.collectDashboard(fakeClient, { timeZone: 'UTC', now: '2026-12-04T12:00:00Z' })
    check('視窗計數由抓到的執行算出來', () => {
      assert.equal(dashboard.executions.window.total, 3)
      assert.equal(dashboard.executions.window.success, 2)
      assert.equal(dashboard.executions.window.failed, 1)
      assert.equal(dashboard.executions.window.finished, 3)
      assert.equal(dashboard.executions.window.success_ratio, 2 / 3)
    })
    check('累計數字另外算', () => {
      assert.equal(dashboard.executions.all_time.total, 9)
      assert.equal(dashboard.executions.all_time.success, 7)
      assert.equal(dashboard.executions.all_time.failed, 2)
    })
    check('按命名空間', () => {
      assert.equal(dashboard.by_namespace.tutorial.total, 2)
      assert.equal(dashboard.by_namespace.main.total, 1)
    })
    check('每小時趨勢補滿 24 個桶', () => {
      assert.equal(dashboard.hourly.length, 24)
      const busy = dashboard.hourly.filter((bucket) => bucket.total > 0)
      assert.equal(busy.length, 2)
    })
    check('每小時趨勢的每一格都帶 hour/date（前端不必自己切字串）', () => {
      for (const bucket of dashboard.hourly) {
        assert.match(bucket.hour, /^\d{2}:\d{2}$/, '缺 hour：' + JSON.stringify(bucket))
        assert.match(bucket.date, /^\d{2}-\d{2}$/, '缺 date：' + JSON.stringify(bucket))
      }
      // X 軸不能 24 格全是同一個標籤（那正是「看不懂」的來源）
      const hours = new Set(dashboard.hourly.map((bucket) => bucket.hour))
      assert.equal(hours.size, 24, '每小時的標籤應該都不同，實際只有 ' + hours.size + ' 種')
    })
    check('Top flows 依執行次數排序', () => {
      assert.equal(dashboard.top_flows[0].flow_id, 'a')
      assert.equal(dashboard.top_flows[0].total, 2)
      assert.equal(dashboard.top_flows[0].failed, 1)
    })
    check('耗時統計', () => {
      assert.equal(dashboard.summary.avg_duration_s, 2)
      assert.equal(dashboard.summary.max_duration_s, 3)
      assert.equal(dashboard.summary.duration_samples, 3)
    })
    check('flow 總數與命名空間清單', () => {
      assert.equal(dashboard.flows.total, 2)
      assert.deepEqual(dashboard.namespaces, ['main', 'tutorial'])
    })
    check('實例資訊', () => {
      assert.equal(dashboard.instance.version, '2.1.0')
      assert.equal(dashboard.instance.edition, 'OSS')
    })
    check('時間篩選用絕對時間（PT24H 會被上游拒）', () => {
      const withWindow = calls.find((call) => call.name === 'list_executions' && call.args && call.args.START_DATE)
      assert.ok(withWindow)
      assert.match(withWindow.args.START_DATE.value, /^\d{4}-\d{2}-\d{2}T/)
      assert.equal(withWindow.args.START_DATE.operator, 'GREATER_THAN_OR_EQUAL_TO')
    })
  })

  // -------------------------------------------------------------------------
  await section('10. host —— dashboard 路由（storage → 設定 → MCP → JSON）', async () => {
    const originalFetch = globalThis.fetch
    // 假的 storage：回一份帶 MCP 位址與認證的設定。
    // 假的 MCP：回工具清單與執行。
    globalThis.fetch = async (url, init) => {
      const target = String(url)
      if (target.includes('/BDD/API/AI/dsh/storage/kestra')) {
        return {
          ok: true, status: 200,
          async text() { return JSON.stringify({ KESTRA_URL: 'https://kestra.example.cn', TOKEN: 'tk' }) },
        }
      }
      if (target.includes('/mcp')) {
        const body = JSON.parse(init.body)
        if (body.method === 'initialize') {
          return { ok: true, status: 200, headers: { get: () => 'sess-1' }, async text() { return JSON.stringify({ jsonrpc: '2.0', id: 1, result: { serverInfo: { name: 'platform' } } }) } }
        }
        if (body.method === 'tools/call') {
          const name = body.params.name
          const payload = name === 'list_executions'
            ? { executions: [{ id: 'x1', namespace: 'main', flowId: 'f', state: 'SUCCESS', startDate: new Date().toISOString(), duration: 'PT1S' }], total: 1 }
            : name === 'list_flows'
              ? { flows: [{ namespace: 'main', id: 'f' }], total: 1 }
              : name === 'list_namespaces'
                ? { namespaces: [{ id: 'main' }], total: 1 }
                : { version: '2.1.0', edition: 'OSS' }
          return { ok: true, status: 200, async text() { return 'event: message data: ' + JSON.stringify({ jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: JSON.stringify(payload) }] } }) } }
        }
        return { ok: true, status: 200, async text() { return JSON.stringify({ jsonrpc: '2.0', id: 3, result: { tools: [] } }) } }
      }
      throw new Error('unexpected fetch ' + target)
    }

    const routes = []
    const ctx = {
      webServer: { register(spec) { routes.push(spec); return function () {} } },
      effect(fn) { fn() },
    }
    plugin.apply(ctx)
    const route = routes.find((r) => r.path.endsWith('/dashboard'))
    const res = { headersSent: false, setHeader() {}, end(body) { this.body = body } }
    try {
      await route.handler({}, res)
    } finally {
      globalThis.fetch = originalFetch
    }
    const payload = JSON.parse(res.body)
    check('dashboard 路由回 ok:true + backend', () => {
      assert.equal(res.statusCode, 200)
      assert.equal(payload.ok, true, JSON.stringify(payload).slice(0, 200))
      assert.ok(payload.backend)
      assert.equal(payload.backend.executions.window.total, 1)
      assert.equal(payload.backend.instance.version, '2.1.0')
      assert.equal(payload.backend.flows.total, 1)
    })
    check('實例名稱取設定裡的域名首段（kestra.example.cn → kestra）', () => {
      assert.equal(payload.backend.instance.host, 'kestra.example.cn')
      assert.equal(payload.backend.instance.name, 'kestra')
    })
    check('匯出路由：三道防（POST-only、自訂標頭、可被環境變數關掉）', () => {
      const source = fs.readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')
      assert.match(source, /DSH_KESTRA_NO_EXPORT/, '要有環境變數斷路器')
      assert.match(source, /x-dsh-kestra/, '要檢查自訂標頭')
      assert.match(source, /req\.method !== 'POST'/, '只能 POST')
      assert.match(source, /ROUTE\.export/, '要有 /export 路由')
    })
    check('回應裡沒有任何認證值', () => {
      assert.equal(res.body.indexOf('tk'), -1, '回應裡出現了 token')
      assert.equal(res.body.indexOf('Bearer'), -1, '回應裡出現了 Authorization')
    })
  })

  // -------------------------------------------------------------------------
  await section('11. client —— dashboard 面板真的渲染得出來', async () => {
    const clientModule = { factory: loadClientBrowserLike().factory, LOCALE: extractLocale() }
    const payload = {
      ok: true,
      generated_at: '2026-12-04T02:00:00.000Z',
      backend: {
        status: 'ok', latency_ms: 12,
        instance: { version: '2.1.0', edition: 'OSS' },
        window: { hours: 24, executions_fetched: 3, executions_total: 3 },
        executions: {
          window: { total: 3, success: 2, failed: 1, running: 0, pending: 0, paused: 0, other: 0, finished: 3, success_ratio: 2 / 3 },
          all_time: { total: 9, success: 8, failed: 1, running: 0, pending: 0, paused: 0, other: 0, finished: 9, success_ratio: 0.89 },
        },
        by_namespace: { tutorial: { total: 3, success: 2, failed: 1, success_ratio: 2 / 3 } },
        top_flows: [{ namespace: 'tutorial', flow_id: 'a', total: 3, success: 2, failed: 1, success_ratio: 2 / 3, last_run: '2026-12-04T01:00:00Z' }],
        hourly: [{ bucket: '04-12 01:00', total: 3, success: 2, failed: 1, other: 0, success_ratio: 2 / 3 }],
        flows: { total: 10, listed: 10, by_namespace: { tutorial: 9 } },
        namespaces: ['tutorial'],
        summary: { active_flows: 1, rate_per_minute: 0.05, avg_duration_s: 0.5, p50_duration_s: 0.4, p95_duration_s: 0.9, max_duration_s: 1.2 },
      },
    }
    const originalFetch = globalThis.fetch
    globalThis.fetch = async () => ({ ok: true, status: 200, async json() { return payload } })
    try {
      // useState 第一次給「已經有資料」的狀態（面板平常是 useEffect 才抓到），
      // 第二次給 busy=false。這樣就能直接驗「有資料」那一支的渲染。
      let stateIndex = 0
      const fakeReact = {
        createElement(type, props, ...children) {
          // 函式元件要真的呼叫，否則它內部的文字不會出現在樹裡。
          // 真 React 會把 children 放進 props.children，這裡照做。
          if (typeof type === 'function') {
            const merged = Object.assign({}, props || {})
            if (children.length === 1) merged.children = children[0]
            else if (children.length > 1) merged.children = children
            return type(merged)
          }
          const flat = []
          const walk = (node) => {
            if (node === null || node === undefined || node === false) return
            if (Array.isArray(node)) { node.forEach(walk); return }
            flat.push(node)
          }
          walk(children)
          return { type, props: props || {}, children: flat }
        },
        useState() {
          stateIndex += 1
          // 面板的 useState 呼叫順序：1=資料、2=busy、3=語言 tick
          if (stateIndex === 1) return [payload, function () {}]
          if (stateIndex === 2) return [false, function () {}]
          return [0, function () {}]
        },
        useEffect() {},
        useCallback(fn) { return fn },
        useRef(initial) { return { current: initial } },
      }
      const plugin2 = clientModule.factory(function (name) {
        if (name === 'react') return fakeReact
        throw new Error('unexpected require: ' + name)
      })
      const registrations = []
      const fakeCtx = makeFakeCtx(makeFakeLocale(new Map(), { value: 'zh-TW' }), false)
      plugin2.apply(fakeCtx)
      const main = fakeCtx.registrations.find((r) => r.options.name === 'main')
      // slot 的元件是一個包裝：它回傳 e(Panel, slotProps)，所以要再呼叫一次
      // 那個元件本身才會真正渲染。
      const element = main.component({})
      const tree = typeof element.type === 'function' ? element.type(element.props) : element
      // 面板用 useEffect 抓資料；測試裡沒有真的 effect，所以直接看「有資料時」的分支：
      // 這裡手動把 useState 的初值換成有 payload 的狀態來渲染。
      const texts = []
      const walk = (node) => {
        if (!node) return
        if (typeof node === 'string' || typeof node === 'number') { texts.push(String(node)); return }
        if (Array.isArray(node)) { node.forEach(walk); return }
        if (node.children) walk(node.children)
      }
      walk(tree)
      check('面板的骨架（標題/按鈕圖標）渲染出來', () => {
        const joined = texts.join('|')
        assert.match(joined, /智動編排/)
        // 按鈕改成圖標後，文字在 title／aria-label，不在文字樹裡。
        const tree = JSON.stringify(element)
        assert.match(tree, /重新整理/, '重新整理按鈕仍要有 aria-label/title')
        assert.match(tree, /複製設定/, '複製設定按鈕仍要有 aria-label/title')
      })
      check('有資料時的卡片標籤齊全', () => {
        const joined = texts.join('|')
        for (const label of ['24 小時執行', '成功率', '失敗', '累計執行', '活躍 Flow', 'Flow 總數', '執行速率', 'P50 耗時', 'P95 耗時']) {
          assert.ok(joined.indexOf(label) !== -1, '少了卡片：' + label)
        }
      })
      check('區塊標題：狀態分佈 / 每小時趨勢 / 按命名空間 / Top Flows', () => {
        const joined = texts.join('|')
        for (const label of ['狀態分佈', '每小時執行趨勢', '按命名空間', 'Top Flows']) {
          assert.ok(joined.indexOf(label) !== -1, '少了區塊：' + label)
        }
      })
      check('取不到的欄位就不畫（沒有 PDP、沒有「—」佔位）', () => {
        const joined = texts.join('|')
        assert.equal(joined.indexOf('PDP'), -1, 'PDP 欄位不該出現')
        assert.equal(joined.indexOf('不可用'), -1, '不該出現「不可用」佔位')
        assert.equal(joined.indexOf('—'), -1, '不該出現「—」佔位')
      })
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  // -------------------------------------------------------------------------
  await section('12. 多語系 —— 三份字典的鍵要一致', async () => {
    const clientModule = { factory: loadClientBrowserLike().factory, LOCALE: extractLocale() }
    const locale = clientModule.LOCALE
    check('有 en / zh / zh-TW 三份字典', () => {
      assert.deepEqual(Object.keys(locale).sort(), ['en', 'zh', 'zh-TW'])
    })
    check('三份字典的鍵完全一致（少一個鍵就是某一語系漏字）', () => {
      const en = Object.keys(locale.en).sort()
      assert.deepEqual(Object.keys(locale.zh).sort(), en, 'zh 的鍵跟 en 不一致')
      assert.deepEqual(Object.keys(locale['zh-TW']).sort(), en, 'zh-TW 的鍵跟 en 不一致')
    })
    check('每個鍵三種語系都有非空值', () => {
      for (const key of Object.keys(locale.en)) {
        for (const lang of ['en', 'zh', 'zh-TW']) {
          assert.equal(typeof locale[lang][key], 'string', lang + '.' + key + ' 不是字串')
          assert.ok(locale[lang][key].length > 0, lang + '.' + key + ' 是空的')
        }
      }
    })
    check('面板用到的每個鍵都在字典裡（沒漏 t() 的鍵）', () => {
      const source = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8')
      const used = new Set()
      const pattern = /\bt\('([^']+)'\)/g
      let match
      while ((match = pattern.exec(source)) !== null) used.add(match[1])
      assert.ok(used.size > 30, '只找到 ' + used.size + ' 個鍵，翻譯表可能沒接上')
      const missing = [...used].filter((key) => locale.en[key] === undefined)
      assert.deepEqual(missing, [], '字典少了：' + missing.join(', '))
    })
    check('繁體字典不含簡體字（抽查常見的簡繁差異）', () => {
      const traditional = JSON.stringify(locale['zh-TW'])
      for (const simplified of ['执行', '失败', '进行中', '视窗', '命名空间', '耗时', '统计', '趋势', '编排']) {
        assert.equal(traditional.indexOf(simplified), -1, '繁體字典裡有簡體字：' + simplified)
      }
    })
    check('繁體字典用的是手寫繁體（不是逐字轉換的產物）', () => {
      assert.equal(locale['zh-TW'].title, '智動編排')
      assert.equal(locale['zh-TW'].executions, '24 小時執行')
      assert.equal(locale['zh-TW'].hourly, '每小時執行趨勢')
    })
    check('英文字典是英文（不是把中文留著）', () => {
      assert.equal(locale.en.title, 'Kestra')
      assert.equal(locale.en.successRate, 'Success rate')
      assert.equal(locale.en.errorTitle, 'Cannot load Kestra statistics')
    })
  })

  // -------------------------------------------------------------------------
  await section('13. client —— 語言切換時標籤與面板跟著換', async () => {
    const clientModule = { factory: loadClientBrowserLike().factory, LOCALE: extractLocale() }
    let active = 'zh-TW'
    const listeners = []
    const fakeLocale = makeFakeLocale(new Map(), { get value() { return active }, set value(v) { active = v } })
    const originalSubscribe = fakeLocale.subscribe.bind(fakeLocale)
    fakeLocale.subscribe = function (fn) { listeners.push(fn); return originalSubscribe(fn) }
    const fakeReact = {
      createElement(type, props, ...children) {
        if (typeof type === 'function') return type(props || {})
        const flat = []
        const walk = (node) => {
          if (node === null || node === undefined || node === false) return
          if (Array.isArray(node)) { node.forEach(walk); return }
          flat.push(node)
        }
        walk(children)
        return { type, props: props || {}, children: flat }
      },
      useState(initial) { return [typeof initial === 'function' ? initial() : initial, function () {}] },
      useEffect() {},
      useCallback(fn) { return fn },
        useRef(initial) { return { current: initial } },
    }
    const registrations = []
    const fakeCtx = makeFakeCtx(fakeLocale, false)
    const plugin2 = clientModule.factory(function (name) {
      if (name === 'react') return fakeReact
      throw new Error('unexpected require: ' + name)
    })
    plugin2.apply(fakeCtx)
    const sidebar = fakeCtx.registrations.find((r) => r.options.name === 'sidebar.panellist')
    check('側欄標籤跟著語言走', () => {
      active = 'zh-TW'
      assert.equal(sidebar.options.label(), '智動編排')
      active = 'zh'
      assert.equal(sidebar.options.label(), '智动编排')
      active = 'en'
      assert.equal(sidebar.options.label(), 'Kestra')
      active = 'ja'
      assert.equal(sidebar.options.label(), 'Kestra', '沒有的語系要落到 en')
    })
    check('語言切換會通知訂閱者（面板因此重畫）', () => {
      assert.ok(listeners.length >= 1, '沒有訂閱 locale 變化')
      let called = 0
      listeners.forEach((fn) => { fn(); called += 1 })
      assert.ok(called >= 1)
    })
  })

  // -------------------------------------------------------------------------
  await section('14. 安全 —— 憑證不准出現在程式碼與文件裡', async () => {
    const fs = require('node:fs')
    const os = require('node:os')
    const path = require('node:path')
    const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
    const credentialsFile = path.join(home, '.credentials.yaml')
    check('這個套件裡沒有任何真實憑證', () => {
      if (!fs.existsSync(credentialsFile)) {
        console.log('        （找不到 ' + credentialsFile + '，略過比對）')
        return
      }
      const text = fs.readFileSync(credentialsFile, 'utf8')
      const secrets = []
      for (const key of ['AIFE_API_KEY', 'DEEPSEEK_API_KEY', 'FEG_API_KEY', 'KESTRA_MCP_AUTH', 'KESTRA_API_KEY']) {
        const match = new RegExp('^\\s+' + key + '\\s*:\\s*(.+)$', 'm').exec(text)
        if (!match) continue
        const value = match[1].trim().replace(/^["']|["']$/g, '')
        if (value.length > 6) secrets.push({ key, value })
        // Basic 憑證解出來的密碼也要比對
        const basic = /^Basic\s+(.+)$/.exec(value)
        if (basic) {
          try {
            const raw = Buffer.from(basic[1], 'base64').toString('utf8')
            const at = raw.indexOf(':')
            if (at > 0 && raw.slice(at + 1).length > 3) secrets.push({ key: key + '（密碼部分）', value: raw.slice(at + 1) })
          } catch (_) { /* 不是 base64 就跳過 */ }
        }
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
            if (content.includes(secret.value)) {
              offenders.push(path.relative(ROOT, full) + ' ← ' + secret.key)
            }
          }
        }
      }
      walk(ROOT)
      assert.deepEqual(offenders, [], '憑證出現在：\n    ' + offenders.join('\n    '))
    })
    check('沒有硬編碼的 Basic 憑證（文件與程式碼都不含 base64 的 user:pass）', () => {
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
          // Basic <base64> —— 解出來要是 user:pass 才算真的憑證；<base64(user:password)>
          // 這種占位符不算。
          const pattern = /Basic\s+([A-Za-z0-9+/=]{16,})/g
          let match
          while ((match = pattern.exec(content)) !== null) {
            let decoded = ''
            try { decoded = Buffer.from(match[1], 'base64').toString('utf8') } catch (_) { continue }
            if (decoded.includes(':') && !/^<.*>$/.test(decoded)) {
              offenders.push(path.relative(ROOT, full) + ' ← Basic ' + match[1].slice(0, 6) + '…')
            }
          }
        }
      }
      walk(ROOT)
      assert.deepEqual(offenders, [], '硬編碼的憑證：\n    ' + offenders.join('\n    '))
    })
    check('測試與腳本只用假憑證（不含任何 sk- 金鑰）', () => {
      const offenders = []
      const skipDirs = new Set(['node_modules', '.git', 'dist', 'build', 'coverage'])
      const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (skipDirs.has(entry.name)) continue
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) { walk(full); continue }
          if (!/\.(js|mjs|cjs|ts|tsx|jsx|json|md|yml|yaml|txt|html|css|env|sh|ps1)$/i.test(entry.name)) continue
          let content
          try { content = fs.readFileSync(full, 'utf8') } catch (_) { continue }
          // sk- 開頭、長度像真的遮蔽金鑰（71/67 字元）→ 寫死的就是不該寫死的
          const pattern = /sk-[A-Za-z0-9+/=]{50,}/g
          let match
          while ((match = pattern.exec(content)) !== null) {
            offenders.push(path.relative(ROOT, full))
          }
        }
      }
      walk(ROOT)
      assert.deepEqual(offenders, [], '寫死的金鑰：\n    ' + offenders.join('\n    '))
    })
    check('沒有任何 email 個資（連測試與文件都不行）', () => {
      const offenders = []
      const skipDirs = new Set(['node_modules', '.git', 'dist', 'build', 'coverage'])
      const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (skipDirs.has(entry.name)) continue
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) { walk(full); continue }
          if (!/\.(js|mjs|cjs|ts|tsx|jsx|json|md|yml|yaml|txt|html|css|env|sh|ps1)$/i.test(entry.name)) continue
          let content
          try { content = fs.readFileSync(full, 'utf8') } catch (_) { continue }
          // 常見的 email 形狀；套件內部不該出現任何一個。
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
  console.error('\nTEST FAILED')
  console.error(error && error.stack ? error.stack : error)
  process.exit(1)
})
