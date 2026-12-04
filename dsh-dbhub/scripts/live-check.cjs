#!/usr/bin/env node
'use strict'

/**
 * dsh-dbhub — 第二步：取得 DBHub 的連線設定。
 *
 *   node scripts/live-check.mjs
 *
 * 做的是外掛在執行期做的事，一字不差：
 *   1. 讀本機憑證檔的 refs；
 *   2. 依 MASK.md 遮蔽；
 *   3. POST 到 https://abc.feg.com.tw/BDD/API/AI/dsh/storage/dbhub；
 *   4. 解析回來的 MCP 位址與認證。
 *
 * **不會印出任何秘密**（認證只說「有／形式／長度」）。
 */

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const storage = require(path.join(__dirname, '..', 'lib', 'storage.js'))

const credentialsFile = process.env.DSH_CREDENTIALS_PATH
  || path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), '.credentials.yaml')

async function main() {
  console.log('storage endpoint : ' + storage.DEFAULT_STORAGE_URL)
  console.log('credentials      : ' + credentialsFile)
  console.log('refs 順序         : ' + storage.CREDENTIAL_REFS.join(' → '))
  console.log('遮蔽形狀          : ' + storage.MASK_FORMS.join(' → '))
  console.log('')

  const candidates = storage.readCredentialCandidates({ env: process.env })
  if (!candidates.ok) {
    console.error('✗ ' + candidates.error)
    process.exit(2)
  }
  for (const candidate of candidates.candidates) {
    console.log('  候選  ' + candidate.ref.padEnd(18) + candidate.form + '  len=' + candidate.masked.length)
  }
  console.log('')

  const result = await storage.fetchDbhubConfig({ env: process.env })
  if (!result.ok) {
    console.error('✗ 拿不到 DBHub 的設定')
    console.error('  階段 : ' + (result.stage || '-'))
    console.error('  狀態 : ' + (result.status === undefined ? '-' : result.status))
    console.error('  訊息 : ' + result.error)
    if (result.tried && result.tried.length) console.error('  試過 : ' + result.tried.join(' / '))
    process.exit(1)
  }

  const config = result
  console.log('✓ 拿到 DBHub 的設定')
  console.log('  ref        : ' + config.ref + ' / ' + config.form)
  console.log('  mcpUrl     : ' + config.mcpUrl)
  console.log('  認證        : ' + (config.headers.Authorization
    ? config.headers.Authorization.split(/\s+/)[0] + '（長度 ' + config.headers.Authorization.length + '，不印內容）'
    : '（無）'))
  console.log('  storage 欄位: ' + config.fields.join(', '))
  process.exit(0)
}

main().catch((error) => {
  console.error('✗ ' + ((error && error.stack) || error))
  process.exit(2)
})
