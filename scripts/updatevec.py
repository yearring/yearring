# -*- coding: utf-8 -*-
"""updatevec.py —— 增量更新向量：只算新增的那些

检查 events.jsonl 的 n 列表 和 vectors.json 里的 ns：
  · 旧的是新的前缀 → 只算后面新增的，追加到 vectors.f16
  · 否则（顺序乱了 / 中间插了）→ 全量重建，并打印原因
  · 一样长 → 什么都不做

用法：
    python updatevec.py --root <data目录>
"""
import argparse
import json
import os
import sys
import time

# ★ 2026-12-14 种·第一刀：同 core.mjs / vecd.py，不再写死记忆库目录
_DSH_HOME = os.environ.get('DSH_HOME') or os.path.join(os.path.expanduser('~'), '.dsh')
_legacy = os.path.join(_DSH_HOME, '小肥鱼', '记忆v2')
# MEM_DIR 是「引擎目录」（encode.mjs 那些模块所在）；优先级：YEARRING_ENGINE > 老路径 > $DSH_HOME/yearring/scripts
_MEM_DIR = os.environ.get('YEARRING_ENGINE') or (_legacy if os.path.isdir(_legacy) else os.path.join(_DSH_HOME, 'yearring', 'scripts'))
sys.path.insert(0, _MEM_DIR)
from embed import load, encode   # noqa: E402

import numpy as np


def read_events(root):
    ns, texts = [], []
    with open(os.path.join(root, 'events.jsonl'), encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                o = json.loads(line)
            except Exception:
                continue
            t = (o.get('text') or '').strip()
            if not t:
                continue
            ns.append(o['n'])
            texts.append(t[:200])
    return ns, texts


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', required=True)
    ap.add_argument('--batch', type=int, default=16)
    ap.add_argument('--force', action='store_true', help='不管有没有变，全量重建')
    args = ap.parse_args()

    root = args.root
    vec_path = os.path.join(root, 'vectors.f16')
    meta_path = os.path.join(root, 'vectors.json')

    ns_all, texts_all = read_events(root)
    print('库里现有 %d 条（有文字的）' % len(ns_all))

    meta = None
    if os.path.exists(vec_path) and os.path.exists(meta_path) and not args.force:
        with open(meta_path, encoding='utf-8') as f:
            meta = json.load(f)

    if meta:
        ns_have = meta['ns']
        dim = meta['dim']
        if len(ns_have) == len(ns_all) and ns_have == ns_all:
            print('✅ 向量是最新的，什么都不用做')
            return
        # 是不是前缀？
        is_prefix = len(ns_have) < len(ns_all) and ns_all[:len(ns_have)] == ns_have
        if not is_prefix:
            print('⚠️ 事件顺序对不上（不是简单追加），要全量重建')
            meta = None
        else:
            todo_ns = ns_all[len(ns_have):]
            todo_texts = texts_all[len(ns_have):]
            print('增量：已有 %d 条，新增 %d 条' % (len(ns_have), len(todo_ns)))

    if meta is None:
        todo_ns = ns_all
        todo_texts = texts_all
        dim = None
        if os.path.exists(vec_path):
            os.remove(vec_path)
        print('全量重建 %d 条' % len(todo_ns))

    if not todo_texts:
        if meta is None:
            # 2026-12-23：空库也要建出合法的 0 行向量，别留下一个缺文件的状态。
            tok, sess, model = load()
            probe = encode(tok, sess, ['空库'], batch=1, max_len=128)
            dim = int(probe.shape[1])
            np.zeros((0, dim), dtype=np.float16).tofile(vec_path)
            with open(meta_path, 'w', encoding='utf-8') as f:
                json.dump({'model': model, 'dim': dim, 'n': 0,
                           'order': 'events.jsonl 行序（已跳过空 text）', 'ns': [],
                           'built': time.strftime('%Y-%m-%dT%H:%M:%S')}, f, ensure_ascii=False)
        print('没有要算的')
        return

    tok, sess, model = load()
    if dim is None:
        probe = encode(tok, sess, [todo_texts[0]], batch=1, max_len=128)
        dim = int(probe.shape[1])
    print('模型 %s，维度 %d' % (model, dim))

    t0 = time.time()
    chunks = []
    for i in range(0, len(todo_texts), args.batch):
        v = encode(tok, sess, todo_texts[i:i + args.batch], batch=args.batch, max_len=128)
        chunks.append(v.astype(np.float16))
        done = min(i + args.batch, len(todo_texts))
        if (i // args.batch) % 20 == 0:
            el = time.time() - t0
            print('  %d/%d  %.0fs' % (done, len(todo_texts), el), flush=True)

    new_vecs = np.vstack(chunks)
    mode = 'ab' if meta else 'wb'
    with open(vec_path, mode) as f:
        new_vecs.tofile(f)

    all_ns = (meta['ns'] if meta else []) + todo_ns
    with open(meta_path, 'w', encoding='utf-8') as f:
        json.dump({
            'model': model, 'dim': dim, 'n': len(all_ns),
            'order': 'events.jsonl 行序（已跳过空 text）',
            'ns': all_ns,
            'built': time.strftime('%Y-%m-%dT%H:%M:%S'),
        }, f, ensure_ascii=False)

    print('\n完成：这次算了 %d 条，现在共 %d 条，用时 %.0fs' %
          (len(todo_ns), len(all_ns), time.time() - t0))
    print('vectors.f16  %.1f MB' % (os.path.getsize(vec_path) / 1048576))


if __name__ == '__main__':
    main()
