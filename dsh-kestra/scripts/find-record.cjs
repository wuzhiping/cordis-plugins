'use strict'

/**
 * dsh-kestra — 找 kestra 那笔 storage 记录。
 *
 * 判读依据（同一族端点的实测行为）：
 *   200 → 这把钥匙被认（成了）
 *   502 → 记录存在，上游拒绝了钥匙（钥匙不对 / 上游炸了）
 *   500 → 记录不存在，或 body 形状不对（请求没进上游）
 *
 * 所以：只要找到一个 200 的记录名，就通了。
 */

const fs = require('node:fs')
const path = require('node:path')

const credFile = process.env.DSH_CREDENTIALS_PATH || path.join(process.env.DSH_HOME || 'D:/Refine/Books/ntop/AI/dsh', '.credentials.yaml')
const text = fs.readFileSync(credFile, 'utf8')
function ref(name) {
  const m = new RegExp('^\\s+' + name + ':\\s*(.+)$', 'm').exec(text)
  return m ? m[1].trim().replace(/^["']|["']$/g, '') : null
}
const key = ref('AIFE_API_KEY') || ref('DEEPSEEK_API_KEY') || ref('KESTRA_API_KEY')
if (!key) throw new Error('no key in ' + credFile)
const stamp = '@' + new Date().toISOString()
const masked = 'sk-' + Buffer.from(key + stamp, 'utf8').toString('base64')

const BASE = 'https://abc.feg.com.tw/BDD/API/AI/dsh/storage/'

const NAMES = [
  // 直接相關
  'kestra', 'kestra-mcp', 'kestra_mcp', 'kestra-api', 'kestra_api', 'kestra-dsh', 'kestra_dsh',
  'kestra2', 'kestra-2', 'kestra2.1', 'kestra21', 'kestra_2_1', 'kestra-mcp-server', 'kestra_mcp_server',
  'mcp-kestra', 'mcp_kestra', 'dsh-kestra', 'dsh_kestra', 'kestra-dashboard', 'kestra_dashboard',
  'kestra-abc', 'kestra_abc', 'kestra-feg', 'kestra_feg', 'kestra-prod', 'kestra_prod',
  'kestra-internal', 'kestra_internal', 'kestra-saas', 'kestra_saas', 'kestra-public', 'kestra_public',
  'kestra-gateway', 'kestra_gateway', 'kestra-token', 'kestra_token', 'kestra-json', 'kestra_json',
  'kestra-config', 'kestra_config', 'kestra-settings', 'kestra_settings', 'kestra-ai', 'kestra_ai',
  'kestra-aife', 'kestra_aife', 'kestra-pdp', 'kestra_pdp', 'kestra-flows', 'kestra_flows',
  // 這族端點既有的記錄名（拿來對照命名風格）
  's3', 'minio', 'ov', 'ov-memory', 'kaneo', 'ntfy', 'abp', 'aife', 'feg', 'abc', 'oauth2', 'ip',
]

async function post(name, body, query) {
  const url = BASE + name + (query ? '?' + query : '')
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    })
    const text2 = await res.text()
    return { status: res.status, text: text2 }
  } catch (error) {
    return { status: 'ERR', text: String(error && error.message) }
  }
}

function verdict(status) {
  if (status === 200) return '★ 通了'
  if (status === 502) return '记录存在（钥匙不认）'
  if (status === 500) return '记录不存在'
  return ''
}

(async () => {
  console.log('=== 记录名枚举（POST {apiKey: <mask71>}）===')
  const hits = []
  for (const name of NAMES) {
    const result = await post(name, { apiKey: masked })
    const line = name.padEnd(20) + String(result.status).padEnd(5) + verdict(result.status)
    console.log(line + (result.status === 200 ? '  ' + result.text.replace(/\s+/g, ' ').slice(0, 160) : ''))
    if (result.status === 200) hits.push({ name, text: result.text })
  }

  if (hits.length === 0) {
    console.log('')
    console.log('=== 换传递方式（记录名 kestra）===')
    const variants = [
      ['query 字串', 'apiKey=' + encodeURIComponent(masked), null],
      ['body 兩個欄位', null, { apiKey: masked, name: 'kestra' }],
      ['body 帶 tenant', null, { apiKey: masked, tenant: 'main' }],
      ['body 帶 type', null, { apiKey: masked, type: 'kestra' }],
    ]
    for (const [label, query, body] of variants) {
      const result = await post('kestra', body || { apiKey: masked }, query)
      console.log(label.padEnd(18) + String(result.status).padEnd(5) + verdict(result.status) + '  ' + result.text.replace(/\s+/g, ' ').slice(0, 110))
    }
    console.log('')
    console.log('沒有任何記錄名回 200。')
  } else {
    console.log('')
    console.log('★ 通了：' + hits.map((h) => h.name).join(', '))
    for (const hit of hits) console.log(hit.name + ' → ' + hit.text.replace(/\s+/g, ' ').slice(0, 600))
  }
})()
