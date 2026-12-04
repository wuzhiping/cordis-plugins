// dsh-kestra — 瀏覽器半邊（智動編排面板）
//
// 載入方式：dsh-client-modules 用 classic script（document.createElement('script')）
// 載入這個檔案，所以：
//   - 不能寫 `export` / `module.exports`（這裡沒有 ESM，也不需要 CommonJS）
//   - 註冊方式是結尾的 `window.__ModuleLoader__.load({ id, factory })`
//   - 樣式一律用內聯 style（不注入 <style>），少一個會壞的環節
window.__ModuleLoader__.load({
  id: 'dsh-kestra',
  factory(require) {
    const React = require('react')
    const e = React.createElement

    // ---- 多語系 ---------------------------------------------------------
    // zh-TW 手寫繁體（不用逐字轉換，用詞比較準）；zh 簡體；en 英文；
    // 其他語系（ja/es/fr/de/ru/pt）落到 en。
    const LOCALE = {
      en: {
        title: 'Kestra', executions: '24h executions', successRate: 'Success rate',
        failed: 'Failed', running: 'Running', pending: 'Pending', allTime: 'All-time',
        activeFlows: 'Active flows', flows: 'Flows', rate: 'Rate', avg: 'Avg',
        p50: 'P50', p95: 'P95', states: 'State distribution', hourly: 'Hourly executions',
        byNamespace: 'By namespace', topFlows: 'Top flows', namespace: 'Namespace',
        total: 'Total', success: 'Success', lastRun: 'Last run', loading: 'Loading statistics…',
        refresh: 'Refresh', refreshing: 'Refreshing…', generated: 'Generated at', cached: 'cached',
        noData: 'No data', noExecutions: 'No executions in the window',
        errorTitle: 'Cannot load Kestra statistics', stage: 'Stage', tried: 'Tried',
        version: 'Version', dataWindow: 'Window', fetched: 'Fetched', perMinute: '/min',
        unitHour: 'h', okay: 'Success', bad: 'Failed', run: 'Running', pend: 'Pending', other: 'Other',
      },
      zh: {
        title: '智动编排', executions: '24 小时执行', successRate: '成功率',
        failed: '失败', running: '进行中', pending: '待处理', allTime: '累计执行',
        activeFlows: '活跃 Flow', flows: 'Flow 总数', rate: '执行速率', avg: '平均耗时',
        p50: 'P50 耗时', p95: 'P95 耗时', states: '状态分布', hourly: '每小时执行趋势',
        byNamespace: '按命名空间', topFlows: 'Top Flows', namespace: '命名空间',
        total: '总数', success: '成功', lastRun: '最后执行', loading: '正在取得统计…',
        refresh: '重新整理', refreshing: '重新整理中…', generated: '生成于', cached: '缓存',
        noData: '没有资料', noExecutions: '视窗内没有执行',
        errorTitle: '拿不到 Kestra 的统计', stage: '阶段', tried: '试过',
        version: '版本', dataWindow: '资料视窗', fetched: '抓到的执行', perMinute: '次/分',
        unitHour: '小时', okay: '成功', bad: '失败', run: '进行中', pend: '待处理', other: '其它',
      },
      'zh-TW': {
        title: '智動編排', executions: '24 小時執行', successRate: '成功率',
        failed: '失敗', running: '進行中', pending: '待處理', allTime: '累計執行',
        activeFlows: '活躍 Flow', flows: 'Flow 總數', rate: '執行速率', avg: '平均耗時',
        p50: 'P50 耗時', p95: 'P95 耗時', states: '狀態分佈', hourly: '每小時執行趨勢',
        byNamespace: '按命名空間', topFlows: 'Top Flows', namespace: '命名空間',
        total: '總數', success: '成功', lastRun: '最後執行', loading: '正在取得統計…',
        refresh: '重新整理', refreshing: '重新整理中…', generated: '生成於', cached: '快取',
        noData: '沒有資料', noExecutions: '視窗內沒有執行',
        errorTitle: '拿不到 Kestra 的統計', stage: '階段', tried: '試過',
        version: '版本', dataWindow: '資料視窗', fetched: '抓到的執行', perMinute: '次/分',
        unitHour: '小時', okay: '成功', bad: '失敗', run: '進行中', pend: '待處理', other: '其它',
      },
    }

    const subscribers = []

    function notifyLocaleChanged() {
      for (let i = 0; i < subscribers.length; i += 1) {
        try { subscribers[i]() } catch (error) { /* 個別訂閱者壞掉不影響其他人 */ }
      }
    }

    /** 自己解析語系（不走 locale.bind，理由見 README）。 */
    function pickLanguage(service) {
      let active = ''
      try {
        const snapshot = service && typeof service.getSnapshot === 'function' ? service.getSnapshot() : null
        if (snapshot && snapshot.active) active = snapshot.active
      } catch (error) { /* 讀不到就退回瀏覽器語言 */ }
      if (!active && typeof navigator !== 'undefined' && navigator.language) active = navigator.language
      const lower = String(active).toLowerCase()
      if (lower === 'zh-tw' || lower.indexOf('zh-hant') === 0) return 'zh-TW'
      if (lower === 'zh' || lower.indexOf('zh-cn') === 0 || lower.indexOf('zh-hans') === 0) return 'zh'
      return 'en'
    }

    function makeTranslator(getLocale) {
      return function t(key) {
        const language = pickLanguage(typeof getLocale === 'function' ? getLocale() : getLocale)
        const table = LOCALE[language] || LOCALE.en
        if (table[key] !== undefined) return table[key]
        return LOCALE.en[key] !== undefined ? LOCALE.en[key] : key
      }
    }

    // ---- 格式化 ---------------------------------------------------------
    function num(value) {
      return value === null || value === undefined ? '' : Number(value).toLocaleString('en-US')
    }

    function pct(value, digits) {
      return value === null || value === undefined ? '' : (Number(value) * 100).toFixed(digits === undefined ? 2 : digits) + '%'
    }

    function secs(value, t) {
      if (value === null || value === undefined) return ''
      if (value < 1) return Math.round(value * 1000) + ' ms'
      if (value < 60) return value.toFixed(2) + ' s'
      return Math.floor(value / 60) + ' m ' + Math.round(value % 60) + ' s'
    }

    function when(value) {
      if (typeof value !== 'string' || value === '') return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return value
      const pad = (n) => String(n).padStart(2, '0')
      return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
        ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
    }

    // ---- 顏色（全部走 DSH 主題 token，跟隨明暗）-------------------------
    const COLOR = {
      text: 'var(--dsw-alias-label-primary)',
      text2: 'var(--dsw-alias-label-secondary)',
      text3: 'var(--dsw-alias-label-tertiary)',
      line: 'var(--dsw-alias-border-l1)',
      surface: 'var(--dsw-alias-bg-layer-1)',
      surface2: 'var(--dsw-alias-bg-layer-2)',
      ok: 'var(--dsw-alias-state-success-primary)',
      warn: 'var(--dsw-alias-state-warn-primary)',
      err: 'var(--dsw-alias-state-error-primary)',
      brand: 'var(--dsw-alias-brand-primary)',
    }

    // ---- 圖形 -----------------------------------------------------------
    function Glyph(props) {
      const size = (props && props.size) || 18
      const active = !!(props && props.active)
      return e(
        'span',
        { style: { display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: active ? 1 : 0.78 } },
        e(
          'svg',
          {
            width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
            stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round',
            strokeLinejoin: 'round', 'aria-hidden': 'true',
          },
          e('rect', { x: 2, y: 2, width: 5, height: 5, rx: 1 }),
          e('rect', { x: 9, y: 2, width: 5, height: 9, rx: 1 }),
          e('rect', { x: 2, y: 9, width: 5, height: 5, rx: 1 }),
        ),
      )
    }

    // ---- 面板 -----------------------------------------------------------
    function makePanel(t) {
      const panelStyle = {
        border: '1px solid ' + COLOR.line,
        borderRadius: '12px',
        background: COLOR.surface,
        padding: '14px 16px',
        marginTop: '14px',
      }
      const titleStyle = {
        display: 'flex', alignItems: 'center', gap: '8px',
        margin: '0 0 12px', fontSize: '14px', fontWeight: 650, color: COLOR.text,
      }
      const accentStyle = {
        width: '7px', height: '15px', borderRadius: '4px',
        background: COLOR.brand, display: 'inline-block', flex: 'none',
      }
      const noteStyle = { margin: '10px 0 0', fontSize: '11.5px', lineHeight: '17px', color: COLOR.text2 }
      const emptyStyle = { color: COLOR.text3, fontSize: '12.5px', margin: 0 }

      function PanelTitle({ children }) {
        return e('h3', { style: titleStyle }, e('i', { style: accentStyle }), children)
      }

      function StatCard({ label, value, sub, kind }) {
        const accent = kind === 'err' ? COLOR.err : kind === 'warn' ? COLOR.warn : COLOR.ok
        return e(
          'div',
          {
            style: {
              position: 'relative', overflow: 'hidden',
              border: '1px solid ' + COLOR.line, borderRadius: '12px',
              background: COLOR.surface, padding: '12px 14px 12px 17px',
            },
          },
          e('span', { style: { position: 'absolute', inset: '0 auto 0 0', width: '4px', background: accent } }),
          e('span', { style: { display: 'block', fontSize: '11.5px', color: COLOR.text2 } }, label),
          e('span', {
            style: {
              display: 'block', fontSize: '24px', lineHeight: '29px', marginTop: '3px',
              fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: COLOR.text,
            },
          }, value),
          sub ? e('span', { style: { display: 'block', marginTop: '2px', fontSize: '11px', color: COLOR.text3 } }, sub) : null,
        )
      }

      function Kv({ rows }) {
        const visible = (rows || []).filter((row) => row[1] !== null && row[1] !== undefined && row[1] !== '')
        if (!visible.length) return null
        return e(
          'dl',
          { style: { display: 'grid', gridTemplateColumns: 'auto auto', gap: '5px 16px', margin: 0, fontSize: '12.5px' } },
          visible.map((row, index) => e(
            React.Fragment,
            { key: 'kv' + index },
            e('dt', { style: { color: COLOR.text2 } }, row[0]),
            e('dd', { style: { margin: 0, fontWeight: 600, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: COLOR.text } }, row[1]),
          )),
        )
      }

      function Distribution({ counters }) {
        const parts = [
          ['ok', counters.success || 0, t('okay'), COLOR.ok],
          ['bad', counters.failed || 0, t('bad'), COLOR.err],
          ['run', counters.running || 0, t('run'), COLOR.brand],
          ['pend', counters.pending || 0, t('pend'), COLOR.warn],
          ['other', (counters.other || 0) + (counters.paused || 0), t('other'), COLOR.text3],
        ]
        const total = counters.total || 0
        return e(
          'div',
          null,
          e('div', {
            style: {
              display: 'flex', height: '15px', borderRadius: '8px',
              overflow: 'hidden', background: COLOR.surface2, marginBottom: '9px',
            },
          }, parts.map((part, index) => (part[1] && total
            ? e('i', { key: 'seg' + index, style: { display: 'block', height: '100%', width: (part[1] / total * 100) + '%', background: part[3] } })
            : null))),
          e('div', { style: { display: 'flex', gap: '14px', flexWrap: 'wrap', fontSize: '11.5px', color: COLOR.text2 } },
            parts.map((part, index) => e('span', { key: 'lg' + index },
              e('i', {
                style: {
                  display: 'inline-block', width: '9px', height: '9px', borderRadius: '3px',
                  marginRight: '5px', background: part[3], opacity: part[1] ? 1 : 0.3,
                },
              }),
              part[2] + ' ' + num(part[1])))),
        )
      }

      function Donut({ ratio, center }) {
        const percent = (ratio === null || ratio === undefined ? 0 : ratio) * 100
        return e(
          'div',
          {
            style: {
              position: 'relative', width: '112px', height: '112px', borderRadius: '50%', flex: 'none',
              background: 'conic-gradient(' + COLOR.ok + ' 0 ' + percent + '%, ' + COLOR.err + ' ' + percent + '% 100%)',
            },
          },
          e('div', {
            style: { position: 'absolute', inset: '13px', borderRadius: '50%', background: COLOR.surface },
          }),
          e('em', {
            style: {
              position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontStyle: 'normal', fontWeight: 700, fontSize: '19px', fontVariantNumeric: 'tabular-nums', color: COLOR.text,
            },
          }, center),
        )
      }

      function Hourly({ buckets }) {
        const max = (buckets || []).reduce((acc, bucket) => Math.max(acc, bucket.total || 0), 0)
        return e(
          'div',
          { style: { display: 'flex', alignItems: 'flex-end', gap: '3px', height: '140px', padding: '6px 2px 4px' } },
          (buckets || []).map((bucket, index) => {
            const height = max > 0 ? ((bucket.total || 0) / max * 100) : 0
            const total = bucket.total || 1
            return e(
              'div',
              {
                key: 'h' + index,
                title: bucket.bucket + ': ' + num(bucket.total),
                style: { flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', gap: '3px', height: '100%' },
              },
              e('div', { style: { width: '100%', maxWidth: '22px', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', height: height + '%' } },
                bucket.failed ? e('div', { style: { width: '100%', height: (bucket.failed / total * 100) + '%', background: COLOR.err } }) : null,
                bucket.success ? e('div', { style: { width: '100%', height: (bucket.success / total * 100) + '%', background: COLOR.ok } }) : null,
                (bucket.other || 0) ? e('div', { style: { width: '100%', height: (bucket.other / total * 100) + '%', background: COLOR.text3, opacity: 0.55 } }) : null),
              e('span', { style: { fontSize: '9.5px', color: COLOR.text3, whiteSpace: 'nowrap' } }, (bucket.bucket || '').slice(0, 5)),
            )
          }),
        )
      }

      function Table({ headers, rows }) {
        const headStyle = {
          textAlign: 'left', padding: '8px 10px', color: COLOR.text2, fontWeight: 600,
          borderBottom: '1px solid ' + COLOR.line, whiteSpace: 'nowrap',
        }

        function cellStyle(cellIndex) {
          return {
            padding: '8px 10px', whiteSpace: 'nowrap', color: COLOR.text,
            textAlign: cellIndex === 0 ? 'left' : 'right',
            fontVariantNumeric: 'tabular-nums',
            fontFamily: cellIndex === 0 ? 'ui-monospace, Menlo, Consolas, monospace' : 'inherit',
          }
        }

        const headRow = e('tr', null, (headers || []).map((head, index) => e('th', { key: 'h' + index, style: headStyle }, head)))
        const bodyRows = (rows || []).map((row, rowIndex) => {
          const cells = row.map((cell, cellIndex) => e('td', { key: 'c' + cellIndex, style: cellStyle(cellIndex) }, cell))
          return e('tr', { key: 'r' + rowIndex }, cells)
        })

        return e(
          'div',
          { style: { maxHeight: '300px', overflow: 'auto', border: '1px solid ' + COLOR.line, borderRadius: '10px' } },
          e(
            'table',
            { style: { width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '12.5px' } },
            e('thead', null, headRow),
            e('tbody', null, bodyRows),
          ),
        )
      }

      return function Panel() {
        const dataState = React.useState(null)
        const payload = dataState[0]
        const setPayload = dataState[1]
        const busyState = React.useState(false)
        const busy = busyState[0]
        const setBusy = busyState[1]
        const tickState = React.useState(0)
        const tick = tickState[0]

        React.useEffect(() => {
          const fn = () => tickState[1]((value) => value + 1)
          subscribers.push(fn)
          return () => {
            const at = subscribers.indexOf(fn)
            if (at >= 0) subscribers.splice(at, 1)
          }
        }, [])

        const load = React.useCallback(() => {
          return fetch('/plugins/dsh-kestra/dashboard', { headers: { accept: 'application/json' } })
            .then((res) => res.json())
            .catch((error) => ({ ok: false, stage: 'request', error: String((error && error.message) || error) }))
        }, [])

        React.useEffect(() => {
          let alive = true
          load().then((next) => { if (alive) setPayload(next) })
          const timer = setInterval(() => { load().then((next) => { if (alive) setPayload(next) }) }, 5 * 60 * 1000)
          return () => { alive = false; clearInterval(timer) }
        }, [])

        function onRefresh() {
          setBusy(true)
          load().then((next) => { setPayload(next); setBusy(false) })
        }

        const wrapper = { padding: '22px', fontFamily: 'inherit', fontSize: '14px', lineHeight: '20px', color: COLOR.text }
        const header = e(
          'header',
          { style: { marginBottom: '16px', paddingBottom: '12px', borderBottom: '1px solid ' + COLOR.line } },
          e('h2', { style: { margin: 0, fontSize: '20px', lineHeight: '26px', fontWeight: 650, color: COLOR.text } }, t('title')),
          e('p', { style: { margin: '3px 0 0', fontSize: '12.5px', color: COLOR.text2, display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
            e('span', null, t('hourly') ? '' : ''),
            payload && payload.generated_at ? e('span', null, t('generated') + ' ' + when(payload.generated_at) + (payload.cached ? ' (' + t('cached') + ')' : '')) : null,
            e('button', {
              type: 'button',
              disabled: busy,
              onClick: onRefresh,
              style: {
                border: '1px solid ' + COLOR.line, borderRadius: '8px', background: COLOR.surface2,
                color: COLOR.text, cursor: busy ? 'not-allowed' : 'pointer',
                font: 'inherit', fontSize: '12px', padding: '5px 11px', opacity: busy ? 0.5 : 1,
              },
            }, busy ? t('refreshing') : t('refresh'))),
        )

        if (!payload) {
          return e('div', { style: wrapper, 'data-tick': String(tick) },
            header, e('p', { style: { ...emptyStyle, ...noteStyle } }, t('loading')))
        }

        if (payload.ok !== true) {
          return e('div', { style: wrapper, 'data-tick': String(tick) },
            header,
            e('div', { style: panelStyle },
              e(PanelTitle, null, t('errorTitle')),
              e('p', { style: { ...noteStyle, color: COLOR.err, whiteSpace: 'pre-wrap' } },
                (payload.stage ? t('stage') + ': ' + payload.stage : '') +
                (payload.error ? '\n' + payload.error : '') +
                (payload.tried && payload.tried.length ? '\n' + t('tried') + ': ' + payload.tried.join(' / ') : ''))),
          )
        }

        const backend = payload.backend || {}
        const executions = backend.executions || {}
        const win = executions.window || {}
        const all = executions.all_time || {}
        const summary = backend.summary || {}
        const flows = backend.flows || {}
        const instance = backend.instance || {}
        const byNamespace = backend.by_namespace || {}

        // 取不到的欄位整張卡不畫（值為 null/undefined 就略過）。
        const cards = [
          { label: t('executions'), raw: win.total, sub: t('dataWindow') + ' ' + ((backend.window && backend.window.hours) || 24) + t('unitHour') },
          { label: t('successRate'), raw: win.success_ratio, render: (v) => pct(v, 1), kind: win.failed ? 'warn' : 'ok' },
          { label: t('failed'), raw: win.failed, kind: win.failed ? 'err' : 'ok' },
          { label: t('running'), raw: win.running },
          { label: t('pending'), raw: win.pending },
          { label: t('allTime'), raw: all.total },
          { label: t('activeFlows'), raw: summary.active_flows },
          { label: t('flows'), raw: flows.total },
          { label: t('rate'), raw: summary.rate_per_minute, render: (v) => Number(v).toFixed(2) + ' ' + t('perMinute') },
          { label: t('avg'), raw: summary.avg_duration_s, render: (v) => secs(v, t) },
          { label: t('p50'), raw: summary.p50_duration_s, render: (v) => secs(v, t) },
          { label: t('p95'), raw: summary.p95_duration_s, render: (v) => secs(v, t) },
        ].filter((card) => card.raw !== null && card.raw !== undefined)

        const namespaceRows = Object.keys(byNamespace).map((namespace) => {
          const counters = byNamespace[namespace]
          return [namespace, num(counters.total), num(counters.success), num(counters.failed), pct(counters.success_ratio)]
        })

        const flowRows = (backend.top_flows || []).map((flow) => [
          flow.namespace + '.' + flow.flow_id,
          num(flow.total), num(flow.failed), pct(flow.success_ratio), when(flow.last_run),
        ])

        return e(
          'div',
          { style: wrapper, 'data-tick': String(tick) },
          header,

          e('div', {
            style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(172px, 1fr))', gap: '12px' },
          }, cards.map((card, index) => e(StatCard, {
            key: 'c' + index,
            label: card.label,
            value: card.render ? card.render(card.raw) : num(card.raw),
            sub: card.sub,
            kind: card.kind,
          }))),

          e('div', {
            style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '14px' },
          },
            e('div', { style: panelStyle },
              e(PanelTitle, null, t('states')),
              e('div', { style: { display: 'flex', gap: '20px', alignItems: 'center', flexWrap: 'wrap' } },
                e(Donut, { ratio: win.success_ratio, center: pct(win.success_ratio, 1) }),
                e(Kv, {
                  rows: [
                    [t('executions'), num(win.total)],
                    [t('success'), num(win.success)],
                    [t('failed'), num(win.failed)],
                    [t('version'), instance.version || null],
                  ],
                }))),
            e('div', { style: panelStyle },
              e(PanelTitle, null, t('states')),
              e(Distribution, { counters: win }),
              e(Kv, {
                rows: [
                  [t('namespace'), (backend.namespaces || []).join(', ') || null],
                  [t('dataWindow'), ((backend.window && backend.window.hours) || 24) + ' ' + t('unitHour')],
                  [t('fetched'), backend.window && backend.window.executions_fetched !== null && backend.window.executions_fetched !== undefined
                    ? num(backend.window.executions_fetched) + ' / ' + num(backend.window.executions_total) : null],
                ],
              }))),

          e('div', { style: panelStyle },
            e(PanelTitle, null, t('hourly')),
            (backend.hourly && backend.hourly.length) ? e(Hourly, { buckets: backend.hourly }) : e('p', { style: emptyStyle }, t('noData'))),

          e('div', { style: panelStyle },
            e(PanelTitle, null, t('byNamespace')),
            namespaceRows.length
              ? e(Table, { headers: [t('namespace'), t('total'), t('success'), t('failed'), t('successRate')], rows: namespaceRows })
              : e('p', { style: emptyStyle }, t('noExecutions'))),

          e('div', { style: panelStyle },
            e(PanelTitle, null, t('topFlows')),
            flowRows.length
              ? e(Table, { headers: ['Flow', t('total'), t('failed'), t('successRate'), t('lastRun')], rows: flowRows })
              : e('p', { style: emptyStyle }, t('noExecutions'))),
        )
      }
    }

    return {
      // `locale` 故意不列在 inject：宣告尚未 active 的相依會讓整個外掛 park
      // （連側欄條目都不會註冊）。它用 ctx.inject() 延遲解析。
      inject: ['slots'],
      apply(ctx) {
        const services = { locale: undefined }
        const t = makeTranslator(() => services.locale)
        const Panel = makePanel(t)

        // 註冊永遠最先做：這是「外掛活著」的唯一可見證據。
        try {
          ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
            // order 用很大的正數：側欄其他條目是 0/10/30/50/60，所以排在最後面。
            { name: 'sidebar.panellist', id: 'kestra', order: 100000, label: () => t('title') },
            (iconProps) => e(Glyph, iconProps),
          ))
        } catch (error) {
          console.error('[dsh-kestra] 側欄註冊失敗', error)
        }

        try {
          ctx.slots.inject('main', () => ctx.slots.register(
            { name: 'main', key: 'kestra' },
            () => e(Panel),
          ))
        } catch (error) {
          console.error('[dsh-kestra] 主面板註冊失敗', error)
        }

        // 選配：locale（字典 + 語言切換通知），失敗只影響翻譯。
        try {
          if (typeof ctx.inject === 'function') {
            ctx.inject(['locale'], (scope) => {
              try {
                services.locale = scope && scope.locale
                if (!services.locale) return () => {}
                try {
                  services.locale.register('dshKestra', LOCALE)
                } catch (error) { /* 重複註冊（HMR）忽略 */ }
                notifyLocaleChanged()
                const unsubscribe = typeof services.locale.subscribe === 'function'
                  ? services.locale.subscribe(notifyLocaleChanged)
                  : null
                return () => {
                  if (unsubscribe) unsubscribe()
                  services.locale = undefined
                }
              } catch (error) {
                console.error('[dsh-kestra] locale 初始化失敗（面板仍可用）', error)
                return () => {}
              }
            })
          }
        } catch (error) {
          console.error('[dsh-kestra] 無法延遲解析 locale', error)
        }
      },
    }
  },
})
