/* Lessinia a matrice — tavola a simboli su Canvas 2D, senza librerie.
   Il modello è una GRIGLIA di celle classificate (Uint8Array), costruita nel browser dai GeoJSON di data/.
   Pipeline: buildGrid(lato cella) → transform(griglia, parametri) → render(griglia, vista).
   I cursori futuri agiranno solo su transform(): la rasterizzazione e il disegno restano uguali.
   Nessuna coordinata o dato tematico è scritto qui: estensione e viste vengono da data/catalogo.json. */
(async function () {
'use strict';
const $ = s => document.querySelector(s);
const getJSON = u => fetch(u).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); });
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const INK = '#1D2226', INK2 = '#4B5359', PAPER = '#F3F4F0', RULE = '#D6D9D2', WATER = '#5C8DAF';

// ---------------------------------------------------------------- classi della griglia
const K = { VUOTO: 0, BOSCO: 1, PRATERIA: 2, ARBUSTO: 3, ROCCIA: 4, ABITATO: 5, ACQUA: 6 };
const NOMI = ['senza dato', 'bosco', 'prateria / prato-pascolo', 'arbusteto / brughiera', 'roccia / ghiaione', 'abitato / cava', 'acqua'];
const OPEN_CLASS = { 'prateria / prato-pascolo': K.PRATERIA, 'arbusteto / brughiera': K.ARBUSTO, 'roccia / ghiaione': K.ROCCIA, 'abitato': K.ABITATO, 'cava': K.ABITATO };
const PRIORITY = [K.PRATERIA, K.ARBUSTO, K.ROCCIA, K.BOSCO, K.ABITATO, K.ACQUA];   // rasterizzazione: l'ultima vince

// ---------------------------------------------------------------- simboli (u = lato del blocco in px a schermo)
// add(path, x, y, u, bi, bj): aggiunge al Path2D della classe il segno centrato in (x, y).
const SYM = {
  // albero stilizzato: fusto verticale con due chevron in cima; leggero scarto deterministico per cella, come un disegno a mano
  [K.BOSCO]: { label: 'Bosco', mode: 'stroke', lw: u => clamp(u * .07, .6, 1.6),
    add(p, x, y, u, bi, bj) {
      const h = hash(bi, bj), jx = ((h & 255) / 255 - .5) * u * .3, jy = (((h >> 8) & 255) / 255 - .5) * u * .3;
      const cx = x + jx, top = y - u * .4 + jy, bot = y + u * .4 + jy, a = u * .17, d = u * .2, g = u * .16;
      p.moveTo(cx, bot); p.lineTo(cx, top);
      p.moveTo(cx - a, top + d); p.lineTo(cx, top); p.lineTo(cx + a, top + d);
      p.moveTo(cx - a, top + d + g); p.lineTo(cx, top + g); p.lineTo(cx + a, top + d + g);
    } },
  [K.PRATERIA]: { label: 'Prateria, prato-pascolo', note: 'vuoto', mode: null },
  [K.ARBUSTO]: { label: 'Arbusteto, brughiera', mode: 'fill',
    add(p, x, y, u) { const r = clamp(u * .1, .6, 2.4); p.moveTo(x + r, y); p.arc(x, y, r, 0, Math.PI * 2); } },
  [K.ROCCIA]: { label: 'Roccia, ghiaione', mode: 'stroke', lw: u => clamp(u * .07, .6, 1.6),
    add(p, x, y, u, bi, bj) { const r = u * .2, o = ((bi + bj) & 1) ? u * .12 : -u * .12; p.moveTo(x - r + o, y + r); p.lineTo(x + r + o, y - r); } },
  [K.ABITATO]: { label: 'Abitato, cava', mode: 'stroke', lw: u => clamp(u * .06, .5, 1.3),
    add(p, x, y, u) { const h = u / 2; p.moveTo(x - h, y + h); p.lineTo(x + h, y - h); } }
};
function hash(i, j) { let h = (i * 374761393 + j * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return (h ^ (h >>> 16)) >>> 0; }
const MIN_BLOCK_PX = 8;         // sotto questa misura a schermo si salta una cella su due (o più)

// ---------------------------------------------------------------- dati
const [CAT, BOSCHI, APERTO, ACQ_A, ACQ_L, CONF, AP] = await Promise.all([
  'data/catalogo.json', 'data/osm_boschi.geojson', 'data/osm_copertura_aperta.geojson', 'data/osm_idrografia_aree.geojson',
  'data/osm_idrografia_linee.geojson', 'data/confine_veneto_trentino.geojson', 'data/aree_protette_natda.geojson'
].map(getJSON));

// ---------------------------------------------------------------- proiezione (Web Mercator, y verso il basso, origine nell'angolo NO dell'estensione)
const R = 6378137, D2R = Math.PI / 180;
const EXT = CAT.estensione;                                   // [W, S, E, N]
const X0 = R * EXT[0] * D2R, Y0 = -R * Math.log(Math.tan(Math.PI / 4 + EXT[3] * D2R / 2));
const px = lon => R * lon * D2R - X0;
const py = lat => -R * Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2)) - Y0;
const unproject = (x, y) => [(x + X0) / R / D2R, (2 * Math.atan(Math.exp(-(y + Y0) / R)) - Math.PI / 2) / D2R];
const EXT_W = px(EXT[2]), EXT_H = py(EXT[1]);
const KCOS = Math.cos((EXT[1] + EXT[3]) / 2 * D2R);          // metri al suolo per unità Mercator, al centro

// ---------------------------------------------------------------- geometrie → Path2D (una volta sola)
function rings(p, rs, close) { for (const r of rs) { r.forEach((c, i) => i ? p.lineTo(px(c[0]), py(c[1])) : p.moveTo(px(c[0]), py(c[1]))); if (close) p.closePath(); } }
function polyPath(feats) {
  const p = new Path2D();
  for (const f of feats) { const g = f.geometry; if (!g) continue;
    if (g.type === 'Polygon') rings(p, g.coordinates, true);
    else if (g.type === 'MultiPolygon') g.coordinates.forEach(c => rings(p, c, true)); }
  return p;
}
function linePath(feats) {
  const p = new Path2D();
  for (const f of feats) { const g = f.geometry; if (!g) continue;
    if (g.type === 'LineString') rings(p, [g.coordinates], false);
    else if (g.type === 'MultiLineString') rings(p, g.coordinates, false);
    else if (g.type === 'Polygon') rings(p, g.coordinates, true);
    else if (g.type === 'MultiPolygon') g.coordinates.forEach(c => rings(p, c, true)); }
  return p;
}
const COVER = {
  [K.BOSCO]: polyPath(BOSCHI.features),
  [K.ACQUA]: polyPath(ACQ_A.features)
};
for (const [cls, k] of Object.entries(OPEN_CLASS)) {
  const feats = APERTO.features.filter(f => f.properties.classe === cls);
  if (!COVER[k]) COVER[k] = new Path2D();
  COVER[k].addPath(polyPath(feats));
}
const fl = (t, named) => ACQ_L.features.filter(f => f.properties.tipo === t && (named == null || !!f.properties.nome === named));
const RIVERS = {
  river: linePath(fl('river')), canal: linePath(fl('canal')),
  named: linePath(fl('stream', true)), minor: linePath(fl('stream', false))
};
const LAKES = COVER[K.ACQUA];
const BORDER = linePath(CONF.features);
const PARK = linePath(AP.features.filter(f => f.properties.codice_euap === 'EUAP0241'));

// ---------------------------------------------------------------- 1. griglia
function buildGrid(cellM) {
  const cm = cellM / KCOS;                                    // lato della cella in unità Mercator
  const nx = Math.ceil(EXT_W / cm), ny = Math.ceil(EXT_H / cm);
  const c = document.createElement('canvas'); c.width = nx; c.height = ny;
  const x = c.getContext('2d', { willReadFrequently: true });
  const cls = new Uint8Array(nx * ny);
  for (const k of PRIORITY) {
    if (!COVER[k]) continue;
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, nx, ny);
    x.setTransform(1 / cm, 0, 0, 1 / cm, 0, 0); x.fill(COVER[k], 'evenodd');
    const d = x.getImageData(0, 0, nx, ny).data;
    for (let i = 0, n = nx * ny; i < n; i++) if (d[i * 4 + 3] >= 128) cls[i] = k;   // copertura > 50% della cella
  }
  return { nx, ny, cm, cellM, cls };
}

// ---------------------------------------------------------------- 2. trasformazioni (punto d'aggancio dei cursori)
/* Oggi è l'identità. Prossimi passi previsti:
   - espansione del bosco: distance transform della griglia (distanza di ogni cella dal bosco più vicino, calcolata una volta
     in buildGrid); il cursore è una soglia: le celle PRATERIA / VUOTO entro la soglia diventano BOSCO;
   - vincolo di quota: data/dem_quote_terrarium_3857.png campionato sulla stessa griglia (limite superiore del bosco);
   - transizioni: confrontando griglia prima/dopo, le celle che cambiano classe possono animare il simbolo. */
function transform(grid, params) { return grid; }

// ---------------------------------------------------------------- vista e disegno
const cv = $('#tav'), ctx = cv.getContext('2d');
const OPT = { water: true, minor: true, border: true, park: false };
const PARAMS = { cellM: +$('#cell').value };
let GRID = buildGrid(PARAMS.cellM), VIEWGRID = transform(GRID, PARAMS);
const V = { cx: EXT_W / 2, cy: EXT_H / 2, s: 1 };            // s = px CSS per unità Mercator
let W = 0, H = 0, DPR = 1, S_FIT = 1;

function bboxFit(b, pad = 24) {
  const x0 = px(b[0]), x1 = px(b[2]), y0 = py(b[3]), y1 = py(b[1]);
  V.cx = (x0 + x1) / 2; V.cy = (y0 + y1) / 2;
  V.s = Math.min((W - pad * 2) / (x1 - x0), (H - pad * 2) / (y1 - y0));
  limit(); draw();
}
function limit() {
  V.s = clamp(V.s, S_FIT * .85, S_FIT * 60);
  V.cx = clamp(V.cx, 0, EXT_W); V.cy = clamp(V.cy, 0, EXT_H);
}
function resize() {
  const r = cv.getBoundingClientRect(); W = r.width; H = r.height; DPR = window.devicePixelRatio || 1;
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  S_FIT = Math.min((W - 48) / EXT_W, (H - 48) / EXT_H);
}

let raf = 0;
function draw() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(ctx, VIEWGRID, V); updateScale(); }); }

function render(c, G, view) {
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  c.fillStyle = PAPER; c.fillRect(0, 0, W, H);
  const sx = X => (X - view.cx) * view.s + W / 2, sy = Y => (Y - view.cy) * view.s + H / 2;

  // --- matrice dei simboli
  const cp = G.cm * view.s, st = Math.max(1, Math.ceil(MIN_BLOCK_PX / cp)), u = cp * st, half = st >> 1;
  const i0 = Math.max(0, Math.floor(((-W / 2) / view.s + view.cx) / G.cm / st) * st);
  const i1 = Math.min(G.nx - 1, Math.ceil(((W / 2) / view.s + view.cx) / G.cm));
  const j0 = Math.max(0, Math.floor(((-H / 2) / view.s + view.cy) / G.cm / st) * st);
  const j1 = Math.min(G.ny - 1, Math.ceil(((H / 2) / view.s + view.cy) / G.cm));
  const P = {};
  for (const k in SYM) if (SYM[k].mode) P[k] = new Path2D();
  for (let j = j0; j <= j1; j += st) {
    const jj = Math.min(G.ny - 1, j + half), y = sy((j + st / 2) * G.cm);
    for (let i = i0; i <= i1; i += st) {
      const k = G.cls[jj * G.nx + Math.min(G.nx - 1, i + half)];
      const p = P[k]; if (!p) continue;
      SYM[k].add(p, sx((i + st / 2) * G.cm), y, u, i / st, j / st);
    }
  }
  c.strokeStyle = c.fillStyle = INK; c.lineCap = 'round'; c.lineJoin = 'round';
  for (const k in P) {
    const s = SYM[k];
    if (s.mode === 'fill') c.fill(P[k]); else { c.lineWidth = s.lw(u); c.stroke(P[k]); }
  }

  // --- vettori in coordinate mondo: lineWidth e dash vanno divisi per la scala
  c.setTransform(DPR * view.s, 0, 0, DPR * view.s, DPR * (W / 2 - view.cx * view.s), DPR * (H / 2 - view.cy * view.s));
  const k = 1 / view.s, zf = clamp(Math.sqrt(view.s / S_FIT), 1, 3.2);
  const wc = OPT.water ? WATER : INK;
  c.lineJoin = 'round'; c.lineCap = 'round';
  // cornice dell'estensione
  c.strokeStyle = RULE; c.lineWidth = k; c.strokeRect(0, 0, EXT_W, EXT_H);
  // laghi e alvei
  c.fillStyle = PAPER; c.fill(LAKES, 'evenodd');
  c.strokeStyle = wc; c.lineWidth = .9 * zf * k; c.stroke(LAKES);
  // corsi d'acqua
  const showMinor = OPT.minor && view.s > S_FIT * 1.8;
  if (showMinor) { c.lineWidth = .6 * zf * k; c.stroke(RIVERS.minor); }
  c.lineWidth = 1.05 * zf * k; c.stroke(RIVERS.named);
  c.lineWidth = 1.3 * zf * k; c.stroke(RIVERS.canal);
  c.lineWidth = 3.4 * zf * k; c.stroke(RIVERS.river);
  // confini
  if (OPT.park) { c.strokeStyle = INK2; c.setLineDash([.1 * k, 4 * k]); c.lineCap = 'round'; c.lineWidth = 2.2 * k; c.stroke(PARK); }
  if (OPT.border) { c.strokeStyle = INK; c.lineWidth = 1.3 * k; c.lineCap = 'butt'; c.setLineDash([7 * k, 4 * k]); c.stroke(BORDER); }
  c.setLineDash([]);
  c.setTransform(1, 0, 0, 1, 0, 0);
}

// ---------------------------------------------------------------- scala grafica
const NICE = [100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000];
function scaleInfo(view) {
  const lat = unproject(view.cx, view.cy)[1];
  const mPerPx = Math.cos(lat * D2R) / view.s;
  const m = NICE.filter(n => n / mPerPx <= 130).pop() || NICE[0];
  return { m, w: m / mPerPx, txt: m >= 1000 ? (m / 1000) + ' km' : m + ' m' };
}
function updateScale() { const sc = scaleInfo(V); $('#scaleTxt').textContent = sc.txt; $('#scaleBar').style.width = sc.w + 'px'; }

// ---------------------------------------------------------------- legenda
function legend() {
  const items = [K.BOSCO, K.PRATERIA, K.ARBUSTO, K.ROCCIA, K.ABITATO].map(k => ({ label: SYM[k].label + (SYM[k].note ? ' (' + SYM[k].note + ')' : ''), draw(c) {
    const s = SYM[k]; if (!s.mode) return; const p = new Path2D(), u = 11;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 4; i++) s.add(p, u / 2 + i * u, u / 2 + j * u, u, i, j);
    c.strokeStyle = c.fillStyle = INK; c.lineCap = 'round'; c.lineJoin = 'round';
    if (s.mode === 'fill') c.fill(p); else { c.lineWidth = s.lw(u); c.stroke(p); } } }));
  items.push({ label: 'Lago, alveo', draw(c) { c.strokeStyle = OPT.water ? WATER : INK; c.lineWidth = 1; c.beginPath(); c.ellipse(22, 11, 14, 6, 0, 0, Math.PI * 2); c.stroke(); } });
  items.push({ label: 'Fiume, torrente', draw(c) { c.strokeStyle = OPT.water ? WATER : INK; c.lineCap = 'round';
    c.lineWidth = 3.4; c.beginPath(); c.moveTo(4, 15); c.bezierCurveTo(14, 5, 26, 19, 40, 8); c.stroke();
    c.lineWidth = 1; c.beginPath(); c.moveTo(4, 5); c.bezierCurveTo(14, 11, 24, 2, 40, 4); c.stroke(); } });
  items.push({ label: 'Confine Veneto / Trentino', draw(c) { c.strokeStyle = INK; c.lineWidth = 1.3; c.setLineDash([7, 4]); c.beginPath(); c.moveTo(3, 11); c.lineTo(41, 11); c.stroke(); } });
  items.push({ label: 'Parco della Lessinia', draw(c) { c.strokeStyle = INK2; c.lineWidth = 2.2; c.lineCap = 'round'; c.setLineDash([.1, 4]); c.beginPath(); c.moveTo(4, 11); c.lineTo(41, 11); c.stroke(); } });
  const ul = $('#leg'); ul.innerHTML = '';
  for (const it of items) {
    const li = document.createElement('li'), c = document.createElement('canvas'), d = window.devicePixelRatio || 1;
    c.width = 44 * d; c.height = 22 * d; const x = c.getContext('2d'); x.scale(d, d); it.draw(x);
    const sp = document.createElement('span'); sp.textContent = it.label; li.append(c, sp); ul.append(li);
  }
}

// ---------------------------------------------------------------- interazione
function zoomAt(mx, my, f) {
  const wx = (mx - W / 2) / V.s + V.cx, wy = (my - H / 2) / V.s + V.cy;
  V.s *= f; limit();
  V.cx = wx - (mx - W / 2) / V.s; V.cy = wy - (my - H / 2) / V.s; limit(); draw();
}
cv.addEventListener('wheel', e => { e.preventDefault(); const r = cv.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.deltaMode ? .05 : .0018))); }, { passive: false });
cv.addEventListener('dblclick', e => { const r = cv.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, e.shiftKey ? .5 : 2); });
const PTR = new Map(); let pinch = null;
cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); PTR.set(e.pointerId, [e.clientX, e.clientY]); cv.classList.add('drag'); pinch = null; });
cv.addEventListener('pointermove', e => {
  const r = cv.getBoundingClientRect();
  if (!PTR.has(e.pointerId)) { readout(e.clientX - r.left, e.clientY - r.top); return; }
  const prev = PTR.get(e.pointerId); PTR.set(e.pointerId, [e.clientX, e.clientY]);
  if (PTR.size === 1) { V.cx -= (e.clientX - prev[0]) / V.s; V.cy -= (e.clientY - prev[1]) / V.s; limit(); draw(); return; }
  const [a, b] = [...PTR.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
  if (pinch) zoomAt((a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top, d / pinch);
  pinch = d;
});
const up = e => { PTR.delete(e.pointerId); pinch = null; if (!PTR.size) cv.classList.remove('drag'); };
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
cv.addEventListener('pointerleave', () => { if (!PTR.size) $('#readout').textContent = '—'; });

function readout(mx, my) {
  const wx = (mx - W / 2) / V.s + V.cx, wy = (my - H / 2) / V.s + V.cy;
  const [lon, lat] = unproject(wx, wy), G = VIEWGRID, i = Math.floor(wx / G.cm), j = Math.floor(wy / G.cm);
  const k = (i >= 0 && j >= 0 && i < G.nx && j < G.ny) ? G.cls[j * G.nx + i] : null;
  $('#readout').textContent = `${lat.toFixed(4)} N  ${lon.toFixed(4)} E` + (k == null ? '' : ` · ${NOMI[k]}`);
}

$('#zIn').onclick = () => zoomAt(W / 2, H / 2, 1.6);
$('#zOut').onclick = () => zoomAt(W / 2, H / 2, 1 / 1.6);
$('#btnHome').onclick = () => bboxFit(CAT.vista_iniziale);
$('#btnAll').onclick = () => bboxFit(EXT);
$('#btnPng').onclick = exportPng;

// ---------------------------------------------------------------- parametri
const cellOut = $('#cellOut'), fmtCell = () => cellOut.textContent = PARAMS.cellM + ' m';
fmtCell();
let rebuild = 0;
$('#cell').addEventListener('input', e => {
  PARAMS.cellM = +e.target.value; fmtCell();
  cancelAnimationFrame(rebuild);
  rebuild = requestAnimationFrame(() => { GRID = buildGrid(PARAMS.cellM); VIEWGRID = transform(GRID, PARAMS); draw(); });
});
for (const [id, key] of [['optWater', 'water'], ['optMinor', 'minor'], ['optBorder', 'border'], ['optPark', 'park']]) {
  const el = $('#' + id); el.checked = OPT[key];
  el.addEventListener('change', () => { OPT[key] = el.checked; if (key === 'water') legend(); draw(); });
}

// ---------------------------------------------------------------- esporta PNG (tavola + titolo, nord, scala)
function exportPng() {
  render(ctx, VIEWGRID, V);
  const o = document.createElement('canvas'); o.width = cv.width; o.height = cv.height;
  const x = o.getContext('2d'); x.drawImage(cv, 0, 0); x.scale(DPR, DPR);
  const sc = scaleInfo(V);
  x.fillStyle = 'rgba(251,251,248,.92)'; x.fillRect(12, H - 58, Math.max(sc.w, 150) + 20, 46);
  x.fillStyle = INK; x.font = '600 12px Archivo, sans-serif'; x.fillText('Lessinia a matrice', 22, H - 40);
  x.font = '500 10px "IBM Plex Mono", monospace'; x.fillText(sc.txt, 22, H - 26);
  x.strokeStyle = INK; x.lineWidth = 1; x.beginPath(); x.moveTo(22.5, H - 22); x.lineTo(22.5, H - 17.5); x.lineTo(22.5 + sc.w, H - 17.5); x.lineTo(22.5 + sc.w, H - 22); x.stroke();
  x.beginPath(); x.moveTo(30, 16); x.lineTo(36, 36); x.lineTo(30, 31); x.lineTo(24, 36); x.closePath(); x.fill();
  x.font = '600 10px "IBM Plex Mono", monospace'; x.textAlign = 'center'; x.fillText('N', 30, 48);
  x.textAlign = 'right'; x.font = '400 9px "IBM Plex Mono", monospace'; x.fillStyle = INK2;
  x.fillText('© OpenStreetMap contributors (ODbL) · Confini © ISTAT 2026 · Aree protette © EEA 2024', W - 12, H - 10);
  o.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'lessinia-matrice.png'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); });
}

// ---------------------------------------------------------------- avvio
resize(); legend(); bboxFit(CAT.vista_iniziale);
new ResizeObserver(() => { resize(); limit(); draw(); }).observe(cv);
$('#loading').hidden = true;
})().catch(err => {
  const el = document.getElementById('loading');
  if (el) el.textContent = 'Errore nel caricamento: ' + err.message;
  console.error(err);
});
