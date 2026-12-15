// seg.mjs —— 中文分词（正向最大匹配 + 2 字兜底）
//
// 为什么需要它：2 字硬切会产生「着我」「我躺」这种跨词边界的碎片，
// 它们当查询词就会带来噪声。
//
// 策略：
//   1. 词典最长匹配（jieba 常用词）
//   2. 匹配不上的连续中文段 → 在该段内退化成 2 字（保住召回，不跨词边）
//
// 词典：data/dict.txt，每行 "词 频次"。无第三方依赖。

import fs from 'node:fs';

let DICT = null;
let MAXLEN = 2;

export function loadDict(file) {
  if (DICT) return DICT;
  DICT = new Map();
  if (!fs.existsSync(file)) return DICT;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    const sp = line.indexOf(' ');
    if (sp < 0) continue;
    const w = line.slice(0, sp);
    const f = Number(line.slice(sp + 1)) || 1;
    if (w.length < 2) continue;
    DICT.set(w, f);
    if (w.length > MAXLEN) MAXLEN = w.length;
  }
  return DICT;
}

// ★ W20 2026-12-15：词典文件变了重建时用（否则 loadDict 永远只认第一次那份）
export function resetDict() { DICT = null; MAXLEN = 2; }

function twoGrams(s) {
  const out = [];
  for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
  if (s.length === 1) out.push(s);
  return out;
}

// 这个词在不在词典里（不在 = 分词兜底切出来的碎片）
export function inDict(w) { return !!(DICT && DICT.has(w)); }

export function loaded() { return !!(DICT && DICT.size); }

export function segment(text) {
  const s = String(text || '');
  const out = [];
  let i = 0;
  let pending = '';                    // 攒着"没匹配上"的中文

  const flush = () => {
    if (pending) { out.push(...twoGrams(pending)); pending = ''; }
  };

  while (i < s.length) {
    let matched = null;
    const maxTry = Math.min(MAXLEN, s.length - i);
    for (let L = maxTry; L >= 2; L--) {
      const w = s.slice(i, i + L);
      if (DICT && DICT.has(w)) { matched = w; break; }
    }
    if (matched) {
      flush();
      out.push(matched);
      i += matched.length;
      continue;
    }
    const ch = s[i];
    if (/[\u4e00-\u9fa5]/.test(ch)) { pending += ch; i += 1; continue; }
    flush();
    const m = s.slice(i).match(/^[A-Za-z0-9_]+/);
    if (m) { out.push(m[0].toLowerCase()); i += m[0].length; continue; }
    i += 1;
  }
  flush();
  return out;
}

// 查询用：长度 >= 2 的词，去重
export function queryWords(text) {
  return [...new Set(segment(text).filter((w) => w.length >= 2))];
}