# -*- coding: utf-8 -*-
"""vecsearch.py —— 按"意思"找：查一句话，返回最像的 N 条

读 buildvec.py 建好的 vectors.f16 + vectors.json。

用法：
    python vecsearch.py --root <data目录> --query "把崩了的小雅找回来" --top 200

输出 JSON：
    {"query": "...", "took_ms": 12, "hits": [{"n": 72052, "cos": 0.563}, ...]}
"""
import argparse
import json
import os
import sys
import time

# 2026-12-23：和其它 py 用同一套引擎目录解析，别只认脚本自己的目录。
_DSH_HOME = os.environ.get('DSH_HOME') or os.path.join(os.path.expanduser('~'), '.dsh')
_legacy = os.path.join(_DSH_HOME, '小肥鱼', '记忆v2')
_MEM_DIR = os.environ.get('YEARRING_ENGINE') or (_legacy if os.path.isdir(_legacy) else os.path.join(_DSH_HOME, 'yearring', 'scripts'))
sys.path.insert(0, _MEM_DIR)
from embed import load, encode   # noqa: E402

import numpy as np

_cache = {}


def load_vectors(root):
    """向量只读一次，同一个进程里复用"""
    if root in _cache:
        return _cache[root]
    vec_path = os.path.join(root, 'vectors.f16')
    meta_path = os.path.join(root, 'vectors.json')
    if not os.path.exists(vec_path) or not os.path.exists(meta_path):
        raise SystemExit('还没建向量：先跑 buildvec.py')
    with open(meta_path, encoding='utf-8') as f:
        meta = json.load(f)
    dim = meta['dim']
    n = meta['n']
    raw = np.fromfile(vec_path, dtype=np.float16).reshape(n, dim).astype(np.float32)
    _cache[root] = (raw, meta)
    return raw, meta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', required=True)
    ap.add_argument('--query', required=True)
    ap.add_argument('--top', type=int, default=200)
    ap.add_argument('--prefix', default='', help='bge 查询前缀（默认不加，实测加了更差）')
    args = ap.parse_args()

    t0 = time.time()
    vecs, meta = load_vectors(args.root)
    tok, sess, _ = load()

    q = args.prefix + args.query
    qv = encode(tok, sess, [q], batch=1)[0]

    sims = vecs @ qv                      # 余弦（两边都归一化过，点积就是余弦）
    k = min(args.top, len(sims))
    if k <= 0:
        print(json.dumps({'query': args.query, 'model': meta['model'], 'took_ms': round((time.time() - t0) * 1000), 'hits': []}, ensure_ascii=False))
        return
    idx = np.argpartition(-sims, k - 1)[:k]
    idx = idx[np.argsort(-sims[idx])]

    ns = meta['ns']
    hits = [{'n': int(ns[i]), 'cos': round(float(sims[i]), 4)} for i in idx]
    print(json.dumps({
        'query': args.query,
        'model': meta['model'],
        'took_ms': round((time.time() - t0) * 1000),
        'hits': hits,
    }, ensure_ascii=False))


if __name__ == '__main__':
    main()
