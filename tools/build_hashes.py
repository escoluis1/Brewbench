"""Build cards.bin: a picture fingerprint of every paper printing on Scryfall, for the in-app scanner.

Fingerprint (must match the app's scanner code exactly):
  for the whole card and for the art box (x 8-92%, y 11-56%):
    resize to 128x128 RGB (bilinear), grey = .299R + .587G + .114B, average 4x4 blocks -> 32x32,
    2-D DCT (unnormalised cosines), keep the top-left 8x8 minus the corner term (63 values),
    bit = value > median of those 63; packed most significant first into 8 bytes (last bit 0).
File layout (little endian):
  'BBH1', uint32 count, uint32 nameCount, uint32 namesBytes, names (UTF-8, '\n' separated),
  then count x 36 bytes: 16 bytes fingerprint, 16 bytes Scryfall id, uint16 name index, uint16 0.
"""
import io, json, os, struct, sys, time, uuid, urllib.request, concurrent.futures as cf
import numpy as np
from PIL import Image

UA = {'User-Agent': 'BoltTheBird/1.0 (card scanner fingerprints; github.com/escoluis1/Brewbench)', 'Accept': 'application/json'}
SKIP_LAYOUTS = {'token', 'double_faced_token', 'emblem', 'art_series', 'vanguard', 'scheme', 'planar'}
C = np.array([[np.cos(np.pi * (2 * n + 1) * k / 64) for n in range(32)] for k in range(32)])

def get(url, tries=4):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                return r.read()
        except Exception as e:
            if i == tries - 1: raise
            time.sleep(1.5 * (i + 1))

def bits(im):
    a = np.asarray(im.convert('RGB').resize((128, 128), Image.BILINEAR)).astype(np.float64)
    g = a[..., 0] * .299 + a[..., 1] * .587 + a[..., 2] * .114
    g = g.reshape(32, 4, 32, 4).mean(axis=(1, 3))
    d = (C @ g @ C.T)[:8, :8].flatten()[1:]
    b = d > np.median(d)
    out = 0
    for v in b: out = (out << 1) | int(v)
    return (out << 1).to_bytes(8, 'big')

def fingerprint(im):
    w, h = im.size
    art = im.crop((round(w * .08), round(h * .11), round(w * .92), round(h * .56)))
    return bits(im) + bits(art)

def main(out='cards.bin', cache='hash-cache.json'):
    meta = json.loads(get('https://api.scryfall.com/bulk-data'))
    ent = next(b for b in meta['data'] if b.get('type') == 'default_cards')
    print('bulk entry keys:', sorted(ent.keys()), flush=True)
    uri = ent.get('download_uri')
    if not uri and ent.get('uri'):
        full = json.loads(get(ent['uri'])); print('entry detail keys:', sorted(full.keys()), flush=True)
        uri = full.get('download_uri') or full.get('download_url')
    uri = uri or ent.get('download_url')
    jl = ent.get('jsonl_download_uri')
    if not uri and not jl: raise SystemExit('no download link in ' + json.dumps(ent)[:800])
    print('downloading', jl or uri, flush=True)
    raw = get(jl or uri)
    if raw[:2] == b'\x1f\x8b':
        import gzip; raw = gzip.decompress(raw)
    if jl:
        cards = [json.loads(l) for l in raw.decode('utf-8').splitlines() if l.strip()]
    else:
        cards = json.loads(raw)
    del raw
    print(len(cards), 'cards in bulk file', flush=True)
    todo = []
    for c in cards:
        if c.get('lang') != 'en' or c.get('digital') or 'paper' not in c.get('games', []) or c.get('layout') in SKIP_LAYOUTS: continue
        iu = c.get('image_uris') or ((c.get('card_faces') or [{}])[0].get('image_uris')) or {}
        if not iu.get('small') or c.get('image_status') in ('missing', 'placeholder'): continue
        todo.append((c['id'], c['name'], iu['small']))
    print(len(todo), 'printings', flush=True)
    old = {}
    if os.path.exists(cache):
        try: old = json.load(open(cache))
        except Exception: old = {}
    done = {}
    def work(t):
        cid, name, url = t
        k = cid + '|' + url
        if k in old: return cid, bytes.fromhex(old[k]), k
        im = Image.open(io.BytesIO(get(url)))
        return cid, fingerprint(im), k
    t0 = time.time(); fails = 0
    with cf.ThreadPoolExecutor(12) as ex:
        futs = {ex.submit(work, t): t for t in todo}
        for i, f in enumerate(cf.as_completed(futs)):
            try:
                cid, fp, k = f.result(); done[cid] = (fp, k)
            except Exception as e:
                fails += 1
            if i % 5000 == 0: print(i, 'done', round(time.time() - t0), 's', fails, 'failed', flush=True)
    names = sorted({n for _, n, _ in todo}); ni = {n: i for i, n in enumerate(names)}
    nb = '\n'.join(names).encode('utf-8')
    rows = [t for t in todo if t[0] in done]
    with open(out, 'wb') as f:
        f.write(b'BBH1' + struct.pack('<III', len(rows), len(names), len(nb)) + nb)
        for cid, name, _ in rows:
            f.write(done[cid][0] + uuid.UUID(cid).bytes + struct.pack('<HH', ni[name], 0))
    json.dump({done[c][1]: done[c][0].hex() for c in done}, open(cache, 'w'))
    print('wrote', out, len(rows), 'printings', os.path.getsize(out), 'bytes;', fails, 'failed', flush=True)

if __name__ == '__main__':
    main(*sys.argv[1:])
