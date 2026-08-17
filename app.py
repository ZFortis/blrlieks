#!/usr/bin/env python3
import json, os
from flask import Flask, render_template, send_from_directory

from media_common import MEDIA_EXTS, VIDEO_EXTS

BASE = os.path.dirname(os.path.abspath(__file__))
MEDIA_DIR = os.path.join(BASE, 'bdsmlr_media')
os.makedirs(MEDIA_DIR, exist_ok=True)

app = Flask(__name__)

# 媒体固有宽高（scan_dims.py 生成），内联 aspect-ratio 占位防止未加载时高度为 0
MEDIA_DIMS = {}
_dims_file = os.path.join(BASE, 'media_dims.json')
try:
    with open(_dims_file) as f:
        MEDIA_DIMS = json.load(f)
except (OSError, json.JSONDecodeError):
    pass

# 当前无已知损坏文件（历史上 408435946_05.webp 曾被误判损坏，
# 实际是 ffprobe 不支持的动画 webp 变体，浏览器显示正常）
BROKEN = set()

_dir_mtime = None
_posts_cache = None

def get_posts():
    global _dir_mtime, _posts_cache
    mt = os.path.getmtime(MEDIA_DIR)
    if _posts_cache is None or mt != _dir_mtime:
        _dir_mtime = mt
        files = sorted(f for f in os.listdir(MEDIA_DIR)
                       if f.rsplit('.', 1)[-1].lower() in MEDIA_EXTS)
        posts = []
        for f in files:
            pid = f.split('_')[0]
            item = {'f': f, 'video': f.rsplit('.', 1)[-1].lower() in VIDEO_EXTS}
            if posts and posts[-1]['id'] == pid:
                posts[-1]['items'].append(item)
            else:
                posts.append({'id': pid, 'items': [item]})
        _posts_cache = posts
    return _posts_cache

@app.route('/')
def index():
    posts = get_posts()
    total = sum(len(p['items']) for p in posts)
    return render_template('index.html', posts=posts, total=total,
                           post_count=len(posts), broken=BROKEN,
                           media_dims=MEDIA_DIMS)

@app.route('/media/<path:filename>')
def media(filename):
    return send_from_directory(MEDIA_DIR, filename)

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5010, debug=False)
