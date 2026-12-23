// Client half of the read-only "年轮" status view.
// Registers one localized entry in the Conversation view tab row and reads
// status data from this package's single Host endpoint. No memory writes.

window.__ModuleLoader__.load({
  id: '@local/yearring',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const NS = 'yearring.status';
    const ENDPOINT = '/yearring-status';

    const ZH = {
      'tab': '年轮',
      'title': '年轮',
      'subtitle': '年轮记忆系统的只读状态。打开这一页或点「刷新」时重新读取，不改动记忆。',
      'readonly': '只读',
      'refresh': '刷新',
      'refreshing': '正在读取…',
      'loading': '正在读取年轮状态…',
      'error.title': '暂时读不到年轮状态',
      'error.refreshFailed': '刷新失败：{reason}',
      'error.retry': '重试',
      'empty.title': '还没有找到年轮的数据',
      'empty.body': '这个面板只读取年轮的本地数据，不会创建或修改记忆。等年轮收录了第一份记忆、建好索引，这里就会出现数字。',
      'stats.collected': '已收录',
      'stats.collectedUnit': '条',
      'stats.collectedHint': '原话已收进记忆库',
      'stats.searchable': '可检索',
      'stats.searchableUnit': '条',
      'stats.searchableHint': '已在检索索引里',
      'stats.pending': '等待索引',
      'stats.pendingUnit': '条',
      'stats.pendingHint': '等下一次建立索引',
      'health.title': '检索通道',
      'health.literal': '字面检索',
      'health.vector': '向量检索',
      'health.basis': '按索引文件和运行时是否齐备判断。',
      'health.builtAt': '索引建于 {time}',
      'health.literalReady': '索引可读',
      'health.vectorDetail': '{count} 条向量 · {dim} 维 · 运行时已就绪',
      'health.vectorOff': '还没有建立向量索引',
      'status.ok': '正常',
      'status.bad': '异常',
      'status.off': '未启用',
      'status.unknown': '未知',
      'issue.missing-index': '缺少字面索引 facetindex.tsv',
      'issue.empty-index': '字面索引是空的',
      'issue.index-read-failed': '读不了字面索引',
      'issue.no-probe-word': '索引里没有可探测的主题词',
      'issue.probe-failed': '字面索引探测失败',
      'issue.incomplete-files': '向量文件不完整（vectors.json / vectors.f16）',
      'issue.bad-meta': '向量元数据损坏（vectors.json）',
      'issue.size-mismatch': '向量文件大小与元数据对不上',
      'issue.empty-vectors': '向量库是空的',
      'issue.missing-runtime': '缺少嵌入运行时（embed-venv 或 embed.py）',
      'issue.missing-model': '缺少嵌入模型文件',
      'sync.title': '最近同步',
      'sync.none': '还没有同步记录',
      'sync.indexedAt': '索引建于 {time}',
      'recall.title': '最近一次召回',
      'recall.badge': '只读探测',
      'recall.time': '耗时',
      'recall.timeUnit': 'ms',
      'recall.hits': '命中',
      'recall.hitsUnit': '条',
      'recall.probe': '用字面索引查了一次现有的主题词「{word}」。只读，不改动记忆。',
      'recall.failedReason': '这次召回探测没有完成：{reason}',
      'recall.failed': '这次召回探测没有完成。',
      'footer': '本次读取于 {time} · 只读',
    };

    const EN = {
      'tab': 'Yearring',
      'title': 'Yearring',
      'subtitle': 'Read-only status of the Yearring memory system. It is re-read when this tab is opened or Refresh is clicked; memory is never changed.',
      'readonly': 'Read-only',
      'refresh': 'Refresh',
      'refreshing': 'Reading…',
      'loading': 'Reading Yearring status…',
      'error.title': 'Yearring status is not readable right now',
      'error.refreshFailed': 'Refresh failed: {reason}',
      'error.retry': 'Retry',
      'empty.title': 'No Yearring data found yet',
      'empty.body': 'This panel only reads Yearring’s local data and never creates or edits memories. Numbers will appear once Yearring has stored its first memories and built an index.',
      'stats.collected': 'Collected',
      'stats.collectedUnit': 'entries',
      'stats.collectedHint': 'original messages stored',
      'stats.searchable': 'Searchable',
      'stats.searchableUnit': 'entries',
      'stats.searchableHint': 'covered by the search index',
      'stats.pending': 'Awaiting index',
      'stats.pendingUnit': 'entries',
      'stats.pendingHint': 'waiting for the next index build',
      'health.title': 'Search channels',
      'health.literal': 'Literal search',
      'health.vector': 'Vector search',
      'health.basis': 'Checked from index files and runtime readiness.',
      'health.builtAt': 'Index built {time}',
      'health.literalReady': 'Index is readable',
      'health.vectorDetail': '{count} vectors · {dim} dims · runtime ready',
      'health.vectorOff': 'No vector index has been built yet',
      'status.ok': 'Healthy',
      'status.bad': 'Problem',
      'status.off': 'Off',
      'status.unknown': 'Unknown',
      'issue.missing-index': 'Literal index facetindex.tsv is missing',
      'issue.empty-index': 'The literal index is empty',
      'issue.index-read-failed': 'The literal index cannot be read',
      'issue.no-probe-word': 'No probe topic found in the index',
      'issue.probe-failed': 'The literal index probe failed',
      'issue.incomplete-files': 'Vector files are incomplete (vectors.json / vectors.f16)',
      'issue.bad-meta': 'Vector metadata is damaged (vectors.json)',
      'issue.size-mismatch': 'Vector file size does not match its metadata',
      'issue.empty-vectors': 'The vector store is empty',
      'issue.missing-runtime': 'Embedding runtime is missing (embed-venv or embed.py)',
      'issue.missing-model': 'Embedding model files are missing',
      'sync.title': 'Last sync',
      'sync.none': 'No sync recorded yet',
      'sync.indexedAt': 'Index built {time}',
      'recall.title': 'Last recall',
      'recall.badge': 'Read-only probe',
      'recall.time': 'Time',
      'recall.timeUnit': 'ms',
      'recall.hits': 'Hits',
      'recall.hitsUnit': 'hits',
      'recall.probe': 'Looked up one existing topic word “{word}” in the literal index. Read-only; nothing was changed.',
      'recall.failedReason': 'The recall probe did not complete: {reason}',
      'recall.failed': 'The recall probe did not complete.',
      'footer': 'Read at {time} · read-only',
    };

    const CSS = [
      '.yrp-root{height:100%;width:100%;box-sizing:border-box;overflow-y:auto;padding:24px 28px 44px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.55;}',
      '.yrp-root *{box-sizing:border-box;}',
      '.yrp-inner{max-width:980px;margin:0 auto;}',
      '.yrp-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:18px;}',
      '.yrp-heading{min-width:0;}',
      '.yrp-title{margin:0;font-size:21px;font-weight:600;line-height:1.3;letter-spacing:.01em;}',
      '.yrp-sub{margin:5px 0 0;color:var(--dsw-alias-label-secondary);font-size:12.5px;}',
      '.yrp-actions{display:flex;align-items:center;gap:8px;flex:none;padding-top:2px;}',
      '.yrp-badge{display:inline-flex;align-items:center;padding:3px 9px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:1.4;white-space:nowrap;}',
      '.yrp-btn{display:inline-flex;align-items:center;gap:6px;font:inherit;font-size:12.5px;line-height:1.4;padding:5px 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);cursor:pointer;}',
      '.yrp-btn:hover{border-color:var(--dsw-alias-brand-primary);}',
      '.yrp-btn:disabled{cursor:default;opacity:.65;}',
      '.yrp-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}',
      '.yrp-spinner{width:12px;height:12px;border-radius:50%;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);animation:yrp-spin .8s linear infinite;flex:none;}',
      '@keyframes yrp-spin{to{transform:rotate(360deg);}}',
      '@media (prefers-reduced-motion:reduce){.yrp-spinner{animation:none;}}',
      '.yrp-grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;}',
      '.yrp-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:12px;align-items:stretch;}',
      '.yrp-card{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:14px 16px;min-width:0;}',
      '.yrp-stat-label{display:flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary);font-size:12px;}',
      '.yrp-stat-value{margin-top:3px;font-size:29px;font-weight:600;line-height:1.25;letter-spacing:-.01em;font-variant-numeric:tabular-nums;}',
      '.yrp-stat-unit{margin-left:6px;font-size:12px;font-weight:400;color:var(--dsw-alias-label-secondary);}',
      '.yrp-stat-hint{margin-top:2px;font-size:11.5px;color:var(--dsw-alias-label-secondary);}',
      '.yrp-sec-title{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:.04em;color:var(--dsw-alias-label-secondary);}',
      '.yrp-row{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;padding:10px 0;}',
      '.yrp-row + .yrp-row{border-top:1px solid var(--dsw-alias-border-l1);}',
      '.yrp-row:last-child{padding-bottom:2px;}',
      '.yrp-row-main{min-width:0;}',
      '.yrp-row-name{font-size:13px;font-weight:500;}',
      '.yrp-row-detail{margin-top:1px;font-size:11.5px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;}',
      '.yrp-note{margin:10px 0 0;font-size:11.5px;color:var(--dsw-alias-label-secondary);}',
      '.yrp-status{display:inline-flex;align-items:center;gap:6px;flex:none;font-size:12.5px;font-weight:500;line-height:1.5;white-space:nowrap;}',
      '.yrp-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-idle-primary);flex:none;}',
      '.yrp-tone-ok{color:var(--dsw-alias-state-success-primary);}',
      '.yrp-tone-ok .yrp-dot{background:var(--dsw-alias-state-success-primary);}',
      '.yrp-tone-bad{color:var(--dsw-alias-state-error-primary);}',
      '.yrp-tone-bad .yrp-dot{background:var(--dsw-alias-state-error-primary);}',
      '.yrp-tone-off,.yrp-tone-unknown{color:var(--dsw-alias-state-idle-primary);}',
      '.yrp-tone-off .yrp-dot,.yrp-tone-unknown .yrp-dot{background:var(--dsw-alias-state-idle-primary);}',
      '.yrp-sync-value{margin-top:6px;font-size:22px;font-weight:600;line-height:1.3;letter-spacing:-.01em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;}',
      '.yrp-recall-head{display:flex;align-items:center;gap:8px;margin-bottom:8px;font-size:12px;font-weight:600;letter-spacing:.04em;color:var(--dsw-alias-label-secondary);}',
      '.yrp-recall-badge{font-size:11px;font-weight:500;letter-spacing:0;padding:1px 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);}',
      '.yrp-metrics{display:flex;flex-wrap:wrap;gap:12px 40px;align-items:flex-end;}',
      '.yrp-metric{min-width:110px;}',
      '.yrp-metric-label{font-size:11.5px;color:var(--dsw-alias-label-secondary);}',
      '.yrp-metric-value{display:flex;align-items:baseline;gap:5px;margin-top:1px;font-size:28px;font-weight:600;line-height:1.25;letter-spacing:-.01em;font-variant-numeric:tabular-nums;}',
      '.yrp-metric-unit{font-size:12px;font-weight:400;color:var(--dsw-alias-label-secondary);letter-spacing:0;}',
      '.yrp-banner{margin-bottom:12px;padding:9px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);font-size:12.5px;}',
      '.yrp-banner-error{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);}',
      '.yrp-state-card{padding:26px 18px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:12.5px;}',
      '.yrp-state-title{margin:0 0 4px;font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary);}',
      '.yrp-state-body{margin:0 auto;max-width:560px;}',
      '.yrp-state-actions{margin-top:12px;}',
      '.yrp-footer{margin-top:16px;text-align:right;font-size:11px;color:var(--dsw-alias-label-secondary);}',
      '@media (max-width:760px){.yrp-root{padding:18px 16px 36px;}.yrp-grid3,.yrp-grid2{grid-template-columns:1fr;}.yrp-head{flex-wrap:wrap;}.yrp-actions{padding-top:0;}}',
    ].join('\n');

    function pad2(n) {
      return String(n).padStart(2, '0');
    }

    function fmtNum(value) {
      if (value === null || value === undefined) return '—';
      const n = Number(value);
      if (!Number.isFinite(n)) return '—';
      return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    }

    function fmtDateTime(iso) {
      if (!iso) return null;
      const d = new Date(iso);
      if (!Number.isFinite(d.getTime())) return null;
      return (
        d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
        ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds())
      );
    }

    function fmtClock(iso) {
      const full = fmtDateTime(iso);
      return full ? full.slice(11) : '—';
    }

    function fill(template, values) {
      let out = String(template);
      for (const key of Object.keys(values || {})) {
        out = out.split('{' + key + '}').join(String(values[key]));
      }
      return out;
    }

    function issueText(t, issue) {
      if (!issue) return '';
      const key = 'issue.' + issue;
      const text = t(key);
      return typeof text === 'string' && text && text !== key ? text : String(issue);
    }

    function RefreshIcon() {
      return h(
        'svg',
        {
          viewBox: '0 0 24 24', width: 13, height: 13, fill: 'none', stroke: 'currentColor',
          strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
        },
        h('path', { d: 'M21 12a9 9 0 1 1-2.64-6.36' }),
        h('path', { d: 'M21 3v6h-6' }),
      );
    }

    function StatusBadge(props) {
      const cls = 'yrp-status yrp-tone-' + (props.state || 'unknown');
      return h('span', { className: cls }, h('span', { className: 'yrp-dot', 'aria-hidden': true }), h('span', null, props.label));
    }

    function StatCard(props) {
      return h(
        'div',
        { className: 'yrp-card', role: 'group', 'aria-label': props.label },
        h('div', { className: 'yrp-stat-label' }, props.label),
        h(
          'div',
          { className: 'yrp-stat-value' },
          h('span', null, props.value),
          props.unit ? h('span', { className: 'yrp-stat-unit' }, props.unit) : null,
        ),
        h('div', { className: 'yrp-stat-hint' }, props.hint),
      );
    }

    function HealthRow(props) {
      return h(
        'div',
        { className: 'yrp-row' },
        h(
          'div',
          { className: 'yrp-row-main' },
          h('div', { className: 'yrp-row-name' }, props.name),
          props.detail ? h('div', { className: 'yrp-row-detail' }, props.detail) : null,
        ),
        h(StatusBadge, { state: props.state, label: props.label }),
      );
    }

    function buildView(t, data) {
      const counts = data.counts || {};
      const literal = data.literal || { state: 'unknown' };
      const vector = data.vector || { state: 'unknown' };
      const sync = data.sync || {};
      const recall = data.recall || null;
      const recallOk = !!(recall && recall.ok === true);

      const literalDetail =
        literal.state === 'ok'
          ? (literal.indexedAt ? fill(t('health.builtAt'), { time: fmtDateTime(literal.indexedAt) || literal.indexedAt }) : t('health.literalReady'))
          : (literal.state === 'bad' ? issueText(t, literal.issue) : '');

      let vectorDetail = '';
      if (vector.state === 'ok') {
        vectorDetail = fill(t('health.vectorDetail'), { count: fmtNum(vector.count), dim: fmtNum(vector.dim) });
      } else if (vector.state === 'bad') {
        vectorDetail = issueText(t, vector.issue);
      } else if (vector.state === 'off') {
        vectorDetail = t('health.vectorOff');
      }

      const syncText = sync.lastSyncAt ? fmtDateTime(sync.lastSyncAt) : t('sync.none');
      const builtText = literal.indexedAt ? fmtDateTime(literal.indexedAt) : null;

      let recallDetail;
      if (recallOk) {
        recallDetail = fill(t('recall.probe'), { word: recall.word });
      } else {
        const reason = recall && recall.reason ? issueText(t, recall.reason) : '';
        recallDetail = reason ? fill(t('recall.failedReason'), { reason }) : t('recall.failed');
      }

      return h(
        React.Fragment,
        null,
        h(
          'div',
          { className: 'yrp-grid3' },
          h(StatCard, {
            label: t('stats.collected'), value: fmtNum(counts.collected), unit: t('stats.collectedUnit'), hint: t('stats.collectedHint'),
          }),
          h(StatCard, {
            label: t('stats.searchable'), value: fmtNum(counts.searchable), unit: t('stats.searchableUnit'), hint: t('stats.searchableHint'),
          }),
          h(StatCard, {
            label: t('stats.pending'), value: fmtNum(counts.pendingIndex), unit: t('stats.pendingUnit'), hint: t('stats.pendingHint'),
          }),
        ),
        h(
          'div',
          { className: 'yrp-grid2' },
          h(
            'section',
            { className: 'yrp-card', 'aria-label': t('health.title') },
            h('h3', { className: 'yrp-sec-title' }, h('span', null, t('health.title'))),
            h(HealthRow, {
              name: t('health.literal'), state: literal.state, label: t('status.' + (literal.state || 'unknown')), detail: literalDetail,
            }),
            h(HealthRow, {
              name: t('health.vector'), state: vector.state, label: t('status.' + (vector.state || 'unknown')), detail: vectorDetail,
            }),
            h('p', { className: 'yrp-note' }, t('health.basis')),
          ),
          h(
            'section',
            { className: 'yrp-card', 'aria-label': t('sync.title') },
            h('h3', { className: 'yrp-sec-title' }, h('span', null, t('sync.title'))),
            h('div', { className: 'yrp-sync-value' }, syncText),
            builtText ? h('div', { className: 'yrp-row-detail' }, fill(t('sync.indexedAt'), { time: builtText })) : null,
          ),
        ),
        h(
          'section',
          { className: 'yrp-card', style: { marginTop: '12px' }, 'aria-label': t('recall.title') },
          h(
            'div',
            { className: 'yrp-recall-head' },
            h('span', null, t('recall.title')),
            h('span', { className: 'yrp-recall-badge' }, t('recall.badge')),
          ),
          h(
            'div',
            { className: 'yrp-metrics' },
            h(
              'div',
              { className: 'yrp-metric' },
              h('div', { className: 'yrp-metric-label' }, t('recall.time')),
              h('div', { className: 'yrp-metric-value' }, h('span', null, recallOk ? fmtNum(recall.ms) : '—'), h('span', { className: 'yrp-metric-unit' }, t('recall.timeUnit'))),
            ),
            h(
              'div',
              { className: 'yrp-metric' },
              h('div', { className: 'yrp-metric-label' }, t('recall.hits')),
              h('div', { className: 'yrp-metric-value' }, h('span', null, recallOk ? fmtNum(recall.hits) : '—'), h('span', { className: 'yrp-metric-unit' }, t('recall.hitsUnit'))),
            ),
          ),
          h('p', { className: 'yrp-note' }, recallDetail),
        ),
      );
    }

    function YearringPanel(props) {
      const t = props.t;
      const [data, setData] = React.useState(null);
      const [error, setError] = React.useState(null);
      const [loading, setLoading] = React.useState(true);
      const seq = React.useRef(0);
      const inflight = React.useRef(null);

      const load = React.useCallback(function () {
        const id = ++seq.current;
        if (inflight.current) {
          try { inflight.current.abort(); } catch (_) { /* ignore */ }
          inflight.current = null;
        }
        let ctrl = null;
        try { ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null; } catch (_) { ctrl = null; }
        inflight.current = ctrl;
        setLoading(true);
        setError(null);
        fetch(ENDPOINT, {
          method: 'GET',
          cache: 'no-store',
          credentials: 'same-origin',
          headers: { accept: 'application/json' },
          signal: ctrl ? ctrl.signal : undefined,
        })
          .then(function (res) {
            return res.text().then(function (text) {
              let payload = null;
              try { payload = JSON.parse(text); } catch (_) { payload = null; }
              if (!res.ok) {
                const message = payload && payload.error ? String(payload.error) : 'HTTP ' + res.status;
                throw new Error(message);
              }
              if (!payload || typeof payload !== 'object') throw new Error('invalid status response');
              return payload;
            });
          })
          .then(function (payload) {
            if (seq.current !== id) return;
            setData(payload);
            setError(null);
          })
          .catch(function (err) {
            if (err && err.name === 'AbortError') return;
            if (seq.current !== id) return;
            setError(String((err && err.message) || err));
          })
          .then(function () {
            if (seq.current !== id) return;
            setLoading(false);
          });
      }, []);

      React.useEffect(function () {
        load();
        return function () {
          seq.current += 1;
          if (inflight.current) {
            try { inflight.current.abort(); } catch (_) { /* ignore */ }
            inflight.current = null;
          }
        };
      }, [load]);

      const hasData = !!(data && data.found);
      const isEmpty = !!(data && data.found === false);

      let body = null;
      if (!data && error) {
        body = h(
          'div',
          { className: 'yrp-card yrp-state-card', role: 'alert' },
          h('p', { className: 'yrp-state-title' }, t('error.title')),
          h('p', { className: 'yrp-state-body' }, error),
          h(
            'div',
            { className: 'yrp-state-actions' },
            h('button', { type: 'button', className: 'yrp-btn', onClick: load }, t('error.retry')),
          ),
        );
      } else if (!data) {
        body = h(
          'div',
          { className: 'yrp-card yrp-state-card', role: 'status' },
          h('p', { className: 'yrp-state-title' }, t('loading')),
        );
      } else if (isEmpty) {
        body = h(
          'div',
          { className: 'yrp-card yrp-state-card' },
          h('p', { className: 'yrp-state-title' }, t('empty.title')),
          h('p', { className: 'yrp-state-body' }, t('empty.body')),
        );
      } else if (hasData) {
        body = buildView(t, data);
      }

      return h(
        'div',
        { className: 'yrp-root', 'aria-busy': loading ? 'true' : 'false' },
        h('style', null, CSS),
        h(
          'div',
          { className: 'yrp-inner' },
          h(
            'header',
            { className: 'yrp-head' },
            h(
              'div',
              { className: 'yrp-heading' },
              h('h2', { className: 'yrp-title' }, t('title')),
              h('p', { className: 'yrp-sub' }, t('subtitle')),
            ),
            h(
              'div',
              { className: 'yrp-actions' },
              h('span', { className: 'yrp-badge' }, t('readonly')),
              h(
                'button',
                { type: 'button', className: 'yrp-btn', onClick: load, disabled: loading },
                loading ? h('span', { className: 'yrp-spinner', 'aria-hidden': true }) : h(RefreshIcon),
                h('span', null, loading ? t('refreshing') : t('refresh')),
              ),
            ),
          ),
          error && data
            ? h('div', { className: 'yrp-banner yrp-banner-error', role: 'alert' }, fill(t('error.refreshFailed'), { reason: error }))
            : null,
          h('div', null, body),
          data && !isEmpty
            ? h('div', { className: 'yrp-footer' }, fill(t('footer'), { time: fmtClock(data.generatedAt) }))
            : null,
        ),
      );
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'yearring.status: dictionaries');
        const t = ctx.locale.bind(NS);
        function View() {
          return h(YearringPanel, { t });
        }
        ctx.slots.inject('conversation.view', () =>
          ctx.slots.register(
            {
              name: 'conversation.view',
              id: '@local/yearring:status',
              order: 50,
              locale: NS,
              label: () => t('tab'),
            },
            View,
          ),
        );
      },
    };
  },
});
