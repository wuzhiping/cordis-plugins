'use strict'

/**
 * dsh-kestra — 第二步的實測腳本：取得 Kestra 的 JSON token。
 *
 *   node scripts/live-check.mjs
 *
 * 做的是外掛在執行期做的事，一字不差：
 *   1. 讀本機 `refs.<NAME>`（KESTRA_API_KEY → AIFE_API_KEY → FEG_API_KEY →
 *      DEEPSEEK_API_KEY）
 *   2. 依 MASK.md 遮蔽（71 字元形；不通再試 67 字元形）
 *   3. POST `https://abc.feg.com.tw/BDD/API/AI/dsh/storage/kestra`，body
 *      `{apiKey: "<masked>"}`
 *   4. 把回來的 JSON 收成 Kestra 的連線設定
 *
 * **秘密不進輸出**：遮蔽值只印長度與頭尾，設定裡的帳密/token 只印「有/沒有」
 * 與主機名。
 *
 * 結束碼：0 = 拿到設定；1 = 拿不到（上游拒絕或欄位不認）；2 = 環境不對。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const { createRequire } = await import('node:module')
const require = createRequire(import.meta.url)
const storage = require(path.join(HERE, '..', 'lib', 'storage.js'))

/** 遮蔽值只印形狀，不印內容。 */
function peekMasked(value) {
  if (typeof value !== 'string') return '(不是字串)'
  return `len=${value.length} head=${value.slice(0, 6)}… tail=${value.slice(-4)}`
}

function maskConfig(config) {
  const headers = config.headers || {}
  const auth = headers.Authorization || ''
  return {
    url: config.url,
    mcpUrl: config.mcpUrl,
    tenant: config.tenant || null,
    namespace: config.namespace || null,
    credential_ref: config.ref,
    mask_form: config.form,
    auth_header: auth
      ? `有（${auth.split(/\s+/)[0]} 形式，len=${auth.length}）`
      : '無',
    storage_fields: config.fields,
  }
}

async function main() {
  const url = process.argv[2] || storage.DEFAULT_STORAGE_URL
  console.log('storage endpoint : ' + url)
  console.log('credentials      : ' + storage.credentialsFilePath(process.env))
  console.log('refs 順序        : ' + storage.CREDENTIAL_REFS.join(' → '))
  console.log('遮蔽形狀          : ' + storage.MASK_FORMS.join(' → '))
  console.log('')

  const candidates = storage.readCredentialCandidates({ env: process.env })
  if (!candidates.ok) {
    console.error('✗ ' + candidates.error)
    process.exit(2)
  }
  for (const candidate of candidates.candidates) {
    console.log('  候選  ' + candidate.ref.padEnd(18) + candidate.form.padEnd(8) + peekMasked(candidate.masked))
  }
  console.log('')

  const result = await storage.fetchKestraConfig({ storageUrl: url, env: process.env })

  if (!result.ok) {
    console.error('✗ 拿不到 Kestra 的設定')
    console.error('  階段  : ' + (result.stage || '?'))
    console.error('  狀態  : ' + (result.status === undefined ? '-' : result.status))
    console.error('  訊息  : ' + result.error)
    if (Array.isArray(result.tried) && result.tried.length) {
      console.error('  試過  : ' + result.tried.join(' / '))
    }
    console.error('')
    console.error('  對照：同一段程式對 /storage/s3 是通的（200），所以請求形狀沒錯，')
    console.error('        問題在 kestra 這筆 storage 記錄綁的金鑰不是本機這幾把。')
    process.exit(1)
  }

  console.log('✓ 拿到 Kestra 的設定')
  console.log(JSON.stringify(maskConfig(result), null, 2))
  process.exit(0)
}

main().catch((error) => {
  console.error('✗ ' + ((error && error.stack) || error))
  process.exit(2)
})
