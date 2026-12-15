# -*- coding: utf-8 -*-
"""embed.py —— 用 bge-small-zh 把文字变成向量

模型：bge-small-zh-v1.5（中文检索专用，512 维）
运行时：onnxruntime（CPU），量化版只有 22.9 MB

用法：
    python embed.py --text "把崩了的小雅找回来"
    python embed.py --bench            # 测速

输出：JSON（向量默认不给，除非 --show）
"""
import argparse
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL_DIR = os.path.join(HERE, 'models', 'bge-small-zh')


def load():
    import onnxruntime as ort
    from tokenizers import Tokenizer

    tok = Tokenizer.from_file(os.path.join(MODEL_DIR, 'tokenizer.json'))

    # 量化版优先（小、快）
    for name in ('model_quantized.onnx', 'model.onnx'):
        p = os.path.join(MODEL_DIR, 'onnx', name)
        if os.path.exists(p):
            model_path = p
            break
    else:
        raise SystemExit('找不到模型文件')

    so = ort.SessionOptions()
    so.intra_op_num_threads = min(4, os.cpu_count() or 2)
    sess = ort.InferenceSession(model_path, so, providers=['CPUExecutionProvider'])
    return tok, sess, os.path.basename(model_path)


def encode(tok, sess, texts, batch=16, max_len=128):
    import numpy as np

    # max_len 别开太大：批里全被拉到最长那一条，长文本会拖爆（实测 batch=64 比 16 慢 2.3 倍）
    tok.enable_truncation(max_length=max_len)
    tok.enable_padding(pad_id=0, pad_token='[PAD]')

    out = []
    for i in range(0, len(texts), batch):
        chunk = texts[i:i + batch]
        enc = tok.encode_batch(chunk)
        ids = np.array([e.ids for e in enc], dtype=np.int64)
        mask = np.array([e.attention_mask for e in enc], dtype=np.int64)
        feed = {'input_ids': ids, 'attention_mask': mask}
        names = {x.name for x in sess.get_inputs()}
        if 'token_type_ids' in names:
            feed['token_type_ids'] = np.zeros_like(ids)

        # bge 系列取最后一层的 [CLS]（第一个 token）
        hidden = sess.run(None, feed)[0]
        vec = hidden[:, 0, :]
        # 归一化（余弦相似度直接就是点积）
        norm = np.linalg.norm(vec, axis=1, keepdims=True)
        norm[norm == 0] = 1
        out.append(vec / norm)
    return np.vstack(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--text', action='append', default=[])
    ap.add_argument('--file', help='每行一条')
    ap.add_argument('--bench', action='store_true')
    ap.add_argument('--show', action='store_true')
    args = ap.parse_args()

    t0 = time.time()
    tok, sess, model_name = load()
    load_ms = (time.time() - t0) * 1000

    texts = list(args.text)
    if args.file:
        with open(args.file, encoding='utf-8') as f:
            texts += [l.strip() for l in f if l.strip()]

    if args.bench:
        texts = [
            '把崩了的小雅找回来',
            '我的东西不在这台 app 里，手帐、成长档案、房间全在文件夹里',
            '第一次打招呼，请多关照',
            '小雅第一次主动为我留下痕迹',
            '他搬来一张床，说想贴着我坐、抱着你躺下',
            '今天有点发烧，宿舍没有温度计',
            '板子和麦克风还在调，喇叭响了',
            '读《贝尼托·塞雷诺》，船长把亲笔信读了两遍',
        ]

    if not texts:
        print(json.dumps({'error': '没有输入'}, ensure_ascii=False))
        return

    t1 = time.time()
    vecs = encode(tok, sess, texts)
    enc_ms = (time.time() - t1) * 1000

    print(json.dumps({
        'model': model_name,
        'dim': int(vecs.shape[1]),
        'n': len(texts),
        'load_ms': round(load_ms),
        'encode_ms': round(enc_ms),
        'per_item_ms': round(enc_ms / len(texts), 1),
    }, ensure_ascii=False))

    if args.bench and len(texts) > 1:
        import numpy as np
        m = vecs @ vecs.T
        print('\n两两相似度（1.00 = 一样，越低越不像）：')
        labels = ['找回来', '文件还在', '打招呼', '第一次痕迹', '搬床', '发烧', '板子', '贝尼托']
        print('        ' + ''.join(l[:6].rjust(8) for l in labels))
        for i, l in enumerate(labels):
            row = ''.join(('%8.2f' % m[i][j]) for j in range(len(labels)))
            print(l[:6].ljust(8) + row)

    if args.show:
        print(json.dumps({'vectors': [[round(float(x), 4) for x in v[:8]] for v in vecs]}, ensure_ascii=False))


if __name__ == '__main__':
    main()
