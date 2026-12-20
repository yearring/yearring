// 由 yearring-plugin/index.js 原样搬出（2026-12-18，适配第1步·绞杀者）
// 只把「怎么把挑好的条目写成一段 surface 文字」搬出来；kinExtra / focusStaleDays 由调用方递。
export function surfaceRender(pick, deps = {}) {
  if (!pick) return null;
  const MAX = 120;
  if (pick.layer === 1) {
    let t = pick.text;
    if (pick.from) t += ' ｜ ' + pick.from;
    if (t.length > MAX - 24) t = t.slice(0, MAX - 24) + '…';
    if (pick.ageDays != null && pick.ageDays >= 2) t += '（挂了 ' + pick.ageDays + ' 天）';
    let extra = '';
    const stale = deps.focusStaleDays ? deps.focusStaleDays() : null;
    if (stale !== null && stale >= 2) {
      extra = '\n（短期专注 ' + stale + ' 天没动，手上那些还准吗）';
    }
    // ★ 2026-12-11：两条线各浮一条，第二条接在后面
    if (pick.also) {
      let t2 = pick.also.text;
      if (pick.also.from) t2 += ' ｜ ' + pick.also.from;
      if (t2.length > MAX - 24) t2 = t2.slice(0, MAX - 24) + '…';
      if (pick.also.ageDays != null && pick.also.ageDays >= 2) t2 += '（挂了 ' + pick.also.ageDays + ' 天）';
      extra += '\n\n另一条线上的｜来源：' + pick.also.kind + '\n' + t2;
    }
    return '<yearring-surface source="plugin:yearring" note="浮现：我自己此刻的状态，不是' + ((deps.names && deps.names.user) || '对方') + '说的话，也不是我要说的话">'
      + '\n来源：' + pick.kind
      + (pick.via ? '（' + pick.via + '）' : '')
      + '\n' + t + extra + (deps.kinExtra ? deps.kinExtra(pick) : '')
      + '\n</yearring-surface>';
  }
  const d = new Date(pick.ev.at);
  let body = String(pick.ev.text || '').replace(/\s+/g, ' ').trim();
  if (body.length > MAX - 34) body = body.slice(0, MAX - 34) + '…';
  return '<yearring-surface source="plugin:yearring" note="浮现：从我这会儿在干的事里想起来的旧事，不是' + ((deps.names && deps.names.user) || '对方') + '说的话">'
    + '\n来源：旧事（「' + pick.q + '」）'
    + '\n时间：' + (d.getMonth() + 1) + '-' + d.getDate() + '  ' + (pick.ev.who || '?')
    + '\n原文：' + body
    + '\n</yearring-surface>';
}
