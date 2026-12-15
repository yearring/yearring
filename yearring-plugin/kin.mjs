// kin.mjs —— 浮现时「这条以前浮过几次」＋「有没有专门回头想过」（2026-12-13 W19 第一步）
//
// 为什么只做这两样：
//   21 条历史浮现重放出来的结论是——大多数问题从来没有下游，硬找答案只会把同话题的东西捞上来冒充。
//   所以这里只报两种 100% 客观的事实：① 它以前浮过几次；② 有没有一节手帐的标题专门点过它。
//
// 老规矩：这里任何函数都不能抛错，出错就返回空。
import fs from 'node:fs';
import path from 'node:path';

const NL = String.fromCharCode(10);

// ── 一、时间线：这条浮过几次 ─────────────────────
let tlCache = null;
let tlSig = '';

export function readTimeline(logPath) {
  try {
    const st = fs.statSync(logPath);
    const sig = String(st.size) + ':' + String(st.mtimeMs);
    if (tlCache && sig === tlSig) return tlCache;
    const map = new Map();
    const raw = fs.readFileSync(logPath, 'utf8');
    for (const ln of raw.split(NL)) {
      if (ln.indexOf('★浮现') < 0) continue;
      if (!/第1层/.test(ln)) continue;
      const m = ln.match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/);
      const k = ln.match(/\s([\u4e00-\u9fa5]+:[0-9a-f]{6,}) id=/);
      if (!m || !k) continue;
      if (!map.has(k[1])) map.set(k[1], []);
      map.get(k[1]).push(m[1]);
    }
    tlCache = map;
    tlSig = sig;
    return map;
  } catch { return new Map(); }
}

export function timelineLine(days) {
  try {
    if (!days || !days.length) return '';
    const tail = days.slice(-3).map((d) => String(d).slice(5)).join(' / ');
    return '这条以前浮过 ' + days.length + ' 次（' + tail + '），这次是第 ' + (days.length + 1) + ' 次';
  } catch { return ''; }
}

// ── 二、专门回头想过的那一节 ────────────────────
const norm = (x) => String(x).replace(/[\s\p{P}\*`>#|「」『』]/gu, '');
const ANS = /(答法|答案|结论|想通|所以|因为|判据|最后我|我现在觉得|改主意)/;

function lcs(a, b) {
  let best = 0;
  const prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let diag = 0;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      if (a[i - 1] === b[j - 1]) { prev[j] = diag + 1; if (prev[j] > best) best = prev[j]; }
      else prev[j] = 0;
      diag = tmp;
    }
  }
  return best;
}

const lbCache = new Map();
let lbSig = '';

export function lookback(jiDir, q) {
  try {
    const qq = String(q || '').trim();
    if (qq.length < 8) return null;
    let sig = '';
    try {
      const names = fs.readdirSync(jiDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f));
      sig = names.length + ':' + names[names.length - 1];
    } catch { return null; }
    if (sig !== lbSig) { lbCache.clear(); lbSig = sig; }
    if (lbCache.has(qq)) return lbCache.get(qq);

    const qn = norm(qq);
    let best = null, bestDay = '';
    const files = fs.readdirSync(jiDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f)).sort();
    for (const f of files) {
      let raw;
      try { raw = fs.readFileSync(path.join(jiDir, f), 'utf8'); } catch { continue; }
      for (const sec of raw.split(/\n(?=## )/)) {
        const lines = sec.split(NL);
        const head = lines[0] || '';
        const hn = norm(head);
        if (hn.length > 60) continue;
        if (lcs(qn, hn) < 8) continue;
        const paras = sec.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter((p) => p.length > 30 && p[0] !== '#');
        if (!paras.length) continue;
        let pick = '', ps = -1;
        for (const p of paras) {
          let s = 0;
          if (ANS.test(p)) s += 0.4;
          if (p[0] === '（' || p[0] === '(') s -= 0.3;
          if (s > ps) { ps = s; pick = p; }
        }
        if (!pick) continue;
        if (f > bestDay) { bestDay = f; best = { day: f.slice(0, 10), text: pick }; }
      }
    }
    const out = best;
    if (lbCache.size > 200) lbCache.clear();
    lbCache.set(qq, out);
    return out;
  } catch { return null; }
}

export function clipText(s, n) {
  try { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; } catch { return ''; }
}
