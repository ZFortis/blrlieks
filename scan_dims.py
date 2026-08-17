#!/usr/bin/env python3
"""扫描所有媒体的固有宽高，输出 media_dims.json 供 aspect-ratio 精确占位。"""
import json, os, subprocess, concurrent.futures

from media_common import MEDIA_EXTS

BASE = os.path.dirname(os.path.abspath(__file__))
MEDIA = os.path.join(BASE, 'bdsmlr_media')
OUT = os.path.join(BASE, 'media_dims.json')

files = sorted(f for f in os.listdir(MEDIA)
               if f.rsplit('.', 1)[-1].lower() in MEDIA_EXTS)


def probe(f):
    p = os.path.join(MEDIA, f)
    r = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                        '-show_entries', 'stream=width,height',
                        '-of', 'csv=s=x:p=0', p], capture_output=True, text=True)
    s = r.stdout.strip()
    if 'x' in s:
        w, h = s.split('x', 1)
        try:
            return f, [int(w), int(h)]
        except ValueError:
            pass
    return f, None


with concurrent.futures.ThreadPoolExecutor(max_workers=16) as ex:
    results = list(ex.map(probe, files))

dims = {f: d for f, d in results if d}
missing = [f for f, d in results if not d]
json.dump(dims, open(OUT, 'w'), indent=0)
print(f'{len(dims)}/{len(files)} ok, saved to {OUT}')
if missing:
    print('missing:', missing)
