'use strict'

/**
 * dsh-kestra — 第三步的實測腳本：用 Kestra 的 MCP 端點算出一張 dashboard。
 *
 *   node scripts/dashboard-check.mjs [mcp-url]
 *
 * 這是**離開 storage 的**那半段：用一個已知的 Kestra MCP 端點 + 認證，跑
 * `lib/kestra.js` 的彙總，印出 dashboard JSON。這樣可以在 storage/kestra 還通不過
 * 的當下，先把「MCP → 彙總 → JSON」這段驗乾淨；外掛正式路徑仍然是
 * storage/kestra → 設定 → 同一段彙總。
 *
 * 認證從哪來：環境變數 `KESTRA_MCP_AUTH`（`Basic …` 或 `Bearer …`），
 * 沒有就用本機憑證檔的 `refs.KESTRA_MCP_AUTH`。**不會印出認證值。**
 *
 * 結束碼：0 = 成功；1 = 失敗。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const { KestraClient, collectDashboard } = require(path.join(HERE, '..', 'lib', 'kestra.js'))

const args = process.argv.slice(2)

function readRef(text, name) {
  const lines = text.split(/\r?\n/)
  let inRefs = false
  for (const line of lines) {
    if (/^refs:\s*$/.test(line)) { inRefs = true; continue }
    if (!inRefs) continue
    if (/^\S/.test(line)) break
    const match = /^\s+([A-Za-z0-9_.-]+):\s*(.*)$/.exec(line)
    if (!match || match[1] !== name) continue
    let value = match[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1)
    return value || null
  }
  return null
}

function credentialsPath() {
  const override = process.env.DSH_CREDENTIALS_PATH
  if (override && override.trim()) return override.trim()
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, '.credentials.yaml')
}

async function main() {
  const fromStorage = args.includes('--from-storage')
  const url = args[0] && !args[0].startsWith('--') ? args[0] : process.env.KESTRA_MCP_URL
  const auth = process.env.KESTRA_MCP_AUTH
    || readRef(fs.readFileSync(credentialsPath(), 'utf8'), 'KESTRA_MCP_AUTH')

  if (fromStorage) {
    // 正式路徑：遮蔽金鑰 → BDD storage → 設定 → MCP → dashboard。
    const storage = require(path.join(HERE, '..', 'lib', 'storage.js'))
    const { KestraClient, collectDashboard, derivePlatformUrl, resolveStatsClient } = require(path.join(HERE, '..', 'lib', 'kestra.js'))
    console.log('mode         : --from-storage（外掛的正式路徑）')
    console.log('storage      : ' + storage.DEFAULT_STORAGE_URL)
    const result = await storage.fetchKestraConfig({ env: process.env })
    if (!result.ok) {
      console.error('✗ 拿不到設定：stage=' + result.stage + '  ' + result.error)
      process.exit(1)
    }
    console.log('ref / form   : ' + result.ref + ' / ' + result.form)
    console.log('mcpUrl       : ' + result.mcpUrl)
    console.log('認證          : ' + (result.headers.Authorization || '').split(/\s+/)[0] + '（不印內容）')
    const candidates = []
    const platformUrl = derivePlatformUrl(result.mcpUrl)
    if (platformUrl !== result.mcpUrl) candidates.push(new KestraClient({ url: platformUrl, headers: result.headers }))
    candidates.push(new KestraClient({ url: result.mcpUrl, headers: result.headers }))
    const resolved = await resolveStatsClient(candidates)
    console.log('統計用端點    : ' + resolved.endpoint + '（' + resolved.tools.length + ' 個工具）')
    const dashboard = await collectDashboard(resolved.client, { timeZone: 'Asia/Shanghai' })
    dashboard.mcp_endpoint = resolved.endpoint
    console.log('')
    console.log(JSON.stringify(dashboard, null, 2))
    process.exit(0)
  }

  const target = url || 'http://aife-kestra.saas.feg.cn/api/v1/mcp'
  console.log('mcp endpoint : ' + target)
  console.log('auth         : ' + (auth ? auth.split(/\s+/)[0] + '（不印內容）' : '無'))
  console.log('')

  if (!auth) {
    console.error('✗ 沒有認證：設 KESTRA_MCP_AUTH，或在憑證檔放 refs.KESTRA_MCP_AUTH')
    process.exit(1)
  }

  const client = new KestraClient({ url: target, headers: { Authorization: auth } })
  const tools = await client.listTools()
  console.log('server tools : ' + tools.length)

  const dashboard = await collectDashboard(client, { timeZone: 'Asia/Shanghai' })
  console.log('')
  console.log(JSON.stringify(dashboard, null, 2))
  process.exit(0)
}

main().catch((error) => {
  console.error('✗ ' + ((error && error.stack) || error))
  process.exit(1)
})
