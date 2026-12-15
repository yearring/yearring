// encode.mjs —— 整数 id 索引的紧凑编码/解码
//
// 思路：
//   事件有整数序号 n（1,2,3…）
//   索引存成：token<TAB>差分列表（36 进制，逗号分隔）
//   例：事件 3,5,6,20  →  "3,2,1,e"
//
// 这样每条 posting 平均 2~4 字节，而不是 13 字节。

const B36 = (n) => n.toString(36);
const FROM36 = (s) => parseInt(s, 36);

export function encodePostings(ids) {
  const sorted = [...ids].sort((a, b) => a - b);
  let prev = 0;
  const out = [];
  for (const id of sorted) {
    out.push(B36(id - prev));
    prev = id;
  }
  return out.join(',');
}

export function decodePostings(s) {
  if (!s) return [];
  let prev = 0;
  return s.split(',').map((x) => {
    prev += FROM36(x);
    return prev;
  });
}

// 索引整体：写成 JSONL，一行一个 token
export function encodeIndex(map) {
  const lines = [];
  for (const [tok, ids] of map) {
    lines.push(tok + '\t' + encodePostings(ids));
  }
  return lines.join('\n') + '\n';
}

export function decodeIndex(text) {
  const map = new Map();
  for (const line of text.split('\n')) {
    if (!line) continue;
    const i = line.indexOf('\t');
    if (i < 0) continue;
    map.set(line.slice(0, i), decodePostings(line.slice(i + 1)));
  }
  return map;
}
