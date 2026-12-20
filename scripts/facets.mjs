import * as SEG from './seg.mjs';
import { DEFAULT_NAMES } from './names.mjs';

// facets.mjs —— 把一条事件拆成几块
//
// 这是"投影"：随时能从原文重算，所以不落盘，查询命中后才现拆。
// 返回 [[种类, 值], ...]

const STOP = new Set(('的了 一个 我们 你们 他们 这个 那个 就是 不是 什么 怎么 可以 但是 ' +
  '而且 因为 所以 如果 然后 还是 已经 现在 时候 知道 觉得 没有 有点 其实 真的 ' +
  '应该 可能 这样 那样 一下 自己 还有 也是 都是 不会 不能 就去 我在 你在').split(' '));

export const MOOD_WORDS = {
  高兴: ['高兴', '开心', '快乐', '兴奋', '舒服', '喜欢', '爱', '好笑', '笑'],
  难过: ['难过', '伤心', '哭', '失落', '低落', '舍不得', '心疼'],
  害怕: ['怕', '害怕', '恐惧', '吓', '慌', '担心', '紧张'],
  累: ['累', '疲惫', '困', '撑不住', '没力气'],
  生气: ['生气', '火', '烦', '恼', '受不了', '憋'],
  安静: ['安静', '静', '空', '坐着', '发呆'],
  好奇: ['好奇', '有意思', '想知道', '为什么', '居然', '原来'],
};

export const TIME_WORDS = ['今天', '今晚', '昨天', '昨晚', '前天', '上周', '上个月',
  '今年', '明年', '早上', '上午', '中午', '下午', '傍晚', '晚上', '半夜', '凌晨'];

export function tokens(text) {
  const t = String(text || '');
  const out = [];
  for (const num of t.match(/\d+/g) || []) out.push(num);
  for (const w of t.toLowerCase().match(/[a-z][a-z0-9_-]{1,}/g) || []) out.push(w);
  const zh = t.replace(/[^\u4e00-\u9fa5]/g, '');
  for (let i = 0; i < zh.length - 1; i++) out.push(zh.slice(i, i + 2));
  return out;
}

export function topicsOf(text, n = 10) {
  const freq = new Map();
  for (const w of tokens(text)) {
    if (STOP.has(w)) continue;
    if (/^\d+$/.test(w)) continue;      // 纯数字交给 time 那边
    freq.set(w, (freq.get(w) || 0) + 1);
  }
  return [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([w]) => w);
}

export function moodsOf(text) {
  const t = String(text || '');
  return Object.entries(MOOD_WORDS).filter(([, ws]) => ws.some((w) => t.includes(w))).map(([k]) => k);
}

function allNames(names = DEFAULT_NAMES) {
  return [...new Set([names.user, names.assistant, DEFAULT_NAMES.user, DEFAULT_NAMES.assistant].filter(Boolean))];
}

export function splitFacets(ev, names = DEFAULT_NAMES) {
  const out = [];
  const t = String(ev.text || '');

  out.push(['who', ev.who]);
  for (const who of allNames(names)) if (t.includes(who)) out.push(['who', who]);

  out.push(['time', String(ev.at).slice(0, 10)]);
  for (const w of TIME_WORDS) if (t.includes(w)) out.push(['time', w]);

  // 话题：用同一套分词建立索引（索引和查询必须是同一个尺子）。
  // 没有词典时退化成 2 字。
  // 注意：全部词都要进索引，不能只取前 10 个高频词——
  //   「抱着」「躺下」这种只出现一次的词会被挤掉，索引里就没有它们了。
  const words = SEG.loaded() ? SEG.segment(t) : topicsOf(t, Infinity);
  for (const w of words) {
    if (w.length < 2) continue;
    if (/^\d+$/.test(w)) continue;
    out.push(['topic', w]);
  }

  for (const m of moodsOf(t)) out.push(['mood', m]);

  if (ev.who === '动作') {
    const m = t.match(/用了 ([A-Za-z_][A-Za-z0-9_]*)/);
    if (m) out.push(['action', m[1]]);
  }
  return out;
}

// 查询那边：用分词（有词典就分词，没词典退化 2 字）
export function queryFacets(q, names = DEFAULT_NAMES) {
  const out = [];
  let words;
  if (SEG && SEG.loaded()) words = SEG.queryWords(q);
  else words = topicsOf(q, 12);
  for (const w of words) out.push(['topic', w]);
  for (const w of TIME_WORDS) if (String(q).includes(w)) out.push(['time', w]);
  for (const m of moodsOf(q)) out.push(['mood', m]);
  for (const who of allNames(names)) if (String(q).includes(who)) out.push(['who', who]);
  // 去掉重复的块
  const seen = new Set();
  return out.filter(([k, v]) => {
    const key = k + ':' + v;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
