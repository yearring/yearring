// Read-only status reader for the Yearring (年轮) memory system.
//
// Everything in this file only READS local files that Yearring itself maintains.
// No memory data, index, log, or configuration is created, changed, moved, or deleted.
// All values are read again on every call; nothing is cached between requests.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { performance } from 'node:perf_hooks';

/**
 * Resolve the same data/engine locations the Yearring plugin uses.
 * Priority mirrors yearring-plugin/index.js:
 *   YEARRING_HOME / YEARRING_ENGINE / YEARRING_DIR env overrides;
 *   otherwise the legacy 记忆v2 layout if present, else the published layout.
 */
export function resolveYearringPaths(env = process.env, home = os.homedir()) {
  const dshHome = env.DSH_HOME || path.join(home, '.dsh');
  const legacyHome = path.join(dshHome, '小肥鱼');
  let useLegacy = false;
  if (!env.YEARRING_HOME) {
    try {
      useLegacy = fs.existsSync(path.join(legacyHome, '记忆v2'));
    } catch {
      useLegacy = false;
    }
  }
  const homeDir = env.YEARRING_HOME || (useLegacy ? legacyHome : path.join(dshHome, 'yearring'));
  const engineDir = env.YEARRING_ENGINE || (useLegacy ? path.join(homeDir, '记忆v2') : path.join(homeDir, 'scripts'));
  const dataDir = env.YEARRING_DIR || (useLegacy ? path.join(engineDir, 'data') : path.join(homeDir, 'data'));
  return { dataDir, engineDir };
}

function statOrNull(file) {
  try {
    return fs.statSync(file);
  } catch {
    return null;
  }
}

function readJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function validIso(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

async function countEventLines(file) {
  return new Promise((resolve, reject) => {
    let count = 0;
    let failed = false;
    const stream = fs.createReadStream(file, { encoding: 'utf8', highWaterMark: 1 << 20 });
    const input = readline.createInterface({ input: stream, crlfDelay: Infinity });
    input.on('line', (line) => {
      if (line.trim()) count += 1;
    });
    input.on('error', (error) => {
      failed = true;
      reject(error);
    });
    stream.on('error', (error) => {
      if (failed) return;
      failed = true;
      reject(error);
    });
    input.on('close', () => {
      if (!failed) resolve(count);
    });
  });
}

function countPostings(list) {
  if (!list) return 0;
  let count = 1;
  for (let i = 0; i < list.length; i += 1) {
    if (list.charCodeAt(i) === 44) count += 1;
  }
  return count;
}

/**
 * One real, read-only literal lookup against facetindex.tsv.
 * The file is read fresh each time; the elapsed time covers reading the index
 * and resolving one existing topic posting list. `hits` is the posting count.
 *
 * A deterministic probe word is chosen: the first topic whose posting list is
 * neither unique nor overwhelmingly common (2..2000 postings). When the
 * Yearring dictionary is present, a word that exists in it is preferred, so
 * the surfaced probe word reads like a real word instead of a fragment.
 */
export function probeLiteralIndex(dataDir) {
  const file = path.join(dataDir, 'facetindex.tsv');
  let dictionary = null;
  try {
    const words = new Set();
    for (const raw of fs.readFileSync(path.join(dataDir, 'dict-merged.txt'), 'utf8').split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      words.add(line.split(/\s+/)[0]);
    }
    if (words.size) dictionary = words;
  } catch {
    dictionary = null;
  }
  const started = performance.now();
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return { ok: false, error: 'index-read-failed', ms: Math.max(0, Math.round(performance.now() - started)) };
  }
  if (!text) {
    return { ok: false, error: 'empty-index', ms: Math.max(0, Math.round(performance.now() - started)) };
  }

  let fallback = null;
  let chosen = null;
  let pos = 0;
  while (pos <= text.length) {
    let end = text.indexOf('\n', pos);
    if (end < 0) end = text.length;
    const line = text.slice(pos, end);
    pos = end + 1;
    if (!line) continue;
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const key = line.slice(0, tab);
    if (!key.startsWith('topic:')) continue;
    const word = key.slice(6);
    if (word.length < 2) continue;
    const hits = countPostings(line.slice(tab + 1));
    if (hits <= 0) continue;
    if (!fallback && hits >= 1) fallback = { word, hits };
    if (hits >= 2 && hits <= 2000 && (!dictionary || dictionary.has(word))) {
      chosen = { word, hits };
      break;
    }
  }
  const ms = Math.max(0, Math.round(performance.now() - started));
  if (!chosen) chosen = fallback;
  if (!chosen) return { ok: false, error: 'no-probe-word', ms };
  return { ok: true, ms, hits: chosen.hits, word: chosen.word };
}

/**
 * Read-only inspection of the optional vector index and its embedding runtime.
 * This is a readiness check (files + metadata + runtime present), not an
 * end-to-end Python embedding call.
 */
export function inspectVector(dataDir, engineDir) {
  const metaPath = path.join(dataDir, 'vectors.json');
  const binPath = path.join(dataDir, 'vectors.f16');
  const metaExists = !!statOrNull(metaPath);
  const binExists = !!statOrNull(binPath);

  if (!metaExists && !binExists) {
    return { state: 'off', issue: 'no-vectors', count: null, dim: null, usable: false };
  }
  if (!metaExists || !binExists) {
    return { state: 'bad', issue: 'incomplete-files', count: null, dim: null, usable: false };
  }

  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  } catch {
    return { state: 'bad', issue: 'bad-meta', count: null, dim: null, usable: false };
  }
  const dim = Number(meta && meta.dim);
  const n = Number(meta && meta.n);
  if (
    !Number.isInteger(dim) || dim <= 0 ||
    !Number.isInteger(n) || n < 0 ||
    !Array.isArray(meta.ns) || meta.ns.length !== n
  ) {
    return { state: 'bad', issue: 'bad-meta', count: null, dim: null, usable: false };
  }

  let size = -1;
  try {
    size = fs.statSync(binPath).size;
  } catch {
    return { state: 'bad', issue: 'incomplete-files', count: n, dim, usable: false };
  }
  if (size !== n * dim * 2) {
    return { state: 'bad', issue: 'size-mismatch', count: n, dim, usable: false };
  }
  if (n === 0) {
    return { state: 'bad', issue: 'empty-vectors', count: n, dim, usable: false };
  }

  // The vectors themselves are complete enough to be queried; now make sure
  // the local embedding runtime and model that produce a query vector exist.
  const runtimeReady =
    !!statOrNull(path.join(engineDir, 'embed-venv', 'Scripts', 'python.exe')) &&
    !!statOrNull(path.join(engineDir, 'embed.py'));
  if (!runtimeReady) {
    return { state: 'bad', issue: 'missing-runtime', count: n, dim, usable: true };
  }
  const modelDir = path.join(engineDir, 'models', 'bge-small-zh');
  const modelReady =
    !!statOrNull(path.join(modelDir, 'tokenizer.json')) &&
    (!!statOrNull(path.join(modelDir, 'onnx', 'model_quantized.onnx')) ||
      !!statOrNull(path.join(modelDir, 'onnx', 'model.onnx')));
  if (!modelReady) {
    return { state: 'bad', issue: 'missing-model', count: n, dim, usable: true };
  }
  return { state: 'ok', issue: null, count: n, dim, usable: true };
}

/**
 * Build the status payload. `options` exists for tests: { env, home, paths }.
 * Never throws for missing data; only unexpected programming errors propagate.
 */
export async function readStatus(options = {}) {
  const env = options.env || process.env;
  const home = options.home || os.homedir();
  const paths = options.paths || resolveYearringPaths(env, home);
  const dataDir = paths.dataDir;
  const engineDir = paths.engineDir;

  const result = {
    ok: true,
    generatedAt: new Date().toISOString(),
    found: false,
    counts: { collected: null, searchable: null, pendingIndex: null },
    sync: { lastSyncAt: null, lastIndexAt: null },
    literal: { state: 'unknown', issue: null, indexedAt: null },
    vector: { state: 'unknown', issue: null, count: null, dim: null },
    recall: null,
    notes: [],
  };

  const eventsPath = path.join(dataDir, 'events.jsonl');
  if (!statOrNull(dataDir) || !statOrNull(eventsPath)) {
    return result;
  }
  result.found = true;

  // ── 已收录：原话库 events.jsonl 里真实存在的非空行数 ──────────────
  let collected = null;
  try {
    collected = await countEventLines(eventsPath);
  } catch {
    result.notes.push('events-unreadable');
  }
  result.counts.collected = collected;

  // ── 字面检索：索引元数据 + 一次真实的只读字面检索探测 ──────────────
  const idxMeta = readJsonFile(path.join(dataDir, 'facetindex.meta.json'));
  const idxStat = statOrNull(path.join(dataDir, 'facetindex.tsv'));
  let literalIndexed = null;
  if (idxMeta && Number.isFinite(Number(idxMeta.events)) && Number(idxMeta.events) >= 0) {
    literalIndexed = Number(idxMeta.events);
  }
  if (idxStat && idxStat.size > 0) {
    const probe = probeLiteralIndex(dataDir);
    if (probe.ok) {
      result.literal.state = 'ok';
      result.literal.indexedAt = idxMeta && validIso(idxMeta.built) ? idxMeta.built : null;
      result.recall = {
        ok: true,
        source: 'literal',
        ms: probe.ms,
        hits: probe.hits,
        word: probe.word,
        at: new Date().toISOString(),
      };
    } else {
      result.literal.state = 'bad';
      result.literal.issue = probe.error || 'probe-failed';
      result.recall = { ok: false, reason: result.literal.issue, at: new Date().toISOString() };
    }
  } else if (idxStat && idxStat.size === 0) {
    result.literal.state = 'bad';
    result.literal.issue = 'empty-index';
    result.recall = { ok: false, reason: 'empty-index', at: new Date().toISOString() };
  } else {
    result.literal.state = 'bad';
    result.literal.issue = 'missing-index';
    result.recall = { ok: false, reason: 'missing-index', at: new Date().toISOString() };
  }

  // ── 向量检索：只读就绪检查（不启动 Python、不写任何缓存） ──────────
  const vector = inspectVector(dataDir, engineDir);
  result.vector = {
    state: vector.state,
    issue: vector.issue,
    count: vector.count,
    dim: vector.dim,
  };

  // ── 可检索 / 等待索引 ──────────────────────────────────────────
  let searchable = null;
  const coverages = [];
  if (result.literal.state === 'ok' && literalIndexed !== null) coverages.push(literalIndexed);
  if (vector.usable && vector.count !== null) coverages.push(vector.count);
  if (coverages.length) {
    searchable = Math.max(...coverages);
    if (collected !== null) searchable = Math.min(searchable, collected);
  } else if (collected !== null && (result.literal.state === 'bad' || vector.state === 'bad')) {
    searchable = 0;
  }
  result.counts.searchable = searchable;
  result.counts.pendingIndex =
    collected !== null && searchable !== null ? Math.max(0, collected - searchable) : null;

  // ── 最近同步时间 ──────────────────────────────────────────────
  const syncState = readJsonFile(path.join(dataDir, 'sync-all.state.json'));
  if (syncState && validIso(syncState.lastRunAt)) result.sync.lastSyncAt = syncState.lastRunAt;
  if (syncState && validIso(syncState.lastIndexAt)) result.sync.lastIndexAt = syncState.lastIndexAt;

  return result;
}
