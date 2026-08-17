#!/usr/bin/env python3
import json, os, re, subprocess, time

BASE = os.path.dirname(os.path.abspath(__file__))
IDS_FILE = os.path.join(BASE, 'likes_raw.txt')
OUT_DIR = os.path.join(BASE, 'bdsmlr_media')
STATE_FILE = os.path.join(BASE, 'download_state.json')
FAIL_FILE = os.path.join(BASE, 'download_failed.txt')
API = 'https://api-prod.bdsmlr.com/v2/api/get-post-detail'
UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'

os.makedirs(OUT_DIR, exist_ok=True)

def get_post(post_id):
    for attempt in range(8):
        r = subprocess.run(['curl', '-s', '--max-time', '30', '--connect-timeout', '10',
                            '-X', 'POST', API,
                            '-H', 'Content-Type: application/json',
                            '-H', 'Origin: https://bdsmlr.com',
                            '-d', json.dumps({'post_id': str(post_id)}),
                            '-A', UA], capture_output=True, text=True)
        if r.returncode != 0:
            time.sleep(2); continue
        try:
            d = json.loads(r.stdout)
        except json.JSONDecodeError:
            time.sleep(2); continue
        if 'post' not in d:
            if '429' in r.stdout or 'too many' in r.stdout.lower():
                time.sleep(10 * (attempt + 1)); continue
            return None
        return d['post']
    return None

def probe(url):
    r = subprocess.run(['curl', '-s', '-o', '/dev/null', '-w', '%{http_code}',
                        '-r', '0-0', '--max-time', '8', '--connect-timeout', '5',
                        '-A', UA, '-H', 'Referer: https://bdsmlr.com/', url],
                       capture_output=True, text=True)
    return r.returncode == 0 and r.stdout.strip() in ('200', '206')

def download(url, path):
    r = subprocess.run(['curl', '-s', '-f', '--max-time', '60', '--connect-timeout', '10',
                        '-A', UA, '-H', 'Referer: https://bdsmlr.com/',
                        '-o', path, url], capture_output=True, text=True)
    return r.returncode == 0 and os.path.exists(path) and os.path.getsize(path) > 0

def safe_name(url):
    m = re.search(r'\.(jpg|jpeg|png|gif|webp|mp4|m4v|webm)(?=\?|$)', url, re.IGNORECASE)
    return m.group(1).replace('jpeg', 'jpg') if m else 'bin'

def main():
    ids = [l.strip().split('/')[-1] for l in open(IDS_FILE) if l.strip()]
    done = set()
    if os.path.exists(STATE_FILE):
        done = set(json.load(open(STATE_FILE)).get('done', []))

    total = len(ids)
    start = time.time()
    failures = []
    n = 0
    total_bytes = 0

    for post_id in ids:
        if post_id in done:
            continue
        n += 1

        post = get_post(post_id)
        if post is None:
            failures.append((post_id, 'API_ERR'))
            done.add(post_id)
            json.dump({'done': sorted(done)}, open(STATE_FILE, 'w'))
            continue

        items = (post.get('mediaRepresentation') or {}).get('items') or []
        if not items:
            failures.append((post_id, 'NO_MEDIA'))
            done.add(post_id)
            json.dump({'done': sorted(done)}, open(STATE_FILE, 'w'))
            continue

        got_any = False
        for idx, item in enumerate(items, 1):
            ori = item.get('original') or {}
            alts = [a['url'] for a in (item.get('alternates') or []) if a.get('url')]
            orig_url = ori.get('url')
            base = os.path.join(OUT_DIR, f'{post_id}_{idx:02d}')

            if orig_url:
                path = f'{base}.{safe_name(orig_url)}'
                if os.path.exists(path) and os.path.getsize(path) > 0:
                    got_any = True
                    total_bytes += os.path.getsize(path)
                    continue
                if probe(orig_url) and download(orig_url, path):
                    got_any = True
                    total_bytes += os.path.getsize(path)
                    continue

            if alts:
                path = f'{base}.{safe_name(alts[0])}'
                if os.path.exists(path) and os.path.getsize(path) > 0:
                    got_any = True
                    total_bytes += os.path.getsize(path)
                    continue
                if download(alts[0], path):
                    got_any = True
                    total_bytes += os.path.getsize(path)
                    continue

            if orig_url:
                path = f'{base}.{safe_name(orig_url)}'
                if download(orig_url, path):
                    got_any = True
                    total_bytes += os.path.getsize(path)

        if not got_any:
            failures.append((post_id, 'ALL_FAIL'))

        done.add(post_id)
        json.dump({'done': sorted(done)}, open(STATE_FILE, 'w'))

        if n % 25 == 0 or n == total:
            el = time.time() - start
            rate = n / el
            eta = (total - n) / rate / 60 if rate else 0
            print(f'[{time.strftime("%H:%M:%S")}] {n}/{total} posts, '
                  f'ETA {eta:.1f}m, downloaded {total_bytes/1e6:.0f}MB', flush=True)

        time.sleep(0.5)

    with open(FAIL_FILE, 'w') as f:
        for pid, reason in failures:
            f.write(f'{pid}\t{reason}\n')
    print(f'DONE. {total} posts processed. Failures: {len(failures)}')
    print(f'Total downloaded: {total_bytes/1e6:.0f}MB')

if __name__ == '__main__':
    main()
