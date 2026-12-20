// 时间按人感觉写——由 index.js 原样搬出（2026-12-18）
// 时间按人感觉写（D148 那套的简化版）
export function whenWord(iso) {  try {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return String(iso || '').slice(0, 10);
    const d = new Date(t);
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    if (sameDay) return '今天 ' + hm;
    const y = new Date(now.getTime() - 86400000);
    if (d.toDateString() === y.toDateString()) return '昨天 ' + hm;
    return (d.getMonth() + 1) + '-' + d.getDate();
  } catch { return '?'; }
}
