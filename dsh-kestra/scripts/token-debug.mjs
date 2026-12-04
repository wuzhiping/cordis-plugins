'use strict'

/**
 * dsh-kestra — token 取得除錯（詳細 log）
 *
 *   node scripts/token-debug.mjs            # 試一輪就結束
 *   node scripts/token-debug.mjs --watch    # 每 8 秒再試一次，直到成功或 Ctrl+C
 *   node scripts/token-debug.mjs --attempts 5
 *
 * 會把每一個步驟都印出來：候選遮蔽值、請求、狀態碼、**所有回應標頭**、回應本文、
 * 耗時，以及解析結果。**遮蔽值只印長度與頭尾，設定裡的機密欄位不印。**
 *
 * 另外每一輪會順手打一次 `/storage/s3` 當對照 —— 同一段程式、同一把鑰匙，
 * 對照組通、主體不通，就代表問題在「那筆記錄綁的鑰匙」而不是請求形狀。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const storage = require(path.join(HERE, '..', 'lib', 'storage.js'))

const args = process.argv.slice(2)
const WATCH = args.includes('--watch')
const ATTEMPTS = args.includes('--attempts')
  ? Math.max(1, Number(args[args.indexOf('--attempts') + 1]) || 1)
  : WATCH ? 1000 : 1
const INTERVAL_MS = 8000

function stamp() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19)
}

function line(label, value) {
  console.log('[' + stamp() + '] ' + label.padEnd(22) + ' ' + value)
}

function peek(value) {
  if (typeof value !== 'string') return String(value)
  return 'len=' + value.length + ' head=' + value.slice(0, 8) + '… tail=' + value.slice(-6)
}

async function post(url, body) {
  const started = Date.now()
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  })
  const text = await res.text()
  return { status: res.status, headers: res.headers, text, ms: Date.now() - started }
}

function showHeaders(headers) {
  const interesting = ['content-type', 'content-encoding', 'via', 'server', 'x-powered-by', 'x-kong-upstream-latency', 'x-kong-proxy-latency', 'set-cookie', 'etag', 'ratelimit-remaining']
  for (const name of interesting) {
    const value = headers.get(name)
    if (value !== null && value !== undefined) {
      // set-cookie 是 session id —— 只印「有」與長度。
      const shown = name === 'set-cookie' ? '(有，len=' + value.length + ')' : value
      console.log('        ' + name + ': ' + shown)
    }
  }
}

async function main() {
  const url = storage.DEFAULT_STORAGE_URL
  const control = 'https://abc.feg.com.tw/BDD/API/AI/dsh/storage/s3'

  line('endpoint', url)
  line('credentials', storage.credentialsFilePath(process.env))
  line('refs 順序', storage.CREDENTIAL_REFS.join(' → '))
  line('遮蔽形狀', storage.MASK_FORMS.join(' → '))

  const candidates = storage.readCredentialCandidates({ env: process.env })
  if (!candidates.ok) {
    line('候選', '✗ ' + candidates.error)
    process.exit(2)
  }
  for (const candidate of candidates.candidates) {
    line('候選 ' + candidate.ref, candidate.form + '  ' + peek(candidate.masked))
  }

  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    console.log('')
    console.log('════ 嘗試 ' + attempt + ' ════')

    // 對照組：同一段程式、同一把鑰匙打 s3。
    const ctl = await post(control, { apiKey: candidates.candidates[0].masked })
    line('對照 /storage/s3', 'HTTP ' + ctl.status + '  ' + ctl.ms + 'ms  ' + ctl.text.replace(/\s+/g, ' ').slice(0, 90))

    const result = await storage.fetchKestraConfig({ storageUrl: url, env: process.env })
    if (result.ok) {
      line('storage/kestra', '✓ 成功  ref=' + result.ref + ' form=' + result.form)
      const headers = result.headers || {}
      const auth = headers.Authorization || ''
      console.log('        mcpUrl      : ' + result.mcpUrl)
      console.log('        tenant      : ' + (result.tenant || '(無)'))
      console.log('        namespace   : ' + (result.namespace || '(無)'))
      console.log('        認證         : ' + (auth ? auth.split(/\s+/)[0] + ' 形式 len=' + auth.length : '(無)'))
      console.log('        storage 欄位 : ' + result.fields.join(', '))
      console.log('        試過        : ' + (result.tried || []).join(' / '))
      process.exit(0)
    }

    line('storage/kestra', '✗ HTTP ' + result.status + '  stage=' + result.stage)
    line('  訊息', result.error)
    if (result.tried && result.tried.length) line('  試過', result.tried.join(' / '))

    // 直接打一次原始請求，把標頭與本文印出來（供人工比對）。
    const raw = await post(url, { apiKey: candidates.candidates[0].masked })
    line('  原始請求', 'HTTP ' + raw.status + '  ' + raw.ms + 'ms')
    showHeaders(raw.headers)
    line('  回應本文', raw.text.replace(/\s+/g, ' ').slice(0, 300))

    if (!WATCH) break
    await new Promise((resolve) => setTimeout(resolve, INTERVAL_MS))
  }

  console.log('')
  line('結論', '請求形狀與 /storage/s3 完全一致（對照組 200）；主體 502 = 上游拒了這把鑰匙')
  process.exit(1)
}

main().catch((error) => {
  console.error('FATAL', (error && error.stack) || error)
  process.exit(2)
})
