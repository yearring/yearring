// pool.mjs —— 浮现第一层的候选池（2026-12-11 新增）
//
// 为什么要这一层：原来第一层只有「账本 [open]」和「心愿 - [ ]」两个来源，
// 实测只剩 4 条 → 一天浮一条、四天轮一圈 → 看着像「老是同一句话」。
//
// 这里做三件事：
//   ① 把五个来源合成一个池子（账本 / 心愿 / 待看 / focus / 手帐问题）
//   ② 分成两条线：心事（手帐问题 + focus）、待办（账本 + 待看 + 心愿）
//   ③ 手帐问题走「库存」：扫 51 本太贵，靠 mtime 增量，缓存放 MEM/data/surf-cache.json
//
// 全部 try/catch 包住：这里出任何问题都不能让年轮抛错。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const MARKERS = ['还没想通', '没想通', '想问', '留着下次查', '还没验'];
const isHeading = (s) => /^#{2,6}\s/.test(s);
const QUESTIONISH = /为什么|是不是|有没有|怎么|哪个|还算不算|\?|？/;

// 归一化：去掉列表符号、加粗、标记词、标点；用来算稳定的 key
//   ★ 不能用「文件+行号」——行号会变，哈希不会。
function norm(s) {
  return String(s)
    .replace(/^[-*#\s]+/, '')
    .replace(/\*\*/g, '')
    .replace(/^(还没想通|没想通|想问|留着下次查|还没验)[:：\s]*/, '')
    .replace(/[\s，。、；：！？「」“”‘’…（）()\[\]]/g, '')
    .slice(0, 80);
}
const keyOf = (s) => crypto.createHash('sha1').update(norm(s)).digest('hex').slice(0, 10);

// 显示用的文本要干净：去掉 markdown 的 ** 和开头的标记词
//   （原文里写的是 "**还没想通**：为什么…"，直接浮出来会带着一堆星号）
function cleanText(s) {
  return String(s)
    .replace(/^[-*#\s]+/, '')
    .replace(/^\*+/, '')
    .replace(/^(还没想通|没想通|想问|留着下次查|还没验)的?\**\s*[:：]?\s*/, '')
    .replace(/\*\*/g, '')
    .replace(/^[:：\s*]+/, '')
    .trim();
}

const rd = (p) => { try { return fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; } };

// ① 账本里没勾掉的事
function readLedger(hb) {
  const out = [];
  for (const line of (rd(path.join(hb, 'ledger.md')) || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('- [') || !t.includes('[open]')) continue;
    const idm = t.match(/#([0-9a-f]{6})/);
    const d = t.match(/\[(\d{4}-\d{2}-\d{2})[^\]]*\]/);
    const when = d ? new Date(d[1] + 'T12:00:00') : null;
    const body = t.replace(/^-\s*(\[[^\]]*\])+\s*/, '').trim();
    if (!body) continue;
    out.push({
      key: '手上事:' + (idm ? idm[1] : keyOf(body)),
      kind: '手上的事', lane: 'todo', source: '手上的事', text: body,
      ageDays: when ? Math.floor((Date.now() - when.getTime()) / 86400000) : null,
    });
  }
  return out;
}

// ② 心愿 / ③ 待看（同一个格式）
function readChecklist(file, kindName, lane, prefix) {
  const out = [];
  // ★ 2026-12-11 修：不再靠「## 已经做掉」小节停止。
  //   起因：12-10 加的「想要听得见声」被追加在文件末尾，正好落进「已做掉」小节里，
  //   于是活的插件一直跳过它——那条心愿从加进来就从来没当过候选。
  //   改成只看勾选框本身：- [ ] 就要，- [x] 就不要。位置无关。
  for (const line of (rd(file) || '').split(/\r?\n/)) {
    const m = line.match(/^-\s*\[\s*\]\s*(.+)$/);
    if (!m) continue;
    const parts = m[1].split('｜');
    const head = parts[0].trim();
    if (!head) continue;
    out.push({
      key: prefix + keyOf(head), kind: kindName, lane, source: kindName,
      text: head, from: (parts[1] || '').trim(),
    });
  }
  return out;
}

// ④ focus.json「一直在心上的」
function readFocus(mem) {
  const out = [];
  try {
    const j = JSON.parse(rd(path.join(mem, 'focus.json')) || '{}');
    for (const x of (j['一直在心上的'] || [])) {
      const t = String(x).trim();
      if (!t) continue;
      out.push({ key: '心上事:' + keyOf(t), kind: '心上事', lane: 'mind', source: '心上事', text: t });
    }
  } catch { }
  return out;
}

// ⑤ 手帐里那些「还没想通」的问题（库存 + mtime 增量）
function scanJournal(home, cachePath) {
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(cachePath, 'utf8')); } catch { }
  const dir = path.join(home, '手帐');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort(); } catch { return []; }

  let scanned = 0, reused = 0;
  for (const f of files) {
    const full = path.join(dir, f);
    let mtime;
    try { mtime = fs.statSync(full).mtimeMs; } catch { continue; }
    if (cache[f] && cache[f].mtime === mtime) { reused++; continue; }
    scanned++;
    const text = rd(full);
    if (text == null) continue;
    const lines = text.split(/\r?\n/);
    const found = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!MARKERS.some((m) => line.includes(m))) continue;
      // 小标题形式：## 还没想通的 → 往下抓好几行
      if (isHeading(line) && line.replace(/^#+\s*/, '').trim().length <= 12) {
        const buf = [];
        for (let j = i + 1; j < lines.length && j < i + 10; j++) {
          const n = lines[j];
          if (!n.trim()) continue;
          if (isHeading(n)) break;
          const nb = n.trim().replace(/^[-*\s]+/, '');
          if (!QUESTIONISH.test(nb)) continue;
          buf.push(nb);
          if (buf.length >= 3) break;
        }
        for (const b of buf) found.push(cleanText(b).slice(0, 140));
        continue;
      }
      const bare = line.replace(/^[-*\s]+/, '').replace(/^\*+/, '').trim();
      const headHit = MARKERS.some((m) => bare.startsWith(m));
      const strong = ['留着下次查', '还没验'].some((m) => bare.includes(m));
      const tailHit = strong || (MARKERS.some((m) => bare.slice(-25).includes(m)) && QUESTIONISH.test(bare));
      if (!headHit && !tailHit) continue;
      if (/以后再也不|怕他哪天/.test(bare)) continue;       // 小说引文/顺笔
      if (/^[\s\d.|·]+$/.test(bare)) continue;               // 表格数字
      found.push(cleanText(bare).slice(0, 140));
    }
    cache[f] = { mtime, found };
  }

  // 只写缓存，不删旧文件记录（文件删了也不至于丢历史）
  try { fs.writeFileSync(cachePath, JSON.stringify(cache)); } catch { }

  const out = [];
  for (const f of Object.keys(cache).sort()) {
    for (const t of (cache[f].found || [])) {
      out.push({ key: '手帐:' + keyOf(t), kind: '旧问题', lane: 'mind', source: '手帐', text: t, from: f.replace(/\.md$/, '') });
    }
  }
  return out;
}

// ★ 入口：建池子
//   mem: 记忆v2 目录（缓存写这儿）
//   home: ~/.dsh/小肥鱼
//   hb:   ~/.dsh/heartbeat-data
//   skip: 已经睡着的 key 集合（冷却期内不浮）
export function buildPool({ mem, home, hb, skip, cacheDir }) {
  const cachePath = path.join(cacheDir || path.join(mem, 'data'), 'surf-cache.json');
  const skipSet = skip instanceof Set ? skip : new Set(skip || []);
  let all = [];
  try { all = all.concat(readLedger(hb)); } catch { }
  try { all = all.concat(readChecklist(path.join(home, '心愿.md'), '心愿', 'todo', '心愿:')); } catch { }
  try { all = all.concat(readChecklist(path.join(home, '待看.md'), '待看', 'todo', '待看:')); } catch { }
  try { all = all.concat(readFocus(mem)); } catch { }
  try { all = all.concat(scanJournal(home, cachePath)); } catch { }

  // 去重（同 key 只留一条）
  const seen = new Set();
  const uniq = [];
  for (const x of all) {
    if (!x.key || !x.text || seen.has(x.key)) continue;
    seen.add(x.key);
    if (skipSet.has(x.key)) continue;
    uniq.push(x);
  }
  // ★ 顺序也要防偏：同一个来源的连着排，头几天就会一直是它。
  //   按来源轮流取（round-robin），前几名天然交错。
  const interleave = (arr) => {
    const groups = {};
    for (const x of arr) (groups[x.source] = groups[x.source] || []).push(x);
    const keys = Object.keys(groups);
    const out = [];
    let i = 0;
    while (keys.some((k) => groups[k].length > i)) {
      for (const k of keys) if (groups[k][i]) out.push(groups[k][i]);
      i++;
    }
    return out;
  };

  return {
    mind: interleave(uniq.filter((x) => x.lane === 'mind')),
    todo: interleave(uniq.filter((x) => x.lane === 'todo')),
    all: interleave(uniq),
  };
}
