# -*- coding: utf-8 -*-
"""vecd.py —— 常驻的向量查询服务（年轮用）

为什么要有它：
    现在插件每次查都起一次 Python：加载模型 240ms + 读 72MB 向量 142ms + encode。
    实测 1.2 秒，最慢一次 3024ms。
    主人定的取舍是「宁可慢，也不许变回想不起来」——所以不能砍掉向量，
    只能让它快。常驻之后，每句只剩 encode(2~3ms) + 点积(~20ms)。

用法：
    python vecd.py --root <data目录> [--idle 600]

协议（一行进一行出，都是 JSON）：
    进：{"q": "把崩了的小雅找回来", "top": 20}
    出：{"ok": true, "took_ms": 21, "hits": [{"n": 72052, "cos": 0.563}, ...]}
    出错：{"ok": false, "error": "..."}
    启动握手：加载完成后先打印一行 {"ok": true, "ready": true, "load_ms": 380}

行为：
    · 空闲 --idle 秒（默认 600）没有请求就自己退出（省内存）
    · 父进程关了（读到 EOF）就退出
    · 任何一次查询出错，只回一条 error，不退出

⚠️ 这是**草稿**，还没接进插件。接之前先按设计稿【3.3 怎么验】跑一遍：
    ① 连查 20 句，每句应 < 30ms
    ② 杀掉进程 → 插件侧应自动重启一次
    ③ 重启失败 → 退回"每次起进程"的老路，结果仍然正确
"""
import argparse
import json
import os
import queue
import sys
import threading
import time

# ★ 2026-12-14 种·第一刀：记忆库目录不再写死（跟 core.mjs 同一套优先级）
#   YEARRING_DIR（发布版） > $DSH_HOME/小肥鱼/记忆v2（我这台机器的老路径）
_DSH_HOME = os.environ.get('DSH_HOME') or os.path.join(os.path.expanduser('~'), '.dsh')
_legacy = os.path.join(_DSH_HOME, '小肥鱼', '记忆v2')
# MEM_DIR 是「引擎目录」（encode.mjs 那些模块所在）；优先级：YEARRING_ENGINE > 老路径 > $DSH_HOME/yearring/scripts
_MEM_DIR = os.environ.get('YEARRING_ENGINE') or (_legacy if os.path.isdir(_legacy) else os.path.join(_DSH_HOME, 'yearring', 'scripts'))
sys.path.insert(0, _MEM_DIR)

import numpy as np  # noqa: E402


def load_vectors(root):
    vec_path = os.path.join(root, 'vectors.f16')
    meta_path = os.path.join(root, 'vectors.json')
    if not os.path.exists(vec_path) or not os.path.exists(meta_path):
        raise SystemExit('还没建向量：先跑 buildvec.py')
    with open(meta_path, encoding='utf-8') as f:
        meta = json.load(f)
    dim = meta['dim']
    n = meta['n']
    raw = np.fromfile(vec_path, dtype=np.float16).reshape(n, dim).astype(np.float32)
    return raw, meta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', required=True)
    ap.add_argument('--idle', type=int, default=600, help='空闲多少秒自己退出（默认 600）')
    args = ap.parse_args()

    # ★ stdio 是协议通道，任何库的 print 都会把它弄坏。
    #   所以先把真 stdout 抓在手里，然后把 sys.stdout 换成 stderr——
    #   之后 embed / numpy 里不管谁 print，都进 stderr，不会混进协议。
    OUT = sys.stdout
    sys.stdout = sys.stderr

    def say(obj):
        OUT.write(json.dumps(obj, ensure_ascii=False) + '\n')
        OUT.flush()

    t_load = time.time()
    vecs, meta = load_vectors(args.root)
    from embed import load, encode          # 模型加载放最后，前面失败就不用加载它
    tok, sess, _ = load()
    ns = meta['ns']

    # 2026-12-23：每次请求前 stat 向量文件；变了就重载，长期常驻不拿旧矩阵。
    def _vsig():
        out = []
        for nm in ('vectors.f16', 'vectors.json'):
            try:
                st = os.stat(os.path.join(args.root, nm))
                out.append((st.st_mtime_ns, st.st_size))
            except OSError:
                out.append(None)
        return tuple(out)
    vsig = _vsig()

    # 读线程：阻塞读 stdin，读到 EOF 就塞一个 None 告诉主线程"父进程关了"
    Q = queue.Queue()

    def _reader():
        for ln in sys.stdin:
            Q.put(ln)
        Q.put(None)

    threading.Thread(target=_reader, daemon=True).start()

    # 握手：让插件知道"我起来了、读了多少条"
    say({'ok': True, 'ready': True,
         'load_ms': round((time.time() - t_load) * 1000),
         'n': len(ns), 'model': meta.get('model')})

    while True:
        # 空闲超时 → 自己退出（父进程下次要用会重新起我）
        #
        # ⚠️ 2026-11-24 踩到的坑：**Windows 的 select() 只支持 socket，不支持管道**。
        #   写 movi 前那版用 select.select([sys.stdin], …)，握手完就直接抛 OSError
        #   被 except 吞掉、循环立刻 break——父进程那边看到的是"起来了但一问就死"。
        #   所以改成：一个后台线程阻塞读 stdin，主线程用 queue 带超时地取。
        try:
            line = Q.get(timeout=args.idle)
        except queue.Empty:
            break                                  # 空闲太久，自己退出
        if line is None:                           # 父进程关了
            break
        line = line.strip()
        if not line:
            continue

        t0 = time.time()
        try:
            nsig = _vsig()
            if nsig != vsig:
                try:
                    vecs, meta = load_vectors(args.root)
                    ns = meta['ns']
                    vsig = _vsig()
                except BaseException as e:
                    say({'ok': False, 'error': '向量更新后重载失败：' + str(e)[:160]})
                    continue
            req = json.loads(line)
            q = req.get('q') or ''
            top = int(req.get('top') or 20)
            if not q:
                raise ValueError('q 是空的')

            qv = encode(tok, sess, [q], batch=1)[0]
            sims = vecs @ qv                 # 两边都归一化过，点积就是余弦
            k = min(top, len(sims))
            if k <= 0:
                say({'ok': True, 'took_ms': round((time.time() - t0) * 1000), 'hits': []})
                continue
            idx = np.argpartition(-sims, k - 1)[:k]
            idx = idx[np.argsort(-sims[idx])]
            hits = [{'n': int(ns[i]), 'cos': round(float(sims[i]), 4)} for i in idx]
            say({'ok': True, 'took_ms': round((time.time() - t0) * 1000), 'hits': hits})
        except Exception as e:                       # 单次出错不退出
            say({'ok': False, 'error': str(e)[:200]})


if __name__ == '__main__':
    main()
