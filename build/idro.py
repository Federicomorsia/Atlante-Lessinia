"""Corsi d'acqua con forma realistica: larghezza che cresce verso valle, curve ammorbidite, alvei dei fiumi come aree.

Solo libreria standard. Ingresso: raw/osm_water.json (Overpass, vie con nodi) e data/osm_idrografia_aree.geojson.
Uscita, in app/data/ e data/: osm_idrografia_linee.geojson, ogni corso d'acqua spezzato in tratti di larghezza costante:
    w       larghezza stimata del corso d'acqua, metri (classi logaritmiche)
    monte   km di reticolo a monte del tratto (accumulo lungo la rete orientata di OSM)
    alveo   1 se il tratto scorre dentro un'area d'acqua disegnata in OSM (fiume, lago, bacino): la forma la dà l'area
La larghezza è una stima cartografica, non una misura: w = 1 + 1.4·√(km a monte), con un minimo per i fiumi; canali e rogge 4 m fissi.
"""
import json, math, os
from collections import defaultdict, deque

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
W, S, E, N = 10.80, 45.48, 11.34, 45.84
OUTS = [os.path.join(ROOT, 'app/data'), os.path.join(ROOT, 'data')]
KINDS = {'river', 'stream', 'canal'}
FLOOR = {'river': 25.0, 'canal': 4.0, 'stream': 1.0}
KX, KY = math.cos(math.radians(45.66)) * 111320.0, 110540.0


def dist(a, b): return math.hypot((b[0] - a[0]) * KX, (b[1] - a[1]) * KY)


def width(km, tipo):
    w = FLOOR['canal'] if tipo == 'canal' else max(FLOOR[tipo], 1 + 1.4 * math.sqrt(km))
    q = round(math.log(w) / math.log(1.25))          # classi del 25%: abbastanza fini per una rastremazione continua
    return round(1.25 ** q, 1)


def chaikin(pts, it=2):
    """Ammorbidisce gli spigoli tenendo fermi gli estremi (che sono confluenze o sorgenti)."""
    for _ in range(it):
        if len(pts) < 3: return pts
        out = [pts[0]]
        for a, b in zip(pts, pts[1:]):
            out += [(.75 * a[0] + .25 * b[0], .75 * a[1] + .25 * b[1]), (.25 * a[0] + .75 * b[0], .25 * a[1] + .75 * b[1])]
        out[1:2] = []; out[-1:] = []; out.append(pts[-1])
        pts = out
    return pts


def simplify(pts, tol):
    if len(pts) < 3: return pts
    xy = [(p[0] * KX, p[1] * KY) for p in pts]
    keep = [False] * len(pts); keep[0] = keep[-1] = True
    st = [(0, len(pts) - 1)]
    while st:
        i, j = st.pop(); (ax, ay), (bx, by) = xy[i], xy[j]; dx, dy = bx - ax, by - ay; L = math.hypot(dx, dy)
        best, bi = -1.0, -1
        for m in range(i + 1, j):
            px, py = xy[m]; d = abs(dy * (px - ax) - dx * (py - ay)) / L if L else math.hypot(px - ax, py - ay)
            if d > best: best, bi = d, m
        if best > tol: keep[bi] = True; st += [(i, bi), (bi, j)]
    return [p for p, f in zip(pts, keep) if f]


def inside(x, y): return W <= x <= E and S <= y <= N


# ---- aree d'acqua (per riconoscere i tratti che scorrono dentro un alveo disegnato)
RINGS, GRID, G = [], defaultdict(list), 0.01
for f in json.load(open(os.path.join(ROOT, 'data/osm_idrografia_aree.geojson')))['features']:
    g = f['geometry']; polys = [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']
    for p in polys:
        xs = [c[0] for c in p[0]]; ys = [c[1] for c in p[0]]; i = len(RINGS)
        RINGS.append((p, (min(xs), min(ys), max(xs), max(ys))))
        for gx in range(int(min(xs) / G), int(max(xs) / G) + 1):
            for gy in range(int(min(ys) / G), int(max(ys) / G) + 1): GRID[gx, gy].append(i)


def in_ring(x, y, r):
    c = False
    for (x0, y0), (x1, y1) in zip(r, r[1:]):
        if (y0 > y) != (y1 > y) and x < (x1 - x0) * (y - y0) / (y1 - y0) + x0: c = not c
    return c


def in_water(x, y):
    for i in GRID.get((int(x / G), int(y / G)), ()):
        p, (a, b, c, d) = RINGS[i]
        if a <= x <= c and b <= y <= d and in_ring(x, y, p[0]) and not any(in_ring(x, y, h) for h in p[1:]): return True
    return False


# ---- rete orientata: OSM disegna i corsi d'acqua nel verso della corrente
raw = json.load(open(os.path.join(ROOT, 'raw/osm_water.json')))
NODE = {e['id']: (e['lon'], e['lat']) for e in raw['elements'] if e['type'] == 'node'}
WAYS = [e for e in raw['elements'] if e['type'] == 'way' and e.get('tags', {}).get('waterway') in KINDS]
stamp = raw.get('osm3s', {}).get('timestamp_osm_base')

out_e, indeg, use = defaultdict(list), defaultdict(int), defaultdict(int)
for w in WAYS:
    ns = [n for n in w['nodes'] if n in NODE]
    for n in ns: use[n] += 1
    canal = w['tags']['waterway'] == 'canal'
    for a, b in zip(ns, ns[1:]):
        if a == b: continue
        out_e[a].append((b, dist(NODE[a], NODE[b]), canal)); indeg[b] += 1
# accumulo dei km a monte (Kahn). I canali e le rogge non accumulano né trasmettono (derivazioni artificiali, spesso ad anello);
# le biforcazioni naturali passano tutto a entrambi i rami; i cicli restano con quel che hanno
acc = defaultdict(float)
q = deque(n for n in out_e if indeg[n] == 0)
deg = dict(indeg)
while q:
    a = q.popleft()
    for b, L, canal in out_e[a]:
        if not canal: acc[b] += acc[a] + L
        deg[b] -= 1
        if deg[b] == 0: q.append(b)

# nodi di giunzione: confluenze, estremi delle vie. Qui la linea si spezza e l'ammorbidimento non sposta il punto
for w in WAYS:
    ns = [n for n in w['nodes'] if n in NODE]
    if ns: use[ns[0]] += 1; use[ns[-1]] += 1

feats, nseg = [], 0
for w in WAYS:
    t = w['tags']; tipo = t['waterway']
    ns = [n for n in w['nodes'] if n in NODE]
    if len(ns) < 2: continue
    props = {'tipo': tipo}
    if t.get('name'): props['nome'] = t['name']
    if t.get('intermittent'): props['intermittente'] = t['intermittent']
    props['osm_id'] = f"way/{w['id']}"
    # pezzi tra giunzioni
    cuts = [0] + [i for i in range(1, len(ns) - 1) if use[ns[i]] > 1] + [len(ns) - 1]
    for i0, i1 in zip(cuts, cuts[1:]):
        piece = ns[i0:i1 + 1]
        km0 = acc[piece[0]] / 1000
        pts = chaikin([NODE[n] for n in piece])
        # suddivisione in tratti di larghezza e appartenenza all'alveo costanti
        run, cur, d = [], None, 0.0
        def flush():
            if len(run) > 1 and any(inside(*p) for p in run):
                c = simplify(run, 1.5)
                c = [[round(x, 5), round(y, 5)] for x, y in c if True]
                c = [p for j, p in enumerate(c) if j == 0 or p != c[j - 1]]
                if len(c) > 1:
                    feats.append({'type': 'Feature', 'properties': dict(props, w=cur[0], monte=round(km0 + d / 1000, 1), **({'alveo': 1} if cur[1] else {})),
                                  'geometry': {'type': 'LineString', 'coordinates': c}})
        for j, p in enumerate(pts):
            if j: d += dist(pts[j - 1], p)
            mid = p if j == 0 else ((pts[j - 1][0] + p[0]) / 2, (pts[j - 1][1] + p[1]) / 2)
            key = (width(km0 + d / 1000, tipo), in_water(*mid))
            if cur is None: cur = key
            if key != cur and j:
                run.append(p); flush(); run = [p]; cur = key
            else: run.append(p)
        flush()

# ritaglio grossolano: si tengono i tratti con almeno un vertice nell'estensione (come prima, i bordi sono fuori quadro)
fc = {'type': 'FeatureCollection', 'fonte': 'OpenStreetMap contributors (ODbL)', 'aggiornato': stamp, 'features': feats}
txt = json.dumps(fc, ensure_ascii=False, separators=(',', ':'))
for o in OUTS:
    if os.path.isdir(o): open(os.path.join(o, 'osm_idrografia_linee.geojson'), 'w').write(txt)
ws = sorted(f['properties']['w'] for f in feats if not f['properties'].get('alveo'))
print('osm_idrografia_linee', len(feats), 'tratti,', len(txt) // 1024, 'KB; in alveo', sum(1 for f in feats if f['properties'].get('alveo')),
      '; larghezze m: min', ws[0], 'mediana', ws[len(ws) // 2], 'p95', ws[int(len(ws) * .95)], 'max', ws[-1], '· dati OSM al', stamp)
