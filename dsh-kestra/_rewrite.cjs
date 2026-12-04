const fs=require('fs');
const lines=fs.readFileSync('lib/client.js','utf8').split(/\r?\n/);
const block = `        // ---- 頁首 ----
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
          e(IconCheck),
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
        )`;
const out = lines.slice(0, 808).concat(block.split('\n'), lines.slice(900));
fs.writeFileSync('lib/client.js', out.join('\n'));
console.log('已重寫 header 區塊');
