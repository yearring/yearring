// names.mjs —— 2026-12-20 适配第1步：称呼从「年轮自己的 config」读，不再写死在逻辑里。
//
// 配置位置：$YEARRING_CONFIG 指定的文件；否则 $YEARRING_HOME/config.json；
//          再否则 data 目录的上一级 / config.json。
// 形如：{ "names": { "user": "子腾", "assistant": "小雅" } }
//
// role 是判断用的（user / assistant / action / system）；
// who 只是给眼睛看的显示名。旧事件没有 role → 读取时按这里的默认名/当前名映射，
// **旧 events 永不改写**。

import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_NAMES = Object.freeze({ user: '主人', assistant: '小雅' });
export const ROLES = new Set(['user', 'assistant', 'action', 'system']);

export function configFilePath(root) {
  if (process.env.YEARRING_CONFIG) return process.env.YEARRING_CONFIG;
  const home = process.env.YEARRING_HOME || (root ? path.dirname(root) : path.join(process.cwd(), 'data'));
  return path.join(home, 'config.json');
}

let cache = { file: null, mtime: 0, names: null };

export function loadNames(root) {
  const file = configFilePath(root);
  try {
    const st = fs.statSync(file);
    if (cache.names && cache.file === file && cache.mtime === st.mtimeMs) return cache.names;
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    const n = (j && j.names) || j || {};
    const names = {
      user: String(n.user || n.human || n.userName || '') || DEFAULT_NAMES.user,
      assistant: String(n.assistant || n.ai || n.assistantName || '') || DEFAULT_NAMES.assistant,
    };
    cache = { file, mtime: st.mtimeMs, names };
    return names;
  } catch {
    return { ...DEFAULT_NAMES };
  }
}

// 旧 events：只有 who、没有 role。用当前配置的名字映射；默认名兜住老数据。
export function roleOf(ev, names = DEFAULT_NAMES) {
  if (ev && ROLES.has(ev.role)) return ev.role;
  const n = names || DEFAULT_NAMES;
  const w = String((ev && ev.who) || '');
  if (w === n.user || w === DEFAULT_NAMES.user) return 'user';
  if (w === n.assistant || w === DEFAULT_NAMES.assistant) return 'assistant';
  if (w === '动作') return 'action';
  return '';
}
