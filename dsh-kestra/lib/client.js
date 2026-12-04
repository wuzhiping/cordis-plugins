// dsh-kestra — 瀏覽器半邊（智動編排面板）
//
// 載入方式：dsh-client-modules 用 classic script（document.createElement('script')）
// 載入這個檔案，所以：
//   - 不能寫 `export` / `module.exports`（瀏覽器裡的 module 是唯讀的，嚴格模式下賦值會讓整支腳本中斷）
//   - 註冊方式是結尾的 `window.__ModuleLoader__.load({ id, factory })`
//   - 動畫用的 @keyframes 放在元件樹裡的一個 <style>，隨元件卸載而移除
window.__ModuleLoader__.load({
  id: 'dsh-kestra',
  factory(require) {
    const React = require('react')
    const e = React.createElement

    /** 匯出路徑（唯一會把認證交給瀏覽器的一條，POST + 自訂標頭）。 */
    var EXPORT_ROUTE = '/plugins/dsh-kestra/export'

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

    /** 圖標按鈕的外觀（方形、按主題走）。 */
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

    // =====================================================================
    // 多語系
    // zh-TW 手寫繁體（不用逐字轉換，用詞比較準）；zh 簡體；en 英文；
    // 其他語系（ja/es/fr/de/ru/pt）落到 en。
    // =====================================================================
    const LOCALE = {
      en: {
        title: 'Kestra', subtitle: 'Orchestration operations',
        executions: '24h executions', successRate: 'Success rate',
        failed: 'Failed', running: 'Running', pending: 'Pending', allTime: 'All-time',
        activeFlows: 'Active flows', flows: 'Flows', rate: 'Throughput', avg: 'Avg duration',
        p50: 'P50 duration', p95: 'P95 duration', states: 'State distribution', hourly: 'Hourly executions',
        byNamespace: 'By namespace', topFlows: 'Top flows', namespace: 'Namespace',
        total: 'Total', success: 'Success', lastRun: 'Last run', loading: 'Loading statistics…',
        refresh: 'Refresh', refreshing: 'Refreshing…', generated: 'Updated', live: 'Live',
        nextRefresh: 'Next refresh', noData: 'No data yet', noExecutions: 'No executions in the window',
        errorTitle: 'Cannot load Kestra statistics', stage: 'Stage', tried: 'Tried',
        version: 'Version', dataWindow: 'Window', fetched: 'Fetched', perMinute: '/min',
        unitHour: 'h', okay: 'Success', bad: 'Failed', run: 'Running', pend: 'Pending', other: 'Other',
        healthy: 'All systems normal', degraded: 'Some executions failed',
        instance: 'Instance', namespaces: 'Namespaces', ofTotal: 'of total',
        copySettings: 'Copy settings', copied: 'Copied', copyFailed: 'Copy failed',
      },
      zh: {
        title: '智动编排', subtitle: '编排运维',
        executions: '24 小时执行', successRate: '成功率',
        failed: '失败', running: '进行中', pending: '待处理', allTime: '累计执行',
        activeFlows: '活跃 Flow', flows: 'Flow 总数', rate: '执行速率', avg: '平均耗时',
        p50: 'P50 耗时', p95: 'P95 耗时', states: '状态分布', hourly: '每小时执行趋势',
        byNamespace: '按命名空间', topFlows: 'Top Flows', namespace: '命名空间',
        total: '总数', success: '成功', lastRun: '最后执行', loading: '正在取得统计…',
        refresh: '重新整理', refreshing: '重新整理中…', generated: '更新于', live: '实时',
        nextRefresh: '下次刷新', noData: '暂无资料', noExecutions: '视窗内没有执行',
        errorTitle: '拿不到 Kestra 的统计', stage: '阶段', tried: '试过',
        version: '版本', dataWindow: '资料视窗', fetched: '抓到的执行', perMinute: '次/分',
        unitHour: '小时', okay: '成功', bad: '失败', run: '进行中', pend: '待处理', other: '其它',
        healthy: '一切正常', degraded: '有执行失败',
        instance: '实例', namespaces: '命名空间', ofTotal: '占总数',
        copySettings: '复制设置', copied: '已复制', copyFailed: '复制失败',
      },
      'zh-TW': {
        title: '智動編排', subtitle: '編排運維',
        executions: '24 小時執行', successRate: '成功率',
        failed: '失敗', running: '進行中', pending: '待處理', allTime: '累計執行',
        activeFlows: '活躍 Flow', flows: 'Flow 總數', rate: '執行速率', avg: '平均耗時',
        p50: 'P50 耗時', p95: 'P95 耗時', states: '狀態分佈', hourly: '每小時執行趨勢',
        byNamespace: '按命名空間', topFlows: 'Top Flows', namespace: '命名空間',
        total: '總數', success: '成功', lastRun: '最後執行', loading: '正在取得統計…',
        refresh: '重新整理', refreshing: '重新整理中…', generated: '更新於', live: '即時',
        nextRefresh: '下次刷新', noData: '尚無資料', noExecutions: '視窗內沒有執行',
        errorTitle: '拿不到 Kestra 的統計', stage: '階段', tried: '試過',
        version: '版本', dataWindow: '資料視窗', fetched: '抓到的執行', perMinute: '次/分',
        unitHour: '小時', okay: '成功', bad: '失敗', run: '進行中', pend: '待處理', other: '其它',
        healthy: '一切正常', degraded: '有執行失敗',
        instance: '實例', namespaces: '命名空間', ofTotal: '佔總數',
        copySettings: '複製設定', copied: '已複製', copyFailed: '複製失敗',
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

    // =====================================================================
    // 動畫（隨元件卸載而移除）
    // =====================================================================
    const ANIMATION_CSS = [
      '@keyframes dshk-rise { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }',
      '@keyframes dshk-pulse { 0%,100% { opacity: 1; transform: scale(1); } 50% { opacity: .35; transform: scale(.82); } }',
      '@keyframes dshk-grow { from { transform: scaleY(0); } to { transform: scaleY(1); } }',
      '@keyframes dshk-shimmer { 0% { background-position: -320px 0; } 100% { background-position: 320px 0; } }',
      '@keyframes dshk-spin { to { transform: rotate(360deg); } }',
      // 指標卡固定一行六個；視窗變窄才逐級減少（避免卡片被壓扁）。
      '.dshk-metrics { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 12px; }',
      '@media (max-width: 1280px) { .dshk-metrics { grid-template-columns: repeat(4, minmax(0, 1fr)); } }',
      '@media (max-width: 980px) { .dshk-metrics { grid-template-columns: repeat(3, minmax(0, 1fr)); } }',
      '@media (max-width: 680px) { .dshk-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); } }',
      '@media (prefers-reduced-motion: reduce) {',
      '  .dshk-anim-rise, .dshk-anim-grow, .dshk-pulse-dot, .dshk-spin { animation: none !important; }',
      '  .dshk-count { transition: none !important; }',
      '}',
    ].join('\n')

    // =====================================================================
    // 色彩 —— 全部來自 DSH 主題 token，跟隨明暗主題
    // =====================================================================
    const COLOR = {
      base: 'var(--dsw-alias-bg-base)',
      surface: 'var(--dsw-alias-bg-layer-1)',
      surface2: 'var(--dsw-alias-bg-layer-2)',
      overlay: 'var(--dsw-alias-bg-overlay)',
      line: 'var(--dsw-alias-border-l1)',
      line2: 'var(--dsw-alias-border-l2)',
      brand: 'var(--dsw-alias-brand-primary)',
      text: 'var(--dsw-alias-label-primary)',
      text2: 'var(--dsw-alias-label-secondary)',
      ok: 'var(--dsw-alias-state-success-primary)',
      warn: 'var(--dsw-alias-state-warn-primary)',
      err: 'var(--dsw-alias-state-error-primary)',
      idle: 'var(--dsw-alias-state-idle-primary)',
    }

    /** 半透明疊色（color-mix 不支援時退回原色）。 */
    function tint(color, percent) {
      return 'color-mix(in oklab, ' + color + ' ' + percent + '%, transparent)'
    }

    /** 漸層強調（不支援 color-mix 時退回純色）。 */
    function accentGradient(color) {
      return 'linear-gradient(180deg, ' + color + ' 0%, ' + tint(color, 62) + ' 100%)'
    }

    /** 按鈕文字過長時省略（完整內容放 title，懸停仍看得到）。 */
    const ELLIPSIS = {
      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      minWidth: 0, display: 'block',
    }

    // =====================================================================
    // 側欄圖形：四個節點的編排格線，選中時用主題色
    // =====================================================================
    function Glyph(props) {
      const size = (props && props.size) || 18
      const active = !!(props && props.active)
      const color = active ? COLOR.ok : COLOR.text2
      return e(
        'svg',
        {
          width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
          stroke: color, strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true', focusable: 'false',
          style: { display: 'block', transition: 'stroke .16s ease' },
        },
        e('rect', { x: 1.8, y: 1.8, width: 5, height: 5, rx: 1.2 }),
        e('rect', { x: 9.2, y: 1.8, width: 5, height: 9, rx: 1.2 }),
        e('rect', { x: 1.8, y: 9.2, width: 5, height: 5, rx: 1.2 }),
        e('path', { d: 'M9.2 6.8h-2.4', opacity: 0.55 }),
      )
    }

    // =====================================================================
    // 格式化
    // =====================================================================
    function num(value) {
      return value === null || value === undefined ? '' : Number(value).toLocaleString('en-US')
    }

    function pct(value, digits) {
      return value === null || value === undefined ? '' : (Number(value) * 100).toFixed(digits === undefined ? 2 : digits) + '%'
    }

    function secs(value) {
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
        ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds())
    }

    function countdown(seconds) {
      const total = Math.max(0, Math.min(300, Math.round(seconds)))
      const m = Math.floor(total / 60)
      const s = total % 60
      return m + ':' + String(s).padStart(2, '0')
    }

    // =====================================================================
    // Hooks
    // =====================================================================

    /** 數字滾動：資料變化時從舊值補間到新值。 */
    function useCountUp(target, duration) {
      const state = React.useState(target === null || target === undefined ? 0 : target)
      const value = state[0]
      const setValue = state[1]
      const previous = React.useRef(value)

      React.useEffect(() => {
        if (target === null || target === undefined) return undefined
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
      }, [target, duration])

      return value
    }

    /** 每秒更新一次（給刷新倒計時與「即時」指示）。 */
    function useTicker(intervalMs) {
      const state = React.useState(Date.now())
      const now = state[0]
      React.useEffect(() => {
        const timer = setInterval(() => state[1](Date.now()), intervalMs || 1000)
        return () => clearInterval(timer)
      }, [intervalMs])
      return now
    }

    // =====================================================================
    // 元件
    // =====================================================================

    /** 迷你走勢線（給統計卡用）。 */
    function Sparkline({ values, color }) {
      const points = (values || []).filter((v) => typeof v === 'number')
      if (points.length < 2) return null
      const max = Math.max.apply(null, points)
      const min = Math.min.apply(null, points)
      const span = max - min || 1
      const width = 100
      const height = 26
      const path = points.map((value, index) => {
        const x = (index / (points.length - 1)) * width
        const y = height - ((value - min) / span) * (height - 3) - 1.5
        return (index === 0 ? 'M' : 'L') + x.toFixed(2) + ' ' + y.toFixed(2)
      }).join(' ')
      const area = path + ' L' + width + ' ' + height + ' L0 ' + height + ' Z'
      return e(
        'svg',
        {
          viewBox: '0 0 ' + width + ' ' + height,
          preserveAspectRatio: 'none',
          width: '100%', height: height,
          style: { display: 'block', overflow: 'visible' },
          'aria-hidden': 'true',
        },
        e('path', { d: area, fill: tint(color, 16), stroke: 'none' }),
        e('path', {
          d: path, fill: 'none', stroke: color, strokeWidth: 1.6,
          strokeLinecap: 'round', strokeLinejoin: 'round',
          style: { vectorEffect: 'non-scaling-stroke' },
        }),
      )
    }

    /** 統計卡：漸層強調條 + 數字滾動 + 迷你走勢 + 懸停浮起。 */
    function StatCard({ label, value, sub, kind, trend, delay, format }) {
      const accent = kind === 'err' ? COLOR.err
        : kind === 'warn' ? COLOR.warn
          : kind === 'idle' ? COLOR.idle
            : kind === 'brand' ? COLOR.brand
              : COLOR.ok
      const animated = useCountUp(value)
      // 格式**明確指定**，不用數值大小去猜（猜會把「失敗 1 次」畫成 100%）。
      let display
      if (format === 'ratio') display = pct(animated, 1)
      else if (typeof format === 'function') display = format(animated)
      else display = num(animated)
      // 有狀態的卡片底色帶一點色調（失敗最明顯：淡紅底 + 紅框）。
      const tinted = kind === 'err' || kind === 'warn'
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
            padding: '14px 16px 12px 19px',
            boxShadow: '0 1px 2px ' + tint(COLOR.brand, 6),
            transition: 'transform .18s ease, box-shadow .18s ease, border-color .18s ease',
            animationDelay: (delay || 0) + 'ms',
            animationFillMode: 'both',
          },
          onMouseEnter: function (event) {
            event.currentTarget.style.transform = 'translateY(-2px)'
            event.currentTarget.style.boxShadow = '0 8px 22px ' + tint(accent, 16)
            event.currentTarget.style.borderColor = tint(accent, 55)
          },
          onMouseLeave: function (event) {
            event.currentTarget.style.transform = 'none'
            event.currentTarget.style.boxShadow = '0 1px 2px ' + tint(COLOR.brand, 6)
            event.currentTarget.style.borderColor = tinted ? tint(accent, 42) : COLOR.line
          },
        },
        e('span', {
          style: {
            position: 'absolute', inset: '0 auto 0 0', width: '4px',
            background: accentGradient(accent),
          },
        }),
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
        trend && trend.length > 1
          ? e('div', { style: { marginTop: '6px', height: '26px' } }, e(Sparkline, { values: trend, color: accent }))
          : null,
        sub ? e('span', {
          style: {
            display: 'block', marginTop: trend && trend.length > 1 ? '4px' : '2px',
            fontSize: '11px', color: COLOR.text2, lineHeight: '15px', overflowWrap: 'anywhere',
          },
        }, sub) : null,
      )
    }

    /** 成功率圓環（SVG stroke-dasharray，可動畫）。 */
    function Donut({ ratio, center, caption }) {
      const value = ratio === null || ratio === undefined ? 0 : Math.max(0, Math.min(1, ratio))
      const radius = 52
      const circumference = 2 * Math.PI * radius
      const offset = circumference * (1 - value)
      return e(
        'div',
        { style: { position: 'relative', width: '132px', height: '132px', flex: 'none' } },
        e(
          'svg',
          { viewBox: '0 0 132 132', width: '132', height: '132', style: { transform: 'rotate(-90deg)' }, 'aria-hidden': 'true' },
          e('circle', { cx: '66', cy: '66', r: radius, fill: 'none', stroke: COLOR.surface2, strokeWidth: '11' }),
          e('circle', {
            cx: '66', cy: '66', r: radius, fill: 'none',
            stroke: value >= 0.999 ? COLOR.ok : value >= 0.9 ? COLOR.warn : COLOR.err,
            strokeWidth: '11', strokeLinecap: 'round',
            strokeDasharray: circumference, strokeDashoffset: offset,
            style: { transition: 'stroke-dashoffset .9s cubic-bezier(.22,.61,.36,1)' },
          }),
        ),
        e('div', {
          style: {
            position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center', gap: '1px',
          },
        },
          e('span', { style: { fontSize: '23px', fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: COLOR.text } }, center),
          caption ? e('span', { style: { fontSize: '11px', color: COLOR.text2 } }, caption) : null),
      )
    }

    /** 狀態分佈條：分段 + 懸停高亮 + 圖例。 */
    function Distribution({ counters, t }) {
      const parts = [
        { key: 'ok', value: counters.success || 0, label: t('okay'), color: COLOR.ok },
        { key: 'bad', value: counters.failed || 0, label: t('bad'), color: COLOR.err },
        { key: 'run', value: counters.running || 0, label: t('run'), color: COLOR.brand },
        { key: 'pend', value: counters.pending || 0, label: t('pend'), color: COLOR.warn },
        { key: 'other', value: (counters.other || 0) + (counters.paused || 0), label: t('other'), color: COLOR.idle },
      ]
      const total = counters.total || 0
      const state = React.useState(null)
      const hovered = state[0]
      const setHovered = state[1]
      return e(
        'div',
        null,
        e('div', {
          style: {
            display: 'flex', height: '16px', borderRadius: '9px', overflow: 'hidden',
            background: COLOR.surface2, boxShadow: 'inset 0 1px 2px ' + tint(COLOR.brand, 8),
          },
        }, parts.map((part) => {
          if (!part.value || !total) return null
          const share = (part.value / total) * 100
          return e('div', {
            key: part.key,
            title: part.label + ': ' + part.value,
            onMouseEnter: function () { setHovered(part.key) },
            onMouseLeave: function () { setHovered(null) },
            style: {
              width: share + '%', height: '100%',
              background: accentGradient(part.color),
              opacity: hovered && hovered !== part.key ? 0.42 : 1,
              transition: 'opacity .16s ease',
            },
          })
        })),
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

    /** 每小時柱狀圖：漸層柱 + 進場動畫 + 懸停提示。 */
    function Hourly({ buckets }) {
      const max = (buckets || []).reduce((acc, bucket) => Math.max(acc, bucket.total || 0), 0)
      // X 軸顯示「小時」，跨日時在該小時上方另外標出日期。
      // （之前用 label.slice(0,5) 只留日期，24 根柱子的標籤全都一樣，看不出是幾點。）
      const rows = (buckets || []).map((bucket, index) => {
        const previous = index > 0 ? buckets[index - 1] : null
        const dateChanged = !previous || (bucket.date && previous.date && bucket.date !== previous.date)
        return { bucket, dateChanged }
      })
      return e(
        'div',
        null,
        e('div', { style: { display: 'flex', alignItems: 'flex-end', gap: '4px', height: '150px', padding: '8px 2px 2px' } },
          rows.map((row, index) => {
            const bucket = row.bucket
            const total = bucket.total || 0
            const height = max > 0 ? (total / max) * 100 : 0
            const failedShare = total > 0 ? (bucket.failed || 0) / total : 0
            const successShare = total > 0 ? (bucket.success || 0) / total : 0
            const otherShare = total > 0 ? (bucket.other || 0) / total : 0
            const hour = bucket.hour || (bucket.bucket || '').slice(-5)
            return e(
              'div',
              {
                key: 'h' + index,
                title: (bucket.bucket || hour) + ' — ' + num(total),
                style: {
                  flex: '1 1 0', minWidth: 0, height: '100%',
                  display: 'flex', flexDirection: 'column', justifyContent: 'flex-end',
                  alignItems: 'center', gap: '4px',
                },
              },
              e('div', {
                className: 'dshk-anim-grow',
                style: {
                  width: '100%', maxWidth: '24px',
                  height: height + '%', minHeight: total > 0 ? '3px' : '0',
                  display: 'flex', flexDirection: 'column', justifyContent: 'flex-end',
                  transformOrigin: 'bottom',
                  animationDelay: (index * 22) + 'ms',
                  animationFillMode: 'both',
                  borderRadius: '4px 4px 2px 2px', overflow: 'hidden',
                  transition: 'filter .16s ease',
                },
                onMouseEnter: function (event) { event.currentTarget.style.filter = 'brightness(1.12)' },
                onMouseLeave: function (event) { event.currentTarget.style.filter = 'none' },
              },
                otherShare > 0 ? e('div', { style: { width: '100%', height: (otherShare * 100) + '%', background: COLOR.idle, opacity: 0.6 } }) : null,
                failedShare > 0 ? e('div', { style: { width: '100%', height: (failedShare * 100) + '%', background: accentGradient(COLOR.err) } }) : null,
                successShare > 0 ? e('div', { style: { width: '100%', height: (successShare * 100) + '%', background: accentGradient(COLOR.ok) } }) : null),
              e('span', { style: { fontSize: '9.5px', color: COLOR.text2, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' } }, hour),
            )
          }),
        ),
        // 跨日的日期標記：只在新的一天第一次出現時標一次。
        e('div', {
          style: { display: 'flex', gap: '4px', marginTop: '4px', padding: '0 2px' },
        }, rows.map((row, index) => e(
          'div',
          {
            key: 'd' + index,
            style: {
              flex: '1 1 0', minWidth: 0, fontSize: '10px', color: COLOR.text2,
              whiteSpace: 'nowrap', overflow: 'visible',
              borderLeft: row.dateChanged && index > 0 ? '1px solid ' + COLOR.line2 : 'none',
              paddingLeft: row.dateChanged && index > 0 ? '4px' : 0,
            },
          },
          row.dateChanged && row.bucket.date ? row.bucket.date : '',
        ))),
      )
    }

    /** 表格：黏性表頭 + 懸停整行高亮 + 數值上色。 */
    function Table({ headers, rows }) {
      const headStyle = {
        textAlign: 'left', padding: '9px 12px', color: COLOR.text2, fontWeight: 600,
        borderBottom: '1px solid ' + COLOR.line, whiteSpace: 'nowrap',
        position: 'sticky', top: 0, background: COLOR.surface, zIndex: 1,
      }
      function cellStyle(cellIndex) {
        return {
          padding: '9px 12px', whiteSpace: 'nowrap', color: COLOR.text,
          textAlign: cellIndex === 0 ? 'left' : 'right',
          fontVariantNumeric: 'tabular-nums',
          fontFamily: cellIndex === 0 ? 'ui-monospace, Menlo, Consolas, monospace' : 'inherit',
        }
      }
      const headRow = e('tr', null, (headers || []).map((head, index) => e('th', { key: 'h' + index, style: headStyle }, head)))
      const bodyRows = (rows || []).map((row, rowIndex) => {
        // 每一格可以自帶樣式（表格元件傳入的可能是 {text, color, bold, title}）。
        const cells = row.map((cell, cellIndex) => {
          const isRich = cell && typeof cell === 'object' && 'text' in cell
          const text = isRich ? cell.text : cell
          const style = cellStyle(cellIndex)
          if (isRich && cell.color) style.color = cell.color
          if (isRich && cell.bold) style.fontWeight = 700
          if (isRich && cell.truncate) {
            style.maxWidth = cell.truncate
            style.overflow = 'hidden'
            style.textOverflow = 'ellipsis'
            style.whiteSpace = 'nowrap'
          }
          return e('td', { key: 'c' + cellIndex, style, title: isRich && cell.title ? cell.title : undefined }, text)
        })
        return e('tr', {
          key: 'r' + rowIndex,
          style: { transition: 'background .14s ease' },
          onMouseEnter: function (event) { event.currentTarget.style.background = tint(COLOR.brand, 5) },
          onMouseLeave: function (event) { event.currentTarget.style.background = 'transparent' },
        }, cells)
      })
      return e(
        'div',
        { style: { maxHeight: '320px', overflow: 'auto', border: '1px solid ' + COLOR.line, borderRadius: '12px' } },
        e(
          'table',
          { style: { width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '12.5px' } },
          e('thead', null, headRow),
          e('tbody', null, bodyRows),
        ),
      )
    }

    /** 骨架屏（載入中）。 */
    function Skeleton() {
      const bar = (width, height) => e('div', {
        style: {
          width: width, height: height, borderRadius: '6px',
          background: 'linear-gradient(90deg, ' + COLOR.surface2 + ' 25%, ' + tint(COLOR.brand, 7) + ' 37%, ' + COLOR.surface2 + ' 63%)',
          backgroundSize: '640px 100%',
          animation: 'dshk-shimmer 1.4s linear infinite',
        },
      })
      return e(
        'div',
        { className: 'dshk-metrics' },
        Array.from({ length: 12 }, (unused, index) => e(
          'div',
          { key: 'sk' + index, style: { border: '1px solid ' + COLOR.line, borderRadius: '14px', padding: '14px 16px' } },
          bar('58%', '11px'),
          e('div', { style: { height: '8px' } }),
          bar('76%', '26px'),
        )),
      )
    }

    // =====================================================================
    // 面板
    // =====================================================================
    function makePanel(t) {
      const panelStyle = {
        border: '1px solid ' + COLOR.line, borderRadius: '16px',
        background: COLOR.surface, padding: '14px 16px', marginTop: '10px',
        boxShadow: '0 1px 2px ' + tint(COLOR.brand, 5),
      }
      const titleStyle = {
        display: 'flex', alignItems: 'center', gap: '9px',
        margin: '0 0 14px', fontSize: '14px', fontWeight: 650, color: COLOR.text,
      }
      const noteStyle = { margin: '10px 0 0', fontSize: '11.5px', lineHeight: '17px', color: COLOR.text2, whiteSpace: 'pre-wrap' }
      const emptyStyle = { color: COLOR.text2, fontSize: '12.5px', margin: 0, padding: '18px 0', textAlign: 'center' }

      function PanelTitle({ children, color, extra }) {
        const accent = color || COLOR.brand
        return e('h3', { style: titleStyle },
          e('i', {
            style: {
              width: '4px', height: '16px', borderRadius: '3px',
              background: accentGradient(accent), display: 'inline-block', flex: 'none',
            },
          }),
          e('span', null, children),
          extra || null,
        )
      }

      function Kv({ rows }) {
        const visible = (rows || []).filter((row) => row[1] !== null && row[1] !== undefined && row[1] !== '')
        if (!visible.length) return null
        return e(
          'dl',
          { style: { display: 'grid', gridTemplateColumns: 'auto auto', gap: '6px 18px', margin: 0, fontSize: '12.5px' } },
          visible.map((row, index) => e(
            React.Fragment,
            { key: 'kv' + index },
            e('dt', { style: { color: COLOR.text2 } }, row[0]),
            // 第三欄是 title（完整內容，懸停可看，例如完整網域）。
            e('dd', {
              title: row[2] || undefined,
              style: {
                margin: 0, fontWeight: 600, textAlign: 'right',
                fontVariantNumeric: 'tabular-nums', color: COLOR.text,
              },
            }, row[1]),
          )),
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
          return fetch('/plugins/dsh-kestra/dashboard', { headers: { accept: 'application/json' } })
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

        /**
         * 把 Kestra 的連線設定複製到剪貼板。
         *
         * 這是唯一會把認證交給瀏覽器的動作：使用者按下按鈕 → 宿主才回設定
         * （POST + 自訂標頭，見 lib/index.js 的 handleExport）→ 寫進剪貼板。
         */
        function onCopySettings() {
          fetch(EXPORT_ROUTE, {
            method: 'POST',
            headers: { 'X-DSH-Kestra': 'export', 'content-type': 'application/json' },
            body: '{}',
          })
            .then((res) => res.json())
            .then((payload) => {
              if (!payload || payload.ok !== true) throw new Error((payload && payload.error) || 'export failed')
              return navigator.clipboard.writeText(JSON.stringify(payload, null, 2))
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

        // 版面：頁首 + 指標卡固定在頂部，下面獨立捲動。
        // 寬度撐滿（不設 maxWidth，避免右側留一大塊空白）；高度用 maxHeight 而非
        // height —— 內容短時面板跟著收縮（底部不留空），內容長時才捲動。
        // 左右留白 32px（左）／47px（右），上 25px，下 32px（捲動區的 paddingBottom）。
        const wrapper = {
          display: 'flex', flexDirection: 'column',
          maxHeight: 'calc(100vh - 72px)', minHeight: 0,
          padding: '25px 47px 0', fontFamily: 'inherit', fontSize: '14px', lineHeight: '20px',
          color: COLOR.text, width: '100%', boxSizing: 'border-box',
        }
        // 固定區：頁首 + 兩行指標卡。捲動時它們不動，下面的內容在它們底下捲。
        const stickyStyle = {
          position: 'sticky', top: 0, zIndex: 5, flex: 'none',
          background: COLOR.base,
          paddingBottom: '10px',
          borderBottom: '1px solid ' + COLOR.line,
          boxShadow: '0 4px 12px ' + tint(COLOR.brand, 5),
        }
        const scrollStyle = {
          flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overflowX: 'hidden',
          paddingRight: '2px', paddingBottom: '32px',
          scrollbarWidth: 'thin', scrollbarColor: tint(COLOR.brand, 22) + ' transparent',
          overscrollBehavior: 'contain',
        }

        // ---- 頁首 ----
        const failed = payload && payload.ok === true && payload.backend
          ? (payload.backend.executions && payload.backend.executions.window
            ? payload.backend.executions.window.failed || 0
            : 0)
          : 0
        const statusColor = failed > 0 ? COLOR.warn : COLOR.ok
        const statusText = failed > 0 ? t('degraded') : t('healthy')

        const titleBlock = e(
          'div',
          null,
          e('h2', {
            style: {
              margin: 0, fontSize: '22px', lineHeight: '28px', fontWeight: 700,
              letterSpacing: '-0.02em', color: COLOR.text,
            },
          }, t('title')),
          e('p', { style: { margin: '4px 0 0', fontSize: '12.5px', color: COLOR.text2 } },
            t('subtitle'),
            payload && payload.generated_at
              ? e('span', { style: { marginLeft: '10px' } }, t('generated') + ' ' + when(payload.generated_at))
              : null,
            payload && payload.backend && payload.backend.instance
              ? e('span', { style: { marginLeft: '10px' } },
                [payload.backend.instance.version, payload.backend.instance.edition].filter(Boolean).join(' · '))
              : null),
        )

        const statusPill = e(
          'span',
          {
            title: statusText,
            style: {
              display: 'inline-flex', alignItems: 'center', gap: '7px',
              padding: '5px 11px', borderRadius: '999px',
              border: '1px solid ' + tint(statusColor, 40),
              background: tint(statusColor, 10),
              color: statusColor, fontSize: '11.5px', fontWeight: 600,
              maxWidth: '190px', minWidth: 0,
            },
          },
          e('span', {
            className: 'dshk-pulse-dot',
            style: {
              width: '7px', height: '7px', borderRadius: '50%', background: statusColor,
              animation: 'dshk-pulse 1.9s ease-in-out infinite', flex: 'none',
            },
          }),
          e('span', { style: ELLIPSIS }, statusText),
        )

        const countdownText = t('nextRefresh') + ' ' + countdown((5 * 60 * 1000 - (now - refreshedAt.current)) / 1000)
        const countdownSpan = e(
          'span',
          { style: { fontSize: '11.5px', color: COLOR.text2, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } },
          countdownText,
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
            statusPill, countdownSpan, copyButton, refreshButton),
        )

        if (!payload) {
          return e(
            'div',
            { style: wrapper, 'data-tick': String(tick) },
            e('style', { dangerouslySetInnerHTML: { __html: ANIMATION_CSS } }),
            e('div', { style: stickyStyle },
              header,
              e(Skeleton),
            ),
            e('div', { style: scrollStyle }),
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
                e(PanelTitle, { color: COLOR.err }, t('errorTitle')),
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
        const executions = backend.executions || {}
        const win = executions.window || {}
        const all = executions.all_time || {}
        const summary = backend.summary || {}
        const flows = backend.flows || {}
        const instance = backend.instance || {}
        const byNamespace = backend.by_namespace || {}
        const hourly = backend.hourly || []
        const trend = hourly.map((bucket) => bucket.total || 0)

        // 取不到的欄位整張卡不畫（值為 null/undefined 就略過）。
        // 每張卡給不同的強調色，看板上不會一片綠。
        const cards = [
          { label: t('executions'), raw: win.total, sub: t('dataWindow') + ' ' + ((backend.window && backend.window.hours) || 24) + t('unitHour'), trend: trend, kind: 'brand' },
          { label: t('successRate'), raw: win.success_ratio, format: 'ratio', kind: failed > 0 ? 'warn' : 'ok', sub: num(win.success) + ' ' + t('ofTotal') },
          { label: t('failed'), raw: win.failed, kind: failed > 0 ? 'err' : 'ok' },
          { label: t('running'), raw: win.running, kind: 'brand' },
          { label: t('pending'), raw: win.pending, kind: 'warn' },
          { label: t('allTime'), raw: all.total, kind: 'idle' },
          { label: t('activeFlows'), raw: summary.active_flows, kind: 'ok' },
          { label: t('flows'), raw: flows.total, kind: 'idle' },
          { label: t('rate'), raw: summary.rate_per_minute, format: (v) => Number(v).toFixed(2) + ' ' + t('perMinute'), kind: 'brand' },
          { label: t('avg'), raw: summary.avg_duration_s, format: (v) => secs(v), kind: 'idle' },
          { label: t('p50'), raw: summary.p50_duration_s, format: (v) => secs(v), kind: 'warn' },
          { label: t('p95'), raw: summary.p95_duration_s, format: (v) => secs(v), kind: 'err' },
        ].filter((card) => card.raw !== null && card.raw !== undefined)

        const namespaceRows = Object.keys(byNamespace).map((namespace) => {
          const counters = byNamespace[namespace]
          const ratio = counters.success_ratio
          return [
            namespace,
            num(counters.total),
            { text: num(counters.success), color: COLOR.ok },
            counters.failed > 0
              ? { text: num(counters.failed), color: COLOR.err, bold: true }
              : { text: num(counters.failed), color: COLOR.text2 },
            {
              text: pct(ratio),
              color: ratio === null || ratio === undefined ? COLOR.text2
                : ratio >= 0.999 ? COLOR.ok : ratio >= 0.9 ? COLOR.warn : COLOR.err,
              bold: true,
            },
          ]
        })

        const flowRows = (backend.top_flows || []).map((flow) => {
          const ratio = flow.success_ratio
          const fullName = flow.namespace + '.' + flow.flow_id
          return [
            { text: fullName, title: fullName, truncate: '190px' },
            num(flow.total),
            flow.failed > 0
              ? { text: num(flow.failed), color: COLOR.err, bold: true }
              : { text: num(flow.failed), color: COLOR.text2 },
            {
              text: pct(ratio),
              color: ratio === null || ratio === undefined ? COLOR.text2
                : ratio >= 0.999 ? COLOR.ok : ratio >= 0.9 ? COLOR.warn : COLOR.err,
              bold: true,
            },
            when(flow.last_run),
          ]
        })

        return e(
          'div',
          { style: wrapper, 'data-tick': String(tick) },
          e('style', { dangerouslySetInnerHTML: { __html: ANIMATION_CSS } }),

          // ---- 固定區：頁首 + 指標卡（兩行六個）----
          e('div', { style: stickyStyle },
            header,
            e('div', { className: 'dshk-metrics' }, cards.map((card, index) => e(StatCard, {
              key: 'c' + index,
              label: card.label,
              value: card.raw,
              format: card.format,
              sub: card.sub,
              kind: card.kind,
              trend: card.trend,
              delay: index * 34,
            }))),
          ),

          // ---- 捲動區：其餘內容 ----
          e('div', { style: scrollStyle },
          // ---- 圓環 + 分佈 ----
          e('div', {
            style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '14px' },
          },
            e('div', { className: 'dshk-anim-rise', style: { ...panelStyle, animationDelay: '120ms' } },
              e(PanelTitle, { color: COLOR.ok }, t('states')),
              e('div', { style: { display: 'flex', gap: '22px', alignItems: 'center', flexWrap: 'wrap' } },
                e(Donut, { ratio: win.success_ratio, center: pct(win.success_ratio, 1), caption: t('successRate') }),
                e(Kv, {
                  rows: [
                    [t('executions'), num(win.total)],
                    [t('success'), num(win.success)],
                    [t('failed'), failed > 0 ? e('span', { style: { color: COLOR.err, fontWeight: 700 } }, num(failed)) : num(win.failed)],
                    [t('version'), instance.version || null],
                    // 實例名稱 = 設定裡的域名首段（aife-kestra.saas.feg.cn → aife-kestra）。
                    // 拿不到時退回 edition，title 放完整網域。
                    [t('instance'), instance.name || instance.edition || null, instance.host || null],
                  ],
                }))),
            e('div', { className: 'dshk-anim-rise', style: { ...panelStyle, animationDelay: '170ms' } },
              e(PanelTitle, { color: COLOR.warn }, t('states') + ' · ' + t('dataWindow')),
              e(Distribution, { counters: win, t: t }),
              e('div', { style: { height: '14px' } }),
              e(Kv, {
                rows: [
                  [t('namespace'), (backend.namespaces || []).join(', ') || null],
                  [t('dataWindow'), ((backend.window && backend.window.hours) || 24) + ' ' + t('unitHour')],
                  [t('fetched'), backend.window && backend.window.executions_fetched !== null && backend.window.executions_fetched !== undefined
                    ? num(backend.window.executions_fetched) + ' / ' + num(backend.window.executions_total) : null],
                ],
              }))),

          // ---- 每小時趨勢 ----
          e('div', { className: 'dshk-anim-rise', style: { ...panelStyle, animationDelay: '220ms' } },
            e(PanelTitle, { color: COLOR.brand }, t('hourly')),
            hourly.length ? e(Hourly, { buckets: hourly }) : e('p', { style: emptyStyle }, t('noData'))),

          // ---- 按命名空間 ----
          e('div', { className: 'dshk-anim-rise', style: { ...panelStyle, animationDelay: '270ms' } },
            e(PanelTitle, { color: COLOR.idle }, t('byNamespace')),
            namespaceRows.length
              ? e(Table, { headers: [t('namespace'), t('total'), t('success'), t('failed'), t('successRate')], rows: namespaceRows })
              : e('p', { style: emptyStyle }, t('noExecutions'))),

          // ---- Top flows ----
          e('div', { className: 'dshk-anim-rise', style: { ...panelStyle, animationDelay: '320ms' } },
            e(PanelTitle, { color: COLOR.ok }, t('topFlows')),
            flowRows.length
              ? e(Table, { headers: ['Flow', t('total'), t('failed'), t('successRate'), t('lastRun')], rows: flowRows })
              : e('p', { style: emptyStyle }, t('noExecutions'))),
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
