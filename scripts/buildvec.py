# -*- coding: utf-8 -*-
"""buildvec.py —— 把整个记忆库嵌成向量

输出（写到 --root 目录）：
    vectors.f16      每条事件的 512 维向量（float16，归一化过）
    vectors.json     元信息：条数、维度、模型、事件顺序（n 列表）

为什么要单独存一份 n 列表：向量是按行存的，第 i 行对应哪个事件必须记死，
不然查询时对错行，结果全乱。

用法：
    python buildvec.py --root <data目录> [--limit N]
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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', required=True)
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--batch', type=int, default=16)
    args = ap.parse_args()

    ev_path = os.path.join(args.root, 'events.jsonl')
    ns, texts = [], []
    with open(ev_path, encoding='utf-8') as f:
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
            texts.append(t[:200])          # 只嵌前 200 字（要点就在开头）
            if args.limit and len(ns) >= args.limit:
                break

    print('要嵌入 %d 条' % len(ns))
    tok, sess, model = load()
    if not ns:
        # 2026-12-23：空库也要能建——写合法的 0 行向量与元数据，不能 np.vstack([]) 崩。
        probe = encode(tok, sess, ['空库'], batch=1, max_len=128)
        dim = int(probe.shape[1])
        out_vec = os.path.join(args.root, 'vectors.f16')
        np.zeros((0, dim), dtype=np.float16).tofile(out_vec)
        with open(os.path.join(args.root, 'vectors.json'), 'w', encoding='utf-8') as f:
            json.dump({'model': model, 'dim': dim, 'n': 0,
                       'order': 'events.jsonl 行序（已跳过空 text）', 'ns': [],
                       'built': time.strftime('%Y-%m-%dT%H:%M:%S')}, f, ensure_ascii=False)
        print('完成：空库，0 条 × %d 维' % dim)
        print('vectors.f16  0.0 MB')
        return
    print('模型：' + model)

    t0 = time.time()
    chunks = []
    step = args.batch
    for i in range(0, len(texts), step):
        v = encode(tok, sess, texts[i:i + step], batch=step, max_len=128)
        chunks.append(v.astype(np.float16))
        if (i // step) % 50 == 0:
            done = i + len(texts[i:i + step])
            el = time.time() - t0
            rate = done / el if el else 0
            eta = (len(texts) - done) / rate if rate else 0
            print('  %d/%d  %.0f 条/秒  已用 %.0fs  剩约 %.0fs' %
                  (done, len(texts), rate, el, eta), flush=True)

    vecs = np.vstack(chunks)
    out_vec = os.path.join(args.root, 'vectors.f16')
    vecs.tofile(out_vec)

    meta = {
        'model': model, 'dim': int(vecs.shape[1]), 'n': len(ns),
        'order': 'events.jsonl 行序（已跳过空 text）',
        'ns': ns,
        'built': time.strftime('%Y-%m-%dT%H:%M:%S'),
    }
    with open(os.path.join(args.root, 'vectors.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, ensure_ascii=False)

    print('\n完成：%d 条 × %d 维，用时 %.0fs' % (vecs.shape[0], vecs.shape[1], time.time() - t0))
    print('vectors.f16  %.1f MB' % (os.path.getsize(out_vec) / 1048576))


if __name__ == '__main__':
    main()
