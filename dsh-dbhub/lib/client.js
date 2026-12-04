// dsh-dbhub — 瀏覽器半邊（DBHub 面板）
//
// 載入方式：dsh-client-modules 用 classic script（document.createElement('script')）
// 載入這個檔案，所以：
//   - 不能寫 `export` / `module.exports`（瀏覽器裡的 module 是唯讀的，嚴格模式下
//     賦值會讓整支腳本中斷，外掛就永遠不會註冊）
//   - 註冊方式是結尾的 `window.__ModuleLoader__.load({ id, factory })`
//   - 動畫用的 @keyframes 放在元件樹裡的一個 <style>，隨元件卸載而移除
//
// 內容：**只顯示統計**（資料物件數量、類型分佈、資料表清單、排行）。
// 連線細節（端點、主機、工具）留在 API 與「複製設定」裡，不擺在面板上 ——
// 面板是給人看的統計，不是給人看的拓撲。
window.__ModuleLoader__.load({
  id: 'dsh-dbhub',
  factory(require) {
    const React = require('react')
    const e = React.createElement

    // =====================================================================
    // 按鈕圖標（按鈕盡量用圖標，文字放 title／aria-label）
    // =====================================================================
    function IconRefresh({ spin }) {
      return e(
        'svg',
        {
          width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true',
          style: { animation: spin ? 'dshk-spin .8s linear infinite' : 'none', display: 'block' },
        },
        e('path', { d: 'M13.3 8a5.3 5.3 0 1 1-1.55-3.75' }),
        e('path', { d: 'M13.3 2.6V5.2h-2.6' }),
      )
    }

    function IconCopy() {
      return e(
        'svg',
        {
          width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true', style: { display: 'block' },
        },
        e('rect', { x: 5.6, y: 5.6, width: 7.9, height: 7.9, rx: 1.7 }),
        e('path', { d: 'M10.4 3.6H4.6a1 1 0 0 0-1 1v5.8' }),
      )
    }

    function IconCheck() {
      return e(
        'svg',
        {
          width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true', style: { display: 'block' },
        },
        e('path', { d: 'M3 8.4 6.3 11.6 13 4.9' }),
      )
    }

    function IconClose() {
      return e(
        'svg',
        {
          width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round',
          'aria-hidden': 'true', style: { display: 'block' },
        },
        e('path', { d: 'M4 4l8 8M12 4l-8 8' }),
      )
    }

    function IconDatabase() {
      return e(
        'svg',
        {
          width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true', style: { display: 'block' },
        },
        e('ellipse', { cx: 8, cy: 4, rx: 5.2, ry: 2.1 }),
        e('path', { d: 'M2.8 4v8c0 1.2 2.3 2.1 5.2 2.1s5.2-.9 5.2-2.1V4' }),
        e('path', { d: 'M2.8 8c0 1.2 2.3 2.1 5.2 2.1s5.2-.9 5.2-2.1' }),
      )
    }

    /** 匯出路徑（唯一會把認證交給瀏覽器的一條，POST + 自訂標頭）。 */
    var EXPORT_ROUTE = '/plugins/dsh-dbhub/export'

    // =====================================================================
    // 多語系（zh-TW 手寫繁體 / zh 簡體 / en 英文）
    // =====================================================================
    const LOCALE = {
      en: {
        title: 'DBHub', subtitle: 'Database assets',
        loading: 'Loading statistics…', refresh: 'Refresh', refreshing: 'Refreshing…',
        copySettings: 'Copy settings', copied: 'Copied', copyFailed: 'Copy failed',
        generated: 'Updated', nextRefresh: 'Next refresh',
        connected: 'Connected', failed: 'Cannot load DBHub',
        stage: 'Stage', tried: 'Tried', noData: 'No data yet',
        objects: 'Data objects', ofTypes: 'across all types', schema: 'Schema', schemas: 'Schemas',
        tables: 'Tables', views: 'Views', columns: 'Columns', indexes: 'Indexes',
        functions: 'Functions', procedures: 'Procedures',
        columnsTotal: 'Columns (sum)', rowsTotal: 'Rows (sum)',
        byType: 'By type', tableList: 'Table list', tableName: 'Table', rows: 'Rows',
        comment: 'Comment', ranking: 'Ranking', mostRows: 'Most rows', mostColumns: 'Most columns',
        dbSize: 'Database size', emptyTables: 'Empty tables', commentCoverage: 'Comment coverage',
        lastAnalyze: 'Last analyzed', bySchema: 'By schema', mostSize: 'Largest by size',
        size: 'Size', ofTables: 'of all tables', ofSchema: 'in all schemas',
      },
      zh: {
        title: '数据资产', subtitle: '数据库资产',
        loading: '正在取得统计…', refresh: '重新整理', refreshing: '重新整理中…',
        copySettings: '复制设置', copied: '已复制', copyFailed: '复制失败',
        generated: '更新于', nextRefresh: '下次刷新',
        connected: '已连线', failed: '拿不到 DBHub',
        stage: '阶段', tried: '试过', noData: '暂无资料',
        objects: '数据对象', ofTypes: '涵盖所有类型', schema: 'schema', schemas: 'schema 数',
        tables: '资料表', views: '视图', columns: '栏位', indexes: '索引',
        functions: '函数', procedures: '预存程序',
        columnsTotal: '栏位总计', rowsTotal: '资料列总计',
        byType: '按类型', tableList: '资料表清单', tableName: '资料表', rows: '资料列',
        comment: '说明', ranking: '排行', mostRows: '资料列最多', mostColumns: '栏位最多',
        dbSize: '资料库大小', emptyTables: '空表', commentCoverage: '注释覆盖率',
        lastAnalyze: '最后统计', bySchema: '按 schema', mostSize: '体积最大',
        size: '大小', ofTables: '占全部资料表', ofSchema: '涵盖所有 schema',
      },
      'zh-TW': {
        title: '數據資產', subtitle: '資料庫資產',
        loading: '正在取得統計…', refresh: '重新整理', refreshing: '重新整理中…',
        copySettings: '複製設定', copied: '已複製', copyFailed: '複製失敗',
        generated: '更新於', nextRefresh: '下次刷新',
        connected: '已連線', failed: '拿不到 DBHub',
        stage: '階段', tried: '試過', noData: '尚無資料',
        objects: '資料物件', ofTypes: '涵蓋所有類型', schema: 'schema', schemas: 'schema 數',
        tables: '資料表', views: '視圖', columns: '欄位', indexes: '索引',
        functions: '函式', procedures: '預存程序',
        columnsTotal: '欄位總計', rowsTotal: '資料列總計',
        byType: '按類型', tableList: '資料表清單', tableName: '資料表', rows: '資料列',
        comment: '說明', ranking: '排行', mostRows: '資料列最多', mostColumns: '欄位最多',
        dbSize: '資料庫大小', emptyTables: '空表', commentCoverage: '註釋覆蓋率',
        lastAnalyze: '最後統計', bySchema: '按 schema', mostSize: '體積最大',
        size: '大小', ofTables: '占全部資料表', ofSchema: '涵蓋所有 schema',
      },
    }

    const subscribers = []

    function notifyLocaleChanged() {
      for (let i = 0; i < subscribers.length; i += 1) {
        try { subscribers[i]() } catch (error) { /* 個別訂閱者壞掉不影響其他人 */ }
      }
    }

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

    // =====================================================================
    // 動畫（隨元件卸載而移除）
    // =====================================================================
    const ANIMATION_CSS = [
      '@keyframes dshk-rise { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }',
      '@keyframes dshk-grow { from { transform: scaleY(.4); opacity: .4; } to { transform: scaleY(1); opacity: 1; } }',
      '@keyframes dshk-pulse { 0%,100% { opacity: 1; transform: scale(1); } 50% { opacity: .35; transform: scale(.82); } }',
      '@keyframes dshk-spin { to { transform: rotate(360deg); } }',
      '.dshk-metrics { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; }',
      '@media (max-width: 1400px) { .dshk-metrics { grid-template-columns: repeat(4, minmax(0, 1fr)); } }',
      '@media (max-width: 1080px) { .dshk-metrics { grid-template-columns: repeat(3, minmax(0, 1fr)); } }',
      '@media (max-width: 720px) { .dshk-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); } }',
      '@media (prefers-reduced-motion: reduce) {',
      '  .dshk-anim-rise, .dshk-anim-grow, .dshk-pulse-dot, .dshk-spin { animation: none !important; }',
      '}',
    ].join('\n')

    // =====================================================================
    // 色彩 —— 全部來自 DSH 主題 token，跟隨明暗主題
    // =====================================================================
    const COLOR = {
      base: 'var(--dsw-alias-bg-base)',
      surface: 'var(--dsw-alias-bg-layer-1)',
      surface2: 'var(--dsw-alias-bg-layer-2)',
      line: 'var(--dsw-alias-border-l1)',
      line2: 'var(--dsw-alias-border-l2)',
      brand: 'var(--dsw-alias-brand-primary)',
      text: 'var(--dsw-alias-label-primary)',
      text2: 'var(--dsw-alias-label-secondary)',
      text3: 'var(--dsw-alias-label-tertiary)',
      ok: 'var(--dsw-alias-state-success-primary)',
      warn: 'var(--dsw-alias-state-warn-primary)',
      err: 'var(--dsw-alias-state-error-primary)',
      idle: 'var(--dsw-alias-state-idle-primary)',
    }

    function tint(color, percent) {
      return 'color-mix(in oklab, ' + color + ' ' + percent + '%, transparent)'
    }

    function accentGradient(color) {
      return 'linear-gradient(180deg, ' + color + ' 0%, ' + tint(color, 62) + ' 100%)'
    }

    const ELLIPSIS = {
      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      minWidth: 0, display: 'block',
    }

    function iconButtonStyle(extra) {
      return Object.assign({
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        width: '28px', height: '28px', padding: 0, flex: 'none',
        border: '1px solid ' + COLOR.line2, borderRadius: '8px',
        background: COLOR.surface2, color: COLOR.text,
        cursor: 'pointer', font: 'inherit',
        transition: 'background .16s ease, color .16s ease, border-color .16s ease',
      }, extra || {})
    }

    function when(value) {
      if (typeof value !== 'string' || value === '') return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return value
      const pad = (n) => String(n).padStart(2, '0')
      return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
        ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds())
    }

    function countdown(seconds) {
      const total = Math.max(0, Math.min(300, Math.round(seconds)))
      return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0')
    }

    function useTicker(intervalMs) {
      const state = React.useState(Date.now())
      const now = state[0]
      React.useEffect(() => {
        const timer = setInterval(() => state[1](Date.now()), intervalMs || 1000)
        return () => clearInterval(timer)
      }, [intervalMs])
      return now
    }

    /** 千分位數字。 */
    function num(value) {
      if (value === null || value === undefined || value === '') return '-'
      const number = Number(value)
      if (!Number.isFinite(number)) return String(value)
      return number.toLocaleString('en-US')
    }

    /** 位元組 → 人看得懂的大小（KB / MB / GB）。 */
    function bytes(value) {
      if (value === null || value === undefined) return '-'
      const number = Number(value)
      if (!Number.isFinite(number)) return String(value)
      if (number < 1024) return Math.round(number) + ' B'
      if (number < 1024 * 1024) return (number / 1024).toFixed(1) + ' KB'
      if (number < 1024 * 1024 * 1024) return (number / 1024 / 1024).toFixed(1) + ' MB'
      return (number / 1024 / 1024 / 1024).toFixed(2) + ' GB'
    }

    /** 百分比（0~1 → 整數%）。 */
    function percent(value) {
      if (value === null || value === undefined) return '-'
      const number = Number(value)
      if (!Number.isFinite(number)) return String(value)
      return Math.round(number * 100) + '%'
    }

    /** 只到日期（統計時間不需要到秒）。 */
    function dayOf(value) {
      if (typeof value !== 'string' || value === '') return '-'
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return value
      const pad = (n) => String(n).padStart(2, '0')
      return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
    }

    /** 數字滾動（ease-out cubic）。非數值（例如「7.8 MB」「100%」「2026-12-01」）不做動畫。 */
    function useCountUp(target, duration) {
      // 只有真的數字才滾動；字串轉數字會變 NaN（顯示成 NaN 的坑）。
      const numeric = typeof target === 'number' && Number.isFinite(target)
      const state = React.useState(numeric ? target : 0)
      const value = state[0]
      const setValue = state[1]
      const previous = React.useRef(value)

      React.useEffect(() => {
        if (!numeric) return undefined
        const from = previous.current
        const to = Number(target)
        previous.current = to
        if (from === to) { setValue(to); return undefined }
        const start = Date.now()
        const span = duration || 650
        let frame = 0
        const step = () => {
          const ratio = Math.min(1, (Date.now() - start) / span)
          const eased = 1 - Math.pow(1 - ratio, 3)
          setValue(from + (to - from) * eased)
          if (ratio < 1) frame = requestAnimationFrame(step)
        }
        frame = requestAnimationFrame(step)
        return () => cancelAnimationFrame(frame)
      }, [target, duration, numeric])

      return numeric ? value : target
    }

    // =====================================================================
    // 面板
    // =====================================================================
    function makePanel(t) {
      const panelStyle = {
        border: '1px solid ' + COLOR.line, borderRadius: '16px',
        background: COLOR.surface, padding: '14px 16px', marginTop: '10px',
        // 不給陰影：面板靠 1px 邊框表達層級就夠了，陰影只會在邊緣留下灰影。
      }
      const titleStyle = {
        display: 'flex', alignItems: 'center', gap: '9px',
        margin: '0 0 14px', fontSize: '14px', fontWeight: 650, color: COLOR.text,
      }
      const noteStyle = { margin: '10px 0 0', fontSize: '11.5px', lineHeight: '17px', color: COLOR.text2, whiteSpace: 'pre-wrap' }

      function PanelTitle({ children, color }) {
        const accent = color || COLOR.brand
        return e('h3', { style: titleStyle },
          e('i', {
            style: {
              width: '4px', height: '16px', borderRadius: '3px',
              background: accentGradient(accent), display: 'inline-block', flex: 'none',
            },
          }),
          e('span', null, children),
        )
      }

      function StatCard({ label, value, sub, kind, delay }) {
        const accent = kind === 'err' ? COLOR.err
          : kind === 'warn' ? COLOR.warn
            : kind === 'idle' ? COLOR.idle
              : kind === 'brand' ? COLOR.brand
                : COLOR.ok
        const animated = useCountUp(value)
        // 數字走千分位；字串（例如「7.8 MB」「100%」「2026-12-01」）原樣顯示，
        // 千萬別 Number() 它 —— 轉不動會變 NaN。
        const display = typeof animated === 'number' ? num(animated) : String(animated)
        const tinted = kind === 'err' || kind === 'warn'
        // 中性的卡（idle）不畫左邊那條色帶 —— 灰色的直條看起來像多出來的邊框／陰影。
        const showAccent = kind !== 'idle'
        return e(
          'div',
          {
            className: 'dshk-anim-rise',
            style: {
              position: 'relative', overflow: 'hidden',
              border: '1px solid ' + (tinted ? tint(accent, 42) : COLOR.line), borderRadius: '14px',
              background: tinted
                ? 'linear-gradient(180deg, ' + tint(accent, 11) + ' 0%, ' + COLOR.surface + ' 78%)'
                : 'linear-gradient(180deg, ' + tint(accent, 5) + ' 0%, ' + COLOR.surface + ' 62%)',
              padding: '14px 16px 12px ' + (showAccent ? '19px' : '16px'),
              transition: 'transform .18s ease, border-color .18s ease',
              animationDelay: (delay || 0) + 'ms',
              animationFillMode: 'both',
            },
            onMouseEnter: function (event) {
              event.currentTarget.style.transform = 'translateY(-2px)'
              event.currentTarget.style.borderColor = tint(accent, 55)
            },
            onMouseLeave: function (event) {
              event.currentTarget.style.transform = 'none'
              event.currentTarget.style.borderColor = tinted ? tint(accent, 42) : COLOR.line
            },
          },
          showAccent
            ? e('span', {
              style: {
                position: 'absolute', inset: '0 auto 0 0', width: '4px',
                background: accentGradient(accent),
              },
            })
            : null,
          e('span', {
            style: {
              display: 'block', fontSize: '11.5px', color: COLOR.text2, letterSpacing: '.01em',
              lineHeight: '15px', overflowWrap: 'anywhere',
            },
          }, label),
          e('span', {
            style: {
              display: 'block', fontSize: '24px', lineHeight: '30px', marginTop: '2px',
              fontWeight: 700, fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em',
              color: kind === 'err' ? COLOR.err : COLOR.text,
            },
          }, display),
          sub ? e('span', {
            style: {
              display: 'block', marginTop: '2px',
              fontSize: '11px', color: COLOR.text2, lineHeight: '15px', overflowWrap: 'anywhere',
            },
          }, sub) : null,
        )
      }

      /** 資料表清單。 */
      function ObjectTable({ rows }) {
        if (!rows || !rows.length) {
          return e('p', { style: { color: COLOR.text2, fontSize: '12.5px', margin: 0, padding: '18px 0', textAlign: 'center' } }, t('noData'))
        }
        const headStyle = {
          textAlign: 'left', padding: '9px 12px', color: COLOR.text2, fontWeight: 600,
          borderBottom: '1px solid ' + COLOR.line, whiteSpace: 'nowrap',
        }
        const cellStyle = { padding: '9px 12px', whiteSpace: 'nowrap' }
        const numStyle = { padding: '9px 12px', whiteSpace: 'nowrap', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }
        return e(
          'div',
          { style: { maxHeight: '360px', overflow: 'auto', border: '1px solid ' + COLOR.line, borderRadius: '12px' } },
          e('table', { style: { width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '12.5px' } },
            e('thead', null, e('tr', null,
              e('th', { style: headStyle }, t('tableName')),
              e('th', { style: headStyle }, t('schema')),
              e('th', { style: { ...headStyle, textAlign: 'right' } }, t('columns')),
              e('th', { style: { ...headStyle, textAlign: 'right' } }, t('rows')),
              e('th', { style: { ...headStyle, textAlign: 'right' } }, t('size')),
              e('th', { style: headStyle }, t('lastAnalyze')),
              e('th', { style: headStyle }, t('comment')),
            )),
            e('tbody', null, rows.map((row, index) => e('tr', {
              key: 'r' + index,
              style: { transition: 'background .14s ease' },
              onMouseEnter: function (event) { event.currentTarget.style.background = tint(COLOR.brand, 5) },
              onMouseLeave: function (event) { event.currentTarget.style.background = 'transparent' },
            },
              e('td', { style: { ...cellStyle, color: COLOR.ok, fontWeight: 600 } }, row.name),
              e('td', { style: { ...cellStyle, color: COLOR.text2 } }, row.schema),
              e('td', { style: { ...numStyle, color: COLOR.text } }, num(row.columnCount)),
              e('td', { style: { ...numStyle, color: COLOR.text } }, num(row.estRows)),
              e('td', { style: { ...numStyle, color: COLOR.text } }, bytes(row.totalBytes)),
              e('td', { style: { ...cellStyle, color: COLOR.text2 } }, row.lastAnalyze ? dayOf(row.lastAnalyze) : '-'),
              e('td', { style: { ...cellStyle, color: COLOR.text2, whiteSpace: 'normal' } }, row.comment || ''),
            ))),
          ),
        )
      }

      /** 資料物件類型分佈：分段條 + 圖例（hover 高亮）。 */
      function TypeBars({ parts }) {
        const total = parts.reduce((sum, part) => sum + part.value, 0)
        const state = React.useState(null)
        const hovered = state[0]
        const setHovered = state[1]
        const visible = parts.filter((part) => part.value > 0)
        return e(
          'div',
          null,
          e('div', {
            style: {
              display: 'flex', height: '16px', borderRadius: '9px', overflow: 'hidden',
              background: COLOR.surface2, boxShadow: 'inset 0 1px 2px ' + tint(COLOR.brand, 8),
            },
          }, visible.map((part) => e('div', {
            key: part.key,
            title: part.label + ': ' + num(part.value),
            onMouseEnter: function () { setHovered(part.key) },
            onMouseLeave: function () { setHovered(null) },
            style: {
              width: (total ? (part.value / total) * 100 : 0) + '%', height: '100%',
              background: accentGradient(part.color),
              opacity: hovered && hovered !== part.key ? 0.42 : 1,
              transition: 'opacity .16s ease',
            },
          }))),
          e('div', { style: { display: 'flex', gap: '14px', flexWrap: 'wrap', marginTop: '10px', fontSize: '11.5px' } },
            parts.map((part) => e('span', {
              key: part.key,
              onMouseEnter: function () { setHovered(part.key) },
              onMouseLeave: function () { setHovered(null) },
              style: {
                display: 'inline-flex', alignItems: 'center', gap: '6px',
                color: hovered === part.key ? COLOR.text : COLOR.text2,
                transition: 'color .16s ease',
              },
            },
              e('span', { style: { width: '9px', height: '9px', borderRadius: '3px', background: part.color, flex: 'none' } }),
              part.label + ' ',
              e('strong', { style: { color: COLOR.text, fontVariantNumeric: 'tabular-nums' } }, num(part.value)),
            ))),
        )
      }

      /** 排行榜（體積最大 / 資料列最多）。 */
      function TopList({ title, items, valueKey, color, format }) {
        const show = format || num
        return e(
          'div',
          { style: { flex: '1 1 280px', minWidth: 0 } },
          e('div', { style: { fontSize: '12px', fontWeight: 600, color: COLOR.text2, marginBottom: '8px' } }, title),
          items && items.length
            ? e('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, items.map((item, index) => {
              const value = item[valueKey] || 0
              const max = items[0][valueKey] || 1
              return e('div', { key: 'i' + index },
                e('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '10px', fontSize: '12px' } },
                  e('span', { style: { color: COLOR.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, item.name),
                  e('span', { style: { color: color, fontVariantNumeric: 'tabular-nums', flex: 'none' } }, show(value)),
                ),
                e('div', {
                  style: {
                    height: '6px', borderRadius: '3px', marginTop: '4px',
                    background: COLOR.surface2, overflow: 'hidden',
                  },
                }, e('div', {
                  className: 'dshk-anim-grow',
                  style: {
                    width: Math.max(2, (value / max) * 100) + '%', height: '100%',
                    background: accentGradient(color), borderRadius: '3px',
                    transformOrigin: 'left', animationDelay: (index * 40) + 'ms', animationFillMode: 'both',
                  },
                })),
              )
            }))
            : e('p', { style: { color: COLOR.text2, fontSize: '12px', margin: 0 } }, t('noData')),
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
        const now = useTicker(1000)
        const copyState = React.useState('idle')
        const copyStatus = copyState[0]
        const setCopyStatus = copyState[1]

        React.useEffect(() => {
          const fn = () => tickState[1]((value) => value + 1)
          subscribers.push(fn)
          return () => {
            const at = subscribers.indexOf(fn)
            if (at >= 0) subscribers.splice(at, 1)
          }
        }, [])

        const load = React.useCallback(() => {
          return fetch('/plugins/dsh-dbhub/dashboard', { headers: { accept: 'application/json' } })
            .then((res) => res.json())
            .catch((error) => ({ ok: false, stage: 'request', error: String((error && error.message) || error) }))
        }, [])

        const refreshedAt = React.useRef(Date.now())

        React.useEffect(() => {
          let alive = true
          load().then((next) => { if (alive) { setPayload(next); refreshedAt.current = Date.now() } })
          const timer = setInterval(() => {
            load().then((next) => { if (alive) { setPayload(next); refreshedAt.current = Date.now() } })
          }, 5 * 60 * 1000)
          return () => { alive = false; clearInterval(timer) }
        }, [])

        function onRefresh() {
          setBusy(true)
          load().then((next) => { setPayload(next); setBusy(false); refreshedAt.current = Date.now() })
        }

        function onCopySettings() {
          fetch(EXPORT_ROUTE, {
            method: 'POST',
            headers: { 'X-DSH-Dbhub': 'export', 'content-type': 'application/json' },
            body: '{}',
          })
            .then((res) => res.json())
            .then((result) => {
              if (!result || result.ok !== true) throw new Error((result && result.error) || 'export failed')
              return navigator.clipboard.writeText(JSON.stringify(result, null, 2))
            })
            .then(() => {
              setCopyStatus('copied')
              setTimeout(() => setCopyStatus('idle'), 1600)
            })
            .catch(() => {
              setCopyStatus('failed')
              setTimeout(() => setCopyStatus('idle'), 2200)
            })
        }

        const wrapper = {
          display: 'flex', flexDirection: 'column',
          maxHeight: 'calc(100vh - 72px)', minHeight: 0,
          padding: '25px 47px 0', fontFamily: 'inherit', fontSize: '14px', lineHeight: '20px',
          color: COLOR.text, width: '100%', boxSizing: 'border-box',
        }
        const stickyStyle = {
          position: 'sticky', top: 0, zIndex: 5, flex: 'none',
          background: COLOR.base, paddingBottom: '10px',
          borderBottom: '1px solid ' + COLOR.line,
          // 不給陰影：0 4px 12px 的陰影會往左右各溢出 12px，在面板左右邊緣
          // 形成兩條看得出來的灰帶（就是截圖裡箭頭指的那兩道）。
        }
        const scrollStyle = {
          flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overflowX: 'hidden',
          paddingRight: '2px', paddingBottom: '32px',
          scrollbarWidth: 'thin', scrollbarColor: tint(COLOR.brand, 22) + ' transparent',
          overscrollBehavior: 'contain',
        }

        const statusPill = e(
          'span',
          {
            title: t('connected'),
            style: {
              display: 'inline-flex', alignItems: 'center', gap: '7px',
              padding: '5px 11px', borderRadius: '999px',
              border: '1px solid ' + tint(COLOR.ok, 40),
              background: tint(COLOR.ok, 10),
              color: COLOR.ok, fontSize: '11.5px', fontWeight: 600,
            },
          },
          e('span', {
            className: 'dshk-pulse-dot',
            style: {
              width: '7px', height: '7px', borderRadius: '50%', background: COLOR.ok,
              animation: 'dshk-pulse 1.9s ease-in-out infinite', flex: 'none',
            },
          }),
          e('span', null, t('connected')),
        )

        const copyButton = e(
          'button',
          {
            type: 'button',
            onClick: onCopySettings,
            title: copyStatus === 'copied' ? t('copied') : copyStatus === 'failed' ? t('copyFailed') : t('copySettings'),
            'aria-label': t('copySettings'),
            style: iconButtonStyle({
              color: copyStatus === 'copied' ? COLOR.ok : copyStatus === 'failed' ? COLOR.err : COLOR.text,
              borderColor: copyStatus === 'copied' ? tint(COLOR.ok, 45)
                : copyStatus === 'failed' ? tint(COLOR.err, 45) : COLOR.line2,
              background: copyStatus === 'copied' ? tint(COLOR.ok, 12)
                : copyStatus === 'failed' ? tint(COLOR.err, 12) : COLOR.surface2,
            }),
          },
          copyStatus === 'copied' ? e(IconCheck) : copyStatus === 'failed' ? e(IconClose) : e(IconCopy),
        )

        const refreshButton = e(
          'button',
          {
            type: 'button',
            disabled: busy,
            onClick: onRefresh,
            title: busy ? t('refreshing') : t('refresh'),
            'aria-label': t('refresh'),
            style: iconButtonStyle({
              cursor: busy ? 'not-allowed' : 'pointer',
              opacity: busy ? 0.6 : 1,
            }),
            onMouseEnter: function (event) { if (!busy) event.currentTarget.style.background = tint(COLOR.brand, 8) },
            onMouseLeave: function (event) { event.currentTarget.style.background = COLOR.surface2 },
          },
          e(IconRefresh, { spin: busy }),
        )

        const titleBlock = e(
          'div',
          null,
          e('h2', {
            style: {
              margin: 0, fontSize: '22px', lineHeight: '28px', fontWeight: 700,
              letterSpacing: '-0.02em', color: COLOR.text,
            },
          }, t('title')),
          // 副標題整行縮進一點，跟標題做出層級（不再跟標題齊頭並排）。
          e('p', { style: { margin: '4px 0 0 12px', fontSize: '12.5px', color: COLOR.text2 } },
            t('subtitle'),
            payload && payload.generated_at
              ? e('span', { style: { marginLeft: '10px' } }, t('generated') + ' ' + when(payload.generated_at))
              : null),
        )

        const header = e(
          'header',
          {
            style: {
              display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between',
              gap: '16px', flexWrap: 'wrap',
              marginBottom: '12px', paddingBottom: '12px',
              borderBottom: '1px solid ' + COLOR.line,
            },
          },
          titleBlock,
          e('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
            statusPill,
            e('span', { style: { fontSize: '11.5px', color: COLOR.text2, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } },
              t('nextRefresh') + ' ' + countdown((5 * 60 * 1000 - (now - refreshedAt.current)) / 1000)),
            copyButton,
            refreshButton),
        )

        if (!payload) {
          return e(
            'div',
            { style: wrapper, 'data-tick': String(tick) },
            e('style', { dangerouslySetInnerHTML: { __html: ANIMATION_CSS } }),
            e('div', { style: stickyStyle }, header),
            e('div', { style: scrollStyle },
              e('p', { style: { color: COLOR.text2, fontSize: '12.5px' } }, t('loading'))),
          )
        }

        if (payload.ok !== true) {
          return e(
            'div',
            { style: wrapper, 'data-tick': String(tick) },
            e('style', { dangerouslySetInnerHTML: { __html: ANIMATION_CSS } }),
            e('div', { style: stickyStyle }, header),
            e('div', { style: scrollStyle },
              e('div', { className: 'dshk-anim-rise', style: { ...panelStyle, borderColor: tint(COLOR.err, 45), background: tint(COLOR.err, 5) } },
                e(PanelTitle, { color: COLOR.err }, t('failed')),
                e('p', { style: { ...noteStyle, color: COLOR.err } },
                  (payload.stage ? t('stage') + ': ' + payload.stage : '') +
                  (payload.error ? '\n' + payload.error : '') +
                  (payload.tried && payload.tried.length ? '\n' + t('tried') + ': ' + payload.tried.join(' / ') : '')),
                e('button', {
                  type: 'button',
                  onClick: onRefresh,
                  title: t('refresh'),
                  'aria-label': t('refresh'),
                  style: iconButtonStyle({ marginTop: '12px' }),
                }, e(IconRefresh)),
              ),
            ),
          )
        }

        const backend = payload.backend || {}
        const objects = backend.objects || {}
        const assets = backend.assets || {}

        // 統計卡（取不到就不給 —— 不塞 null、不顯示「—」）。
        const cards = [
          { label: t('tables'), value: objects.tables, kind: 'ok', sub: t('ofSchema') },
          { label: t('views'), value: objects.views, kind: 'idle' },
          { label: t('columns'), value: objects.columns, kind: 'warn' },
          { label: t('indexes'), value: objects.indexes, kind: 'brand' },
          { label: t('rowsTotal'), value: assets.largestByRows && assets.largestByRows.length
            ? assets.largestByRows.reduce((sum, table) => sum + (table.estRows || 0), 0) : objects.rowsTotal, kind: 'ok' },
          { label: t('dbSize'), value: assets.dbBytes === null || assets.dbBytes === undefined ? null : bytes(assets.dbBytes), kind: 'brand' },
          { label: t('emptyTables'), value: assets.emptyTables, kind: assets.emptyTables > 0 ? 'warn' : 'ok', sub: t('ofTables') },
          { label: t('commentCoverage'), value: assets.commentCoverage === null || assets.commentCoverage === undefined ? null : percent(assets.commentCoverage), kind: 'ok' },
          { label: t('lastAnalyze'), value: assets.lastAnalyze ? dayOf(assets.lastAnalyze) : null, kind: 'idle' },
        ].filter((card) => card.value !== null && card.value !== undefined)

        const typeParts = [
          { key: 'schema', value: objects.schemas || 0, label: t('schema'), color: COLOR.idle },
          { key: 'table', value: objects.tables || 0, label: t('tables'), color: COLOR.ok },
          { key: 'view', value: objects.views || 0, label: t('views'), color: COLOR.brand },
          { key: 'column', value: objects.columns || 0, label: t('columns'), color: COLOR.warn },
          { key: 'index', value: objects.indexes || 0, label: t('indexes'), color: COLOR.brand },
          { key: 'function', value: objects.functions || 0, label: t('functions'), color: COLOR.idle },
          { key: 'procedure', value: objects.procedures || 0, label: t('procedures'), color: COLOR.idle },
        ]

        // 只顯示有值的類型（全是 0 的類別佔版面又沒資訊）。
        const typePartsVisible = typeParts.filter((part) => part.value > 0)

        const schemaList = assets.schemas || []
        const schemaMax = schemaList.length ? Math.max.apply(null, schemaList.map((entry) => entry.tables || 0)) : 1

        const tableRows = (assets.tables || []).slice()

        return e(
          'div',
          { style: wrapper, 'data-tick': String(tick) },
          e('style', { dangerouslySetInnerHTML: { __html: ANIMATION_CSS } }),

          // ---- 固定區：頁首 + 統計卡 ----
          e('div', { style: stickyStyle },
            header,
            e('div', { className: 'dshk-metrics' }, cards.map((card, index) => e(StatCard, {
              key: 'c' + index,
              label: card.label,
              value: card.value,
              sub: card.sub,
              kind: card.kind,
              delay: index * 34,
            }))),
          ),

          // ---- 捲動區 ----
          e('div', { style: scrollStyle },

            // ---- 按 schema 分布 + 按類型 ----
            e('div', { className: 'dshk-anim-rise', style: { ...panelStyle, animationDelay: '60ms' } },
              e('div', { style: { display: 'flex', gap: '28px', flexWrap: 'wrap' } },
                e('div', { style: { flex: '1 1 320px', minWidth: 0 } },
                  e(PanelTitle, { color: COLOR.brand }, t('bySchema')),
                  schemaList.length
                    ? e('div', { style: { display: 'flex', flexDirection: 'column', gap: '9px' } }, schemaList.map((entry, index) => e('div', { key: 's' + index },
                      e('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '10px', fontSize: '12px' } },
                        e('span', { style: { color: COLOR.text, fontWeight: 600 } }, entry.name),
                        e('span', { style: { color: COLOR.text2, fontVariantNumeric: 'tabular-nums', flex: 'none' } },
                          num(entry.tables) + ' ' + t('tables') + ' · ' + num(entry.columns) + ' ' + t('columns') + ' · ' + bytes(entry.bytes)),
                      ),
                      e('div', {
                        style: { height: '6px', borderRadius: '3px', marginTop: '4px', background: COLOR.surface2, overflow: 'hidden' },
                      }, e('div', {
                        className: 'dshk-anim-grow',
                        style: {
                          width: Math.max(2, ((entry.tables || 0) / schemaMax) * 100) + '%', height: '100%',
                          background: accentGradient(COLOR.brand), borderRadius: '3px',
                          transformOrigin: 'left', animationDelay: (index * 40) + 'ms', animationFillMode: 'both',
                        },
                      })),
                    )))
                    : e('p', { style: { color: COLOR.text2, fontSize: '12.5px', margin: 0 } }, t('noData')),
                ),
                e('div', { style: { flex: '1 1 320px', minWidth: 0 } },
                  e(PanelTitle, { color: COLOR.warn }, t('byType')),
                  typePartsVisible.length
                    ? e(TypeBars, { parts: typePartsVisible })
                    : e('p', { style: { color: COLOR.text2, fontSize: '12.5px', margin: 0 } }, t('noData')),
                ),
              ),
            ),

            // ---- 資料表清單 ----
            e('div', { className: 'dshk-anim-rise', style: { ...panelStyle, animationDelay: '120ms' } },
              e(PanelTitle, { color: COLOR.ok }, t('tableList')),
              e(ObjectTable, { rows: tableRows }),
            ),

            // ---- 排行 ----
            e('div', { className: 'dshk-anim-rise', style: { ...panelStyle, animationDelay: '180ms' } },
              e(PanelTitle, { color: COLOR.brand }, t('ranking')),
              e('div', { style: { display: 'flex', gap: '28px', flexWrap: 'wrap' } },
                e(TopList, { title: t('mostSize'), items: assets.largestBySize, valueKey: 'totalBytes', color: COLOR.brand, format: bytes }),
                e(TopList, { title: t('mostRows'), items: assets.largestByRows, valueKey: 'estRows', color: COLOR.ok }),
              ),
            ),
          ),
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
            // order 比 dsh-kestra（100000）小一點 → 排在「智動編排」前面。
            { name: 'sidebar.panellist', id: 'dbhub', order: 99999, label: () => t('title') },
            () => e(IconDatabase),
          ))
        } catch (error) {
          console.error('[dsh-dbhub] 側欄註冊失敗', error)
        }

        try {
          ctx.slots.inject('main', () => ctx.slots.register(
            { name: 'main', key: 'dbhub' },
            () => e(Panel),
          ))
        } catch (error) {
          console.error('[dsh-dbhub] 主面板註冊失敗', error)
        }

        // 選配：locale（字典 + 語言切換通知），失敗只影響翻譯。
        try {
          if (typeof ctx.inject === 'function') {
            ctx.inject(['locale'], (scope) => {
              try {
                services.locale = scope && scope.locale
                if (!services.locale) return () => {}
                try {
                  services.locale.register('dshDbhub', LOCALE)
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
                console.error('[dsh-dbhub] locale 初始化失敗（面板仍可用）', error)
                return () => {}
              }
            })
          }
        } catch (error) {
          console.error('[dsh-dbhub] 無法延遲解析 locale', error)
        }
      },
    }
  },
})
