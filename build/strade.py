"""Tutta la rete stradale di OpenStreetMap sull'estensione dell'atlante: dalle autostrade alle strade dei paesi, dalle piste ai sentieri.

Solo libreria standard (nessun geopandas). Ingresso: raw/osm_highway_*.json, scaricati da Overpass con
    [out:json][timeout:240];way["highway"](S,O,N,E);out tags geom;
in quattro quadranti (vedi README). Uscita, in app/data/ e data/:
    osm_viabilita.geojson       strade carrabili: autostrade … strade residenziali, di servizio, pedonali
    osm_piste_sentieri.geojson  piste forestali, sentieri, mulattiere, marciapiedi, scale, ciclabili, vie ferrate
Ogni tratto è ritagliato sull'estensione, semplificato (Douglas-Peucker in metri) e arrotondato a 5 decimali (~1 m).
"""
import glob, json, math, os
from collections import Counter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
W, S, E, N = 10.80, 45.48, 11.34, 45.84
OUTS = [os.path.join(ROOT, 'app/data'), os.path.join(ROOT, 'data')]

ROADS = {'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street',
         'pedestrian', 'service', 'road', 'busway'}
TRAILS = {'track', 'path', 'bridleway', 'footway', 'steps', 'cycleway', 'via_ferrata'}
SIMP = {'viabilita': 4.0, 'piste': 5.0}          # tolleranza di semplificazione, metri (come scripts/03_osm.py)


def clip(pts):
    """Ritaglia una polilinea [(lon, lat)] sul rettangolo dell'estensione (Liang-Barsky per segmento): lista di polilinee."""
    out, cur = [], []
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        dx, dy, t0, t1, ok = x1 - x0, y1 - y0, 0.0, 1.0, True
        for p, q in ((-dx, x0 - W), (dx, E - x0), (-dy, y0 - S), (dy, N - y0)):
            if p == 0:
                if q < 0: ok = False; break
            else:
                t = q / p
                if p < 0: t0 = max(t0, t)
                else: t1 = min(t1, t)
        if not ok or t0 > t1:
            if len(cur) > 1: out.append(cur)
            cur = []; continue
        a = (x0 + t0 * dx, y0 + t0 * dy); b = (x0 + t1 * dx, y0 + t1 * dy)
        if not cur: cur = [a]
        elif cur[-1] != a:
            if len(cur) > 1: out.append(cur)
            cur = [a]
        cur.append(b)
        if t1 < 1:
            if len(cur) > 1: out.append(cur)
            cur = []
    if len(cur) > 1: out.append(cur)
    return out


def simplify(pts, tol):
    """Douglas-Peucker con le coordinate convertite in metri locali (equirettangolare, sufficiente su pochi km)."""
    if len(pts) < 3: return pts
    k = math.cos(math.radians(pts[0][1])) * 111320.0
    xy = [(p[0] * k, p[1] * 110540.0) for p in pts]
    keep = [False] * len(pts); keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        (ax, ay), (bx, by) = xy[i], xy[j]
        dx, dy = bx - ax, by - ay; L = math.hypot(dx, dy)
        best, bi = -1.0, -1
        for m in range(i + 1, j):
            px, py = xy[m]
            d = abs(dy * (px - ax) - dx * (py - ay)) / L if L else math.hypot(px - ax, py - ay)
            if d > best: best, bi = d, m
        if best > tol:
            keep[bi] = True; stack += [(i, bi), (bi, j)]
    return [p for p, f in zip(pts, keep) if f]


def feature(el, kind):
    t = el['tags']; tipo = t['highway'].removesuffix('_link')
    p = {'tipo': tipo}
    if t['highway'].endswith('_link'): p['raccordo'] = 1
    for src, dst in (('name', 'nome'), ('ref', 'ref'), ('surface', 'superficie'), ('tracktype', 'tracktype'),
                     ('service', 'servizio'), ('sac_scale', 'sac_scale'), ('access', 'accesso')):
        if t.get(src): p[dst] = t[src]
    p['osm_id'] = f"way/{el['id']}"
    lines = []
    for part in clip([(g['lon'], g['lat']) for g in el['geometry']]):
        part = [(round(x, 5), round(y, 5)) for x, y in simplify(part, SIMP[kind])]
        part = [c for i, c in enumerate(part) if i == 0 or c != part[i - 1]]
        if len(part) > 1: lines.append([list(c) for c in part])
    if not lines: return None
    geom = {'type': 'LineString', 'coordinates': lines[0]} if len(lines) == 1 else {'type': 'MultiLineString', 'coordinates': lines}
    return {'type': 'Feature', 'properties': p, 'geometry': geom}


seen, out, skipped = set(), {'viabilita': [], 'piste': []}, Counter()
files = sorted(glob.glob(os.path.join(ROOT, 'raw/osm_highway_*.json')))
assert files, 'mancano raw/osm_highway_*.json'
stamp = None
for f in files:
    d = json.load(open(f)); stamp = d.get('osm3s', {}).get('timestamp_osm_base', stamp)
    for el in d['elements']:
        if el['type'] != 'way' or el['id'] in seen or 'geometry' not in el: continue
        seen.add(el['id']); t = el.get('tags', {}); h = t.get('highway', '').removesuffix('_link')
        if t.get('area') == 'yes': skipped['area'] += 1; continue
        kind = 'viabilita' if h in ROADS else 'piste' if h in TRAILS else None
        if not kind: skipped[t.get('highway')] += 1; continue
        ft = feature(el, kind)
        if ft: out[kind].append(ft)

names = {'viabilita': 'osm_viabilita', 'piste': 'osm_piste_sentieri'}
for kind, feats in out.items():
    fc = {'type': 'FeatureCollection', 'fonte': 'OpenStreetMap contributors (ODbL)', 'aggiornato': stamp, 'features': feats}
    txt = json.dumps(fc, ensure_ascii=False, separators=(',', ':'))
    for o in OUTS:
        if os.path.isdir(o): open(os.path.join(o, names[kind] + '.geojson'), 'w').write(txt)
    print(names[kind], len(feats), 'tratti,', len(txt) // 1024, 'KB', dict(Counter(x['properties']['tipo'] for x in feats).most_common()))
print('esclusi:', dict(skipped.most_common(12)), '· dati OSM al', stamp)
