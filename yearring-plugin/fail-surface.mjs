// 年轮 · 失败浮现的"认坑 + 排版"（2026-12-07 抽出来，为的是能单独测）
//   为什么单独一个文件：以前这段跟插件工厂绑在一起，只能靠真踩一次坑才验得着。
//   抽出来之后，喂一段错误文本就能跑，改之前先看输出。

export function parsePitfalls(src) {
  const secs = [];
  for (const part of String(src || '').split('\n### ').slice(1)) {
    const lines = part.split('\n');
    const title = lines[0].trim();
    let trig = [];
    for (const l of lines) {
      const m = l.match(/^触发[:：]\s*(.+)$/);
      if (m) { trig = m[1].split(/[\s、,，]+/).filter(Boolean); break; }
    }
    let later = '';
    for (const l of lines) {
      const m = l.match(/^[-*]\s*\*\*后来\*\*[:：]\s*(.+)$/) || l.match(/^[-*]\s*后来[:：]\s*(.+)$/);
      if (m) { later = m[1].trim(); break; }
    }
    if (title && title.indexOf('<') >= 0) continue;  // 模板示例不算真条目
    if (title && trig.length) secs.push({ title, trig, later });
  }
  return secs;
}

export function findPitfall(fail, secs) {
  const hay = (fail.tool + ' ' + fail.mark + ' ' + (fail.why || '')).toLowerCase();
  for (const sec of secs || []) {
    for (const t of sec.trig) {
      if (t && hay.includes(String(t).toLowerCase())) return sec;
    }
  }
  return null;
}

function whyShort(why, n) {
  return String(why || '').replace(/\s+/g, ' ').trim().slice(0, n || 90);
}

// 单条（留着给旧路径用）
export function renderFailures(fail, secs) {
  const out = [];
  out.push('（这件事上次卡在这儿）');
  out.push('');
  out.push('  工具：' + fail.tool + '   ← ' + fail.mark);
  if (fail.why) out.push('  当时：' + whyShort(fail.why, 80));
  if (fail.at) {
    const d = new Date(fail.at);
    const pad = (n) => String(n).padStart(2, '0');
    out.push('  时间：' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
      + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()));
  }
  out.push('');
  const pit = findPitfall(fail, secs);
  if (pit && pit.later) {
    out.push('  **后来是这么出来的**（' + pit.title + '）：');
    out.push('  ' + pit.later);
  } else if (pit) {
    out.push('  **这个坑我踩过**（' + pit.title + '），但「后来怎么解决的」没写下来。');
    out.push('  **换个办法试试**，或者问问他。');
  } else {
    out.push('  **换个办法试试**，或者问问他。');
    out.push('  （这个坑还没爬出来过——等爬出来，我写进「踩过的坑.md」。）');
  }
  return out.join('\n');
}

// 多条（2026-12-07 加）：一次 run_code 里几个工具都失败了，各自认各自的坑；
//   对上的若是同一条经验，只在组尾说一遍，不重复。
export function renderFailsMulti(fails, secs) {
  const list = Array.isArray(fails) ? fails : [];
  if (!list.length) return '';
  if (list.length === 1) return renderFailures(list[0], secs);

  const out = ['（这几件事上次卡在这儿）', ''];
  const pits = list.map((f) => findPitfall(f, secs));
  const done = new Set();

  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    const pit = pits[i];
    out.push((i + 1) + '. ' + f.tool + '  ← ' + f.mark);
    if (f.why) out.push('   ' + whyShort(f.why, 90));

    if (!pit) {
      out.push('   （这条没写下来过——**换个办法试试**，或者问问他。）');
      out.push('');
      continue;
    }
    if (!pit.later) {
      out.push('   **这个坑我踩过**（' + pit.title + '），但「后来怎么解决的」没写下来。');
      out.push('');
      continue;
    }
    // 同一条经验的，等到组里最后一条再说解法
    if (done.has(pit.title)) { out.push(''); continue; }
    const lastIdx = pits.map((p, k) => (p && p.title === pit.title ? k : -1)).filter((k) => k >= 0).pop();
    if (i === lastIdx) {
      done.add(pit.title);
      const n = pits.filter((p) => p && p.title === pit.title).length;
      out.push('');
      out.push('   ↑ ' + (n > 1 ? '这几条' : '这条') + '对上的都是同一条经验（' + pit.title + '）：');
      for (const l of String(pit.later).split('\n')) out.push('   ' + l);
      out.push('');
    } else {
      out.push('');
    }
  }
  return out.join('\n').trimEnd();
}
