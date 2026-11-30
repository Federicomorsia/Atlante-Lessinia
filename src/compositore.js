/* Atlante della Lessinia — Compositore.
   Ogni livello del catalogo (data/catalogo.json) diventa uno o più "elementi" (uno per categoria dove il livello ne ha),
   ciascuno con la sua resa. Il foglio è disegnato su Canvas 2D in Web Mercator, come l'atlante; superfici e lunghezze
   sono calcolate correggendo la scala di Mercatore con la latitudine (cos φ), sull'area inquadrata.
   Sequenza: loadItem → render(ctx) → stats() → exportPng / exportTxt. */
(async function () {
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const getJSON = u => fetch(u).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); });
const nf = (v, d = 1) => Number(v).toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d });
const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => el.hidden = true, 3200); }

const [CAT, FONTI, DEM, ORTO] = await Promise.all(['data/catalogo.json', 'data/fonti.json', 'data/dem_meta.json', 'data/ortofoto_meta.json'].map(getJSON));
const LYR = Object.fromEntries(CAT.livelli.map(l => [l.id, l]));
const FON = Object.fromEntries(FONTI.map(f => [f.id, f]));
const GRP = Object.fromEntries([...CAT.gruppi, { id: 'L', titolo: 'Luoghi del progetto' }].map(g => [g.id, g]));

// ---------------------------------------------------------------- projection (Web Mercator, local metres, y down)
const R = 6378137, D2R = Math.PI / 180, EXT = CAT.estensione;
const mercY = lat => R * Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2));
const X0 = R * EXT[0] * D2R, Y0 = mercY(EXT[3]);
const toL = (lon, lat) => [R * lon * D2R - X0, Y0 - mercY(lat)];
const latOf = y => (2 * Math.atan(Math.exp((Y0 - y) / R)) - Math.PI / 2) / D2R;
const lonOf = x => (x + X0) / R / D2R;
const cosAt = y => Math.cos(latOf(y) * D2R);           // Mercator scale correction at local y

// ---------------------------------------------------------------- data loading
const FILES = {};
function prep(fc) {
  return fc.features.filter(f => f.geometry).map(f => {
    const g = f.geometry, o = { p: f.properties || {} }; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const conv = r => r.map(c => { const q = toL(c[0], c[1]); if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; return q; });
    if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
      o.polys = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map(p => p.map(conv)); o.path = new Path2D();
      for (const p of o.polys) for (const r of p) { o.path.moveTo(r[0][0], r[0][1]); for (let i = 1; i < r.length; i++) o.path.lineTo(r[i][0], r[i][1]); o.path.closePath(); }
    } else if (g.type === 'LineString' || g.type === 'MultiLineString') {
      o.lines = (g.type === 'LineString' ? [g.coordinates] : g.coordinates).map(conv); o.path = new Path2D();
      for (const r of o.lines) { o.path.moveTo(r[0][0], r[0][1]); for (let i = 1; i < r.length; i++) o.path.lineTo(r[i][0], r[i][1]); }
    } else if (g.type === 'Point') { o.pt = conv([g.coordinates])[0]; }
    o.b = [x0, y0, x1, y1]; return o;
  });
}
const file = u => FILES[u] || (FILES[u] = getJSON(u).then(prep).catch(e => { delete FILES[u]; throw e; }));   // a failed load is retried next time
const IMGS = {};
const image = u => IMGS[u] || (IMGS[u] = new Promise((ok, ko) => { const im = new Image(); im.onload = () => ok(im); im.onerror = ko; im.src = u; }));
// high-resolution orthophoto: square Web Mercator tiles requested from a WMS (Regione del Veneto, AGEA 2024, ~20 cm), drawn over the local 10 m image.
// The zoom level follows the pixels per metre of the sheet, so preview and export ask only for the detail they show.
const WORLD = 2 * Math.PI * R, TPX = 1024, TILES = {};
let tileWake = 0, tileFail = 0, tileWarned = false;
function wmsTile(w, z, tx, ty) {
  const key = `${w.layer}/${z}/${tx}/${ty}`; if (TILES[key]) return TILES[key];
  const sz = WORLD / 2 ** z, x0 = -WORLD / 2 + tx * sz, y1 = WORLD / 2 - ty * sz;
  const url = `${w.url}?service=WMS&version=1.3.0&request=GetMap&layers=${encodeURIComponent(w.layer)}&styles=&crs=EPSG:3857&bbox=${x0},${y1 - sz},${x0 + sz},${y1}&width=${TPX}&height=${TPX}&format=image/vnd.jpeg-png&transparent=true`;
  const t = { img: null, done: false };
  t.p = new Promise(ok => { const im = new Image(); im.crossOrigin = 'anonymous'; im.decoding = 'async';
    im.onload = () => { t.img = im; t.done = true; tileFail = 0; ok(t); };
    im.onerror = () => { t.done = true; delete TILES[key]; if (++tileFail >= 4 && !tileWarned) { tileWarned = true; toast('Ortofoto 2024 non raggiungibile: uso l\'ortofoto 2015 a 10 m'); } ok(t); };
    im.src = url; });
  return TILES[key] = t;
}
// tiles of zoom z over the local rectangle r = [x0, y0, x1, y1] (y down)
function tileRange(z, r) {
  const sz = WORLD / 2 ** z, gx = x => Math.floor((x + X0 + WORLD / 2) / sz), gy = y => Math.floor((WORLD / 2 - (Y0 - y)) / sz);
  return { sz, tx0: gx(r[0]), tx1: gx(r[2] - 1e-6), ty0: gy(r[1]), ty1: gy(r[3] - 1e-6) };
}
const tileLocal = (z, tx, ty) => { const sz = WORLD / 2 ** z; return [-WORLD / 2 + tx * sz - X0, Y0 - (WORLD / 2 - ty * sz)]; };
async function drawWms(w, ctx2, rect, k, P, clip, wait) {
  const r = [Math.max(rect[0], clip[0]), Math.max(rect[1], clip[1]), Math.min(rect[2], clip[2]), Math.min(rect[3], clip[3])];
  if (r[0] >= r[2] || r[1] >= r[3] || tileWarned) return;
  const z = Math.max(6, Math.min(w.zmax || 17, Math.ceil(Math.log2(WORLD * k / TPX))));
  const T = tileRange(z, r), n = (T.tx1 - T.tx0 + 1) * (T.ty1 - T.ty0 + 1);
  if (n > 300) return;
  // the service fills the area outside Veneto with opaque black: draw only inside the clip polygon
  ctx2.save();
  if (w.clip) { const cp = new Path2D(); for (const f of (await file(w.clip.file)).filter(f => f.p.nome === w.clip.nome)) cp.addPath(f.path); ctx2.setTransform(k, 0, 0, k, -rect[0] * k, -rect[1] * k); ctx2.clip(cp, 'evenodd'); ctx2.setTransform(1, 0, 0, 1, 0, 0); }
  const put = (zz, tx, ty, im) => { const [x, y] = tileLocal(zz, tx, ty), [px, py] = P(x, y), s = WORLD / 2 ** zz * k; ctx2.drawImage(im, px, py, s, s); };
  if (!wait) for (let zz = Math.max(6, z - 4); zz < z; zz++) {        // coarser tiles already in memory, while the right ones arrive
    const U = tileRange(zz, r);
    for (let tx = U.tx0; tx <= U.tx1; tx++) for (let ty = U.ty0; ty <= U.ty1; ty++) { const t = TILES[`${w.layer}/${zz}/${tx}/${ty}`]; if (t?.img) put(zz, tx, ty, t.img); }
  }
  const want = [];
  for (let tx = T.tx0; tx <= T.tx1; tx++) for (let ty = T.ty0; ty <= T.ty1; ty++) want.push([tx, ty, wmsTile(w, z, tx, ty)]);
  if (wait) await Promise.all(want.map(x => x[2].p));
  for (const [tx, ty, t] of want) {
    if (t.img) put(z, tx, ty, t.img);
    else if (!t.done) t.p.then(() => { clearTimeout(tileWake); tileWake = setTimeout(schedule, 150); });
  }
  ctx2.restore();
}
// comuni joined with wolf packs (2022) and predations per comune (2022), as in the atlas
let COMUNI = null;
async function comuni() {
  if (COMUNI) return COMUNI;
  const [cf, br, ag] = await Promise.all([file('data/confini_comuni.geojson'), getJSON('data/tema_lupo_branchi_comuni_2022.json'), getJSON('data/tema_predazioni_aggregate.json')]);
  for (const f of cf) {
    f.p.n_branchi = br.branchi.filter(b => b.comuni.some(c => norm(c) === norm(f.p.comune))).length;
    const pr = ag.righe.find(r => r.istat && r.istat === f.p.istat && r.periodo === '2022'); f.p.pred_2022 = pr ? pr.eventi : null;
  }
  return COMUNI = cf;
}

// ---------------------------------------------------------------- items: every mappable catalog layer, split by category
const VOCI = LYR.vasa_attuale.legenda.voci;
const EVC = { osservazione: ['Osservazioni', '#54479A', 'rombo'], riproduzione: ['Riproduzione', '#7A6CC0', 'anello'], mortalita: ['Mortalità', '#1D2226', 'croce'],
  predazione: ['Predazioni', '#B4432C', 'cerchio'], interazione: ['Interazioni', '#C0661B', 'triangolo'], prevenzione: ['Prevenzione', '#2C7A57', 'quadrato vuoto'], decisione: ['Decisioni istituzionali', '#264A6B', 'quadrato'] };
const AMBC = { osservazione: '#54479A', rappresentanza: '#2F7F86', mediazione: '#C0661B', negoziazione: '#8A3B6E' };
const poly = (color, o = {}) => Object.assign({ mode: 'pieno', color, alpha: 1, blend: 'normal', stroke: false, sc: '#1D2226', sw: .1, dash: false, src: 'orto' }, o);
const line = (color, w, o = {}) => Object.assign({ color, w, dash: 'continuo', alpha: 1, blend: 'normal', halo: false }, o);
const point = (color, size, shape = 'cerchio', o = {}) => Object.assign({ color, size, shape, alpha: 1, label: false }, o);
const has = (k, v) => f => f.p[k] === v;
const D = [];   // {layer, key, t, geom, src: async()=>features, filter, st, ...}
const add = (layer, key, t, geom, src, filter, st, extra = {}) => D.push(Object.assign({ id: layer + ':' + key, layer, key, t, geom, src, filter, st }, extra));
const F = u => () => file(u);
add('rilievo', 'x', 'Rilievo (ombreggiatura)', 'raster', null, null, { alpha: 1, gray: false, blend: 'normal' }, { img: 'data/dem_hillshade_3857.jpg', bounds: DEM.bounds_lonlat });
add('ortofoto', 'x', LYR.ortofoto.wms ? 'Ortofoto 2024 · Trentino 2015' : 'Ortofoto 2015', 'raster', null, null, { alpha: 1, gray: false, blend: 'normal' }, { img: LYR.ortofoto.file, bounds: ORTO.bounds_lonlat, wms: LYR.ortofoto.wms });
add('curve', 'n', 'Curve di livello · 50 m', 'line', F('data/dem_curve_livello_50m.geojson'), f => !f.p.direttrice, line('#A8957C', .12));
add('curve', 'd', 'Curve direttrici · 250 m', 'line', F('data/dem_curve_livello_50m.geojson'), f => !!f.p.direttrice, line('#A8957C', .25));
add('boschi', 'x', 'Boschi', 'poly', F('data/osm_boschi.geojson'), null, poly('#B9CDAE', { alpha: .7 }));
for (const [c, col] of [['prateria / prato-pascolo', '#EEE7C8'], ['arbusteto / brughiera', '#DDE2C6'], ['roccia / ghiaione', '#E3E1DC'], ['abitato', '#E2DEDA'], ['cava', '#D8D2CB']])
  add('aperto', c, c[0].toUpperCase() + c.slice(1), 'poly', F('data/osm_copertura_aperta.geojson'), has('classe', c), poly(col, { alpha: .8 }));
// corsi d'acqua: ogni tratto ha una larghezza stimata w (metri) che cresce verso valle; dove OSM disegna l'alveo come area
// il tratto è marcato alveo e la forma la dà l'area «Alvei di fiumi e torrenti»
const ALVEO = new Set(['river', 'stream', 'canal']);
add('idro', 'p', 'Corsi d\'acqua', 'line', F('data/osm_idrografia_linee.geojson'), f => f.p.intermittente !== 'yes' && !f.p.alveo, line('#5C8DAF', .25, { real: true }));
add('idro', 'i', 'Corsi d\'acqua intermittenti', 'line', F('data/osm_idrografia_linee.geojson'), f => f.p.intermittente === 'yes' && !f.p.alveo, line('#5C8DAF', .22, { dash: 'tratteggio', real: true }));
add('idro', 'a', 'Alvei di fiumi e torrenti (aree)', 'poly', F('data/osm_idrografia_aree.geojson'), f => ALVEO.has(f.p.tipo), poly('#9DBFD6', { stroke: true, sc: '#5C8DAF', sw: .08 }));
add('idro_aree', 'x', 'Specchi d\'acqua e pozze (OSM)', 'poly', F('data/osm_idrografia_aree.geojson'), f => !ALVEO.has(f.p.tipo), poly('#A9C7DC', { stroke: true, sc: '#5C8DAF', sw: .08 }));
add('sorgenti', 'x', 'Sorgenti', 'point', F('data/osm_sorgenti.geojson'), null, point('#5C8DAF', 1.1, 'anello'));
add('comuni', 'x', 'Confini comunali', 'line', F('data/confini_comuni.geojson'), null, line('#6E7479', .15, { dash: 'tratteggio' }), { outline: true });
add('province', 'x', 'Confini provinciali', 'line', F('data/confini_province.geojson'), null, line('#3B4045', .25, { dash: 'tratto-punto' }), { outline: true });
add('regioni', 'x', 'Confine Veneto / Trentino-Alto Adige', 'line', F('data/confine_veneto_trentino.geojson'), null, line('#1D2226', .5, { dash: 'tratto-punto', halo: true }));
add('parco', 'x', 'Parco Naturale Regionale della Lessinia', 'poly', F('data/aree_protette_natda.geojson'), has('codice_euap', 'EUAP0241'), poly('#2C7A57', { mode: 'contorno', stroke: true, sc: '#2C7A57', sw: .4 }));
add('riserve', 'x', 'Altre aree protette (riserve)', 'poly', F('data/aree_protette_natda.geojson'), f => f.p.codice_euap !== 'EUAP0241', poly('#5E8F74', { mode: 'contorno', stroke: true, sc: '#5E8F74', sw: .25, dash: true }));
add('n2000_zsc', 'x', 'Natura 2000 · SIC/ZSC', 'poly', F('data/natura2000.geojson'), f => ['B', 'C'].includes(f.p.SITETYPE), poly('#7A8F2E', { mode: 'tratteggio', stroke: true, sc: '#7A8F2E', sw: .15, alpha: .8 }));
add('n2000_zps', 'x', 'Natura 2000 · ZPS', 'poly', F('data/natura2000.geojson'), f => ['A', 'C'].includes(f.p.SITETYPE), poly('#9A7A2A', { mode: 'tratteggio', stroke: true, sc: '#9A7A2A', sw: .15, dash: true, alpha: .8 }));
add('malghe', 'e', 'Malghe · edificio', 'point', F('data/osm_malghe.geojson'), has('tipo_oggetto', 'edificio'), point('#1D2226', 1.1, 'quadrato', { labelKey: 'nome' }));
add('malghe', 't', 'Malghe · solo toponimo', 'point', F('data/osm_malghe.geojson'), f => f.p.tipo_oggetto !== 'edificio', point('#1D2226', 1.1, 'quadrato vuoto', { labelKey: 'nome' }));
add('vasa_perimetro', 'x', 'Perimetro degli Alti Pascoli', 'poly', F(LYR.vasa_perimetro.file), null, poly('#7E8A2E', { mode: 'contorno', stroke: true, sc: '#7E8A2E', sw: .5 }));
for (const [id, per] of [['vasa_attuale', 'attuale'], ['vasa_1954', '1954']])
  VOCI.forEach(([c, col], i) => add(id, String(i + 1), `${i + 1} · ${c}`, 'poly', F(LYR[id].file), has('categoria', c), poly(col, { alpha: .85 }), { area: true, per }));
add('rv_boschi_1954', 'x', 'Boschi al 1954 · Regione Veneto', 'poly', F(LYR.rv_boschi_1954.file), null, poly('#6B4A2B', { mode: 'tratteggio', stroke: true, sc: '#6B4A2B', sw: .12, dash: true, alpha: .8 }), { area: true });
add('vasa_pozze', 'x', 'Pozze d\'alpeggio · attuale', 'point', F(LYR.vasa_pozze.file), null, point('#2F6FA0', .9));
add('vasa_pozze_1954', 'x', 'Pozze d\'alpeggio · 1954', 'point', F(LYR.vasa_pozze_1954.file), null, point('#7A5A2E', .9));
[[1, '#E4E0F0'], [2, '#C7BFE2'], [3, '#A397CF']].forEach(([n, c]) => add('lupo_branchi', String(n), `Comuni con ${n} ${n === 1 ? 'branco' : 'branchi'} (2022)`, 'poly', comuni, f => f.p.n_branchi === n, poly(c, { alpha: .8 }), { anno: 2022 }));
add('fototrappole', 'x', 'Fototrappole del lupo', 'point', F(LYR.fototrappole.file), null, point('#166D78', 1.6, 'anello', { labelKey: 'nome' }), { anni: f => f.p.anni });
add('conflitti', 'x', 'Eventi di predazione per malga', 'point', F('data/tema_conflitti_malghe.geojson'), null, point('#B4432C', 1, 'cerchio', { alpha: .5, prop: true, labelKey: '_n' }), { anni: f => Object.keys(f.p.serie).filter(y => f.p.serie[y] > 0).map(Number) });
[[17, '#F2D9CF'], [28, '#E3A994'], [53, '#C9644A']].forEach(([n, c]) => add('pred_comuni', String(n), `Comune con ${n} predazioni (2022)`, 'poly', comuni, f => f.p.pred_2022 === n, poly(c, { alpha: .8 }), { anno: 2022 }));
add('strade', 'm', 'Strade principali', 'line', F('data/osm_viabilita.geojson'), f => ['motorway', 'trunk', 'primary', 'secondary'].includes(f.p.tipo), line('#8C7F73', .5));
add('strade', 'l', 'Strade locali', 'line', F('data/osm_viabilita.geojson'), f => ['tertiary', 'unclassified', 'road', 'busway'].includes(f.p.tipo), line('#9A938C', .22));
add('strade', 'u', 'Strade dei paesi', 'line', F('data/osm_viabilita.geojson'), f => ['residential', 'living_street', 'pedestrian'].includes(f.p.tipo), line('#A8A29C', .16));
add('strade', 's', 'Strade di servizio (accessi, cortili, parcheggi)', 'line', F('data/osm_viabilita.geojson'), has('tipo', 'service'), line('#B3ADA6', .1));
add('piste', 't', 'Piste e carrarecce', 'line', F('data/osm_piste_sentieri.geojson'), has('tipo', 'track'), line('#9A938C', .14, { dash: 'tratteggio' }));
add('piste', 'p', 'Sentieri e mulattiere', 'line', F('data/osm_piste_sentieri.geojson'), f => ['path', 'bridleway', 'via_ferrata'].includes(f.p.tipo), line('#9A938C', .1, { dash: 'punti' }));
add('piste', 'f', 'Marciapiedi, scale e ciclabili', 'line', F('data/osm_piste_sentieri.geojson'), f => ['footway', 'steps', 'cycleway'].includes(f.p.tipo), line('#B3ADA6', .08, { dash: 'punti' }));
add('sentieri', '250', 'CAI 250 · Dorsale Alta della Lessinia', 'line', F('data/osm_sentieri.geojson'), has('ref', '250'), line('#C23B22', .45, { dash: 'tratteggio', halo: true }));
add('sentieri', 'a', 'Altri itinerari segnati', 'line', F('data/osm_sentieri.geojson'), f => f.p.ref !== '250', line('#B0603F', .2, { dash: 'tratteggio' }));
add('toponimi', 'c', 'Centri abitati', 'point', F('data/osm_toponimi_punti.geojson'), f => ['town', 'village'].includes(f.p.place) && f.p.name, point('#1D2226', .6, 'nessuno', { label: true, labelKey: 'name' }));
add('toponimi', 'f', 'Frazioni', 'point', F('data/osm_toponimi_punti.geojson'), f => f.p.place === 'hamlet' && f.p.name, point('#4B5359', .5, 'cerchio', { labelKey: 'name' }));
add('toponimi', 'v', 'Vette', 'point', F('data/osm_toponimi_punti.geojson'), f => f.p.natural === 'peak' && f.p.name, point('#5A4E40', 1, 'triangolo', { labelKey: 'name' }));
add('toponimi', 's', 'Valichi', 'point', F('data/osm_toponimi_punti.geojson'), f => (f.p.natural === 'saddle' || f.p.mountain_pass === 'yes') && f.p.name, point('#5A4E40', 1, 'rombo vuoto', { labelKey: 'name' }));
add('luoghi', 'x', 'Luoghi di interesse A–H', 'point', F('data/tema_luoghi_interesse.geojson'), null, point('#1D2226', 2.6, 'lettera', { labelKey: 'nome' }));
for (const [c, [t, col, sh]] of Object.entries(EVC))
  add('ev_' + c, 'x', t, 'point', F('data/tema_eventi.geojson'), has('categoria', c), point(col, 1.5, sh), { anni: f => { const a = []; for (let y = f.p.anno; y <= f.p.anno_fine; y++) a.push(y); return a; } });
for (const [t, col] of Object.entries(AMBC))
  add('amb_' + t, 'x', 'Ambito · ' + t, 'poly', F('data/tema_ambiti_diplomatici.geojson'), has('tipo', t), poly(col, { mode: 'tratteggio', stroke: true, sc: col, sw: .2, dash: true, alpha: .8 }));
const ITEM = Object.fromEntries(D.map(d => [d.id, d]));
// every catalog layer that is not an alias must have at least one item
const missing = CAT.livelli.filter(l => l.tipo !== 'alias' && !D.some(d => d.layer === l.id)).map(l => l.id);
if (missing.length) console.warn('Livelli del catalogo senza elemento nel compositore:', missing);

// ---------------------------------------------------------------- state
const KEY = 'atlante-lessinia-compositore-v1';
const ASPECTS = [['1.5', '3 : 2'], ['1.333', '4 : 3'], ['1', '1 : 1'], ['0.8', '4 : 5'], ['0.667', '2 : 3'], ['1.414', 'A orizzontale'], ['0.707', 'A verticale'], ['1.778', '16 : 9']];
const clone = o => JSON.parse(JSON.stringify(o));
const defaults = () => Object.fromEntries(D.map(d => [d.id, Object.assign({ on: false }, clone(d.st))]));
const BASE = { view: null, aspect: 1.5, wmm: 180, dpi: 300, paper: '#FBFBF8', transparent: false,
  areaLabels: 'off', areaMin: 5, unit: 'auto', areaSize: 1.6, box: false, corner: 'bl', boxSize: 2.1, scale: false, north: false, yr: [2012, 2026] };
// a stored state (page or saved view) over the current catalogue: unknown items are dropped, new ones get their defaults
function hydrate(s) { const items = defaults(); for (const k in items) if (s?.items?.[k]) Object.assign(items[k], s.items[k]); return Object.assign(clone(BASE), clone(s || {}), { items }); }
let S = hydrate(null);
try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s && s.items) S = hydrate(s); } catch (e) {}
const hist = [];
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };
function set(fn, rebuild = false) { hist.push(JSON.stringify(S)); if (hist.length > 80) hist.shift(); fn(); save(); schedule(); if (rebuild) buildUI(); }
let liveT = 0; const live = fn => v => { if (!liveT) { hist.push(JSON.stringify(S)); } clearTimeout(liveT); liveT = setTimeout(() => liveT = 0, 500); fn(v); save(); schedule(); };

function fitBounds(b) {        // b = [w, s, e, n] lon/lat
  const a = toL(b[0], b[3]), c = toL(b[2], b[1]), bw = c[0] - a[0], bh = c[1] - a[1];
  const w = Math.max(bw, bh * S.aspect) * 1.04;
  S.view = { cx: (a[0] + c[0]) / 2, cy: (a[1] + c[1]) / 2, w };
}
const FRAMES = { ap: ['Alti Pascoli', null], al: ['Alta Lessinia', CAT.vista_iniziale], all: ['Estensione', CAT.estensione], parco: ['Parco', null] };

// presets: which items are on and how they look; the frame is left alone
const on = (ids, st = {}) => ids.forEach(id => { S.items[id].on = true; Object.assign(S.items[id], st); });
const vasaIds = (layer) => VOCI.map((_, i) => `${layer}:${i + 1}`);
const PRESETS = {
  atlante: ['Come l\'atlante', 'livelli e colori della pagina generale', () => { for (const l of CAT.livelli) if (l.visibile) D.filter(d => d.layer === l.id).forEach(d => S.items[d.id].on = true); }],
  vasa: ['Uso del suolo VASA', '12 categorie, perimetro, pozze', () => { on(vasaIds('vasa_attuale')); on(['vasa_perimetro:x', 'vasa_pozze:x', 'curve:d']); }],
  macchie: ['Foto e macchie', 'ortofoto, boschi rossi in moltiplica', () => { on(['ortofoto:x', 'vasa_perimetro:x']); on(['vasa_attuale:2'], { color: '#E3231B', alpha: .85, blend: 'multiply' }); on(['vasa_attuale:3', 'vasa_attuale:4'], { color: '#E8C96A', alpha: .8, blend: 'multiply' }); on(['vasa_pozze:x'], { color: '#2F56C6', size: 1.2 }); }],
  campitura: ['Campitura', 'bosco rosso, pascolo giallo, acqua blu', () => { const r = '#E3231B', y = '#D4C25B'; on(['vasa_attuale:2', 'vasa_attuale:6', 'vasa_attuale:7', 'vasa_attuale:12'], { color: r }); on(['vasa_attuale:1', 'vasa_attuale:5', 'vasa_attuale:9', 'vasa_attuale:10'], { color: y }); on(['vasa_attuale:3', 'vasa_attuale:4'], { color: '#EFE3C4' }); on(['vasa_pozze:x', 'vasa_attuale:11'], { color: '#2F56C6' }); S.paper = y; }],
  linee: ['Solo linee', 'rilievo, acque, strade, confini', () => { on(['curve:n', 'curve:d', 'idro:p', 'idro:i', 'idro:a', 'strade:m', 'strade:l', 'piste:t', 'sentieri:250', 'sentieri:a', 'comuni:x', 'regioni:x', 'vasa_perimetro:x']); }],
  lupo: ['Lupo e alpeggi', 'eventi, predazioni, fototrappole su foto', () => { on(['ortofoto:x'], { gray: true, alpha: .55 }); on(['malghe:e', 'conflitti:x', 'fototrappole:x', 'regioni:x', 'parco:x', 'vasa_perimetro:x', ...Object.keys(EVC).map(c => `ev_${c}:x`)]); }]
};
function applyPreset(k) { set(() => { S.items = defaults(); S.paper = '#FBFBF8'; PRESETS[k][2](); }, true); toast('Partenza: ' + PRESETS[k][0]); }

// hand-off from the atlas: #b=w,s,e,n&l=id,id&y=a,b
const H = new URLSearchParams(location.hash.slice(1));
if (H.get('l')) { S.items = defaults(); for (const id of H.get('l').split(',')) D.filter(d => d.layer === id).forEach(d => S.items[d.id].on = true); }
if (H.get('y')) { const [a, b] = H.get('y').split(',').map(Number); if (a && b) S.yr = [a, b]; }
if (H.get('b')) { const b = H.get('b').split(',').map(Number); if (b.length === 4 && b.every(isFinite)) fitBounds(b); }
if (H.toString()) { history.replaceState(null, '', location.pathname); save(); }
if (!S.view) fitBounds(CAT.vista_iniziale);
if (!Object.values(S.items).some(i => i.on)) PRESETS.vasa[2]();

// ---------------------------------------------------------------- geometry helpers (local metres)
function clipRing(r, [x0, y0, x1, y1]) {   // Sutherland–Hodgman against an axis-aligned rectangle
  let out = r;
  const edges = [[p => p[0] >= x0, (a, b) => [x0, a[1] + (b[1] - a[1]) * (x0 - a[0]) / (b[0] - a[0])]], [p => p[0] <= x1, (a, b) => [x1, a[1] + (b[1] - a[1]) * (x1 - a[0]) / (b[0] - a[0])]],
    [p => p[1] >= y0, (a, b) => [a[0] + (b[0] - a[0]) * (y0 - a[1]) / (b[1] - a[1]), y0]], [p => p[1] <= y1, (a, b) => [a[0] + (b[0] - a[0]) * (y1 - a[1]) / (b[1] - a[1]), y1]]];
  for (const [inside, cut] of edges) {
    const inp = out; out = []; if (!inp.length) break;
    for (let i = 0; i < inp.length; i++) { const cur = inp[i], prev = inp[(i + inp.length - 1) % inp.length];
      if (inside(cur)) { if (!inside(prev)) out.push(cut(prev, cur)); out.push(cur); } else if (inside(prev)) out.push(cut(prev, cur)); }
  }
  return out;
}
function ringArea(r) { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return Math.abs(a / 2); }
function polyAreaTrue(f, rect) {   // m², corrected for Mercator scale at the feature's latitude
  let a = 0; for (const p of f.polys) { let pa = 0; p.forEach((r, i) => { const c = rect ? clipRing(r, rect) : r; const ar = c.length > 2 ? ringArea(c) : 0; pa += i === 0 ? ar : -ar; }); a += Math.max(0, pa); }
  const k = cosAt((f.b[1] + f.b[3]) / 2); return a * k * k;
}
function segLen(a, b, [x0, y0, x1, y1]) {   // Liang–Barsky, true metres
  let t0 = 0, t1 = 1; const dx = b[0] - a[0], dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - x0], [dx, x1 - a[0]], [-dy, a[1] - y0], [dy, y1 - a[1]]]) {
    if (p === 0) { if (q < 0) return 0; } else { const r = q / p; if (p < 0) { if (r > t1) return 0; if (r > t0) t0 = r; } else { if (r < t0) return 0; if (r < t1) t1 = r; } }
  }
  return Math.hypot(dx, dy) * (t1 - t0) * cosAt((a[1] + b[1]) / 2);
}
function inPoly(f, x, y) { let n = 0; for (const p of f.polys) for (const r of p) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) n++; } return n % 2 === 1; }
function labelPt(f, rect) {
  const b = [Math.max(f.b[0], rect[0]), Math.max(f.b[1], rect[1]), Math.min(f.b[2], rect[2]), Math.min(f.b[3], rect[3])]; if (b[0] >= b[2] || b[1] >= b[3]) return null;
  const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2; if (inPoly(f, cx, cy)) return [cx, cy];
  let best = null, bd = Infinity; for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) { const x = b[0] + (b[2] - b[0]) * i / 12, y = b[1] + (b[3] - b[1]) * j / 12; if (!inPoly(f, x, y)) continue; const d = (x - cx) ** 2 + (y - cy) ** 2; if (d < bd) { bd = d; best = [x, y]; } }
  return best;
}
const yearsOk = (d, f) => { if (d.anno) return d.anno >= S.yr[0] && d.anno <= S.yr[1]; if (d.anni) return d.anni(f).some(y => y >= S.yr[0] && y <= S.yr[1]); return true; };
const LOADED = {};
async function feats(d) { if (!d.src) return []; if (!LOADED[d.id]) LOADED[d.id] = d.src().then(all => all.filter(f => !d.filter || d.filter(f))).catch(e => { delete LOADED[d.id]; throw e; }); return LOADED[d.id]; }
const visibleItems = () => D.filter(d => S.items[d.id].on);
const fmtArea = (m2, unit = S.unit) => { const ha = m2 / 1e4, u = unit === 'auto' ? (ha >= 1 ? 'ha' : 'm2') : unit; return u === 'ha' ? nf(ha, ha < 1 ? 3 : ha < 10 ? 2 : 1) + ' ha' : Math.round(m2).toLocaleString('it-IT') + ' m²'; };
const fmtLen = m => m >= 1000 ? nf(m / 1000, 2) + ' km' : Math.round(m) + ' m';

// ---------------------------------------------------------------- render
const BLEND = { normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten', color: 'color' };
const DASH = { continuo: [], tratteggio: [1.2, .7], punti: [.15, .55], 'tratto-punto': [1.4, .5, .25, .5] };
function frameDims() { const W = +S.wmm || 180, Hm = W / S.aspect; return { W, H: Hm }; }
function viewRect() { const { W, H } = frameDims(), h = S.view.w * H / W; return [S.view.cx - S.view.w / 2, S.view.cy - h / 2, S.view.cx + S.view.w / 2, S.view.cy + h / 2]; }
function pattern(ctx, kind, color, ppm, k, idx) {
  const sp = Math.max(3, Math.round(1.1 * ppm)), c = document.createElement('canvas'); c.width = c.height = sp; const x = c.getContext('2d');
  x.fillStyle = color; x.strokeStyle = color;
  if (kind === 'tratteggio') { x.lineWidth = Math.max(1, .18 * ppm); x.beginPath(); x.moveTo(0, sp); x.lineTo(sp, 0); x.moveTo(-sp, sp); x.lineTo(0, 0); x.moveTo(sp, 2 * sp); x.lineTo(2 * sp, sp); x.stroke(); }
  else { x.beginPath(); x.arc(sp / 2, sp / 2, Math.max(.6, .14 * ppm), 0, 7); x.fill(); }
  const p = ctx.createPattern(c, 'repeat'); p.setTransform(new DOMMatrix().scale(1 / k).rotate(idx % 2 ? 90 : 0)); return p;
}
async function render(ctx, Wpx, Hpx, ppm, opt = {}) {
  const rect = viewRect(), k = Wpx / (rect[2] - rect[0]);                 // px per local metre
  const M = [k, 0, 0, k, -rect[0] * k, -rect[1] * k];
  const P = (x, y) => [(x - rect[0]) * k, (y - rect[1]) * k];
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, Wpx, Hpx);
  if (!S.transparent) { ctx.fillStyle = S.paper; ctx.fillRect(0, 0, Wpx, Hpx); }
  const off = document.createElement('canvas'); off.width = Wpx; off.height = Hpx; const o = off.getContext('2d');
  const items = visibleItems(), texts = [];
  const compose = (st) => { ctx.save(); ctx.globalAlpha = +st.alpha; ctx.globalCompositeOperation = BLEND[st.blend] || 'source-over'; ctx.drawImage(off, 0, 0); ctx.restore(); o.setTransform(1, 0, 0, 1, 0, 0); o.clearRect(0, 0, Wpx, Hpx); };
  const drawRaster = async (d, st, ctx2) => {
    const im = await image(d.img); const a = toL(d.bounds[0], d.bounds[3]), b = toL(d.bounds[2], d.bounds[1]); const [x, y] = P(a[0], a[1]);
    ctx2.filter = st.gray ? 'grayscale(1)' : 'none'; ctx2.drawImage(im, x, y, (b[0] - a[0]) * k, (b[1] - a[1]) * k);
    if (d.wms) await drawWms(d.wms, ctx2, rect, k, P, [a[0], a[1], b[0], b[1]], !!opt.wait);
    ctx2.filter = 'none';
  };
  const inView = f => f.b[2] >= rect[0] && f.b[0] <= rect[2] && f.b[3] >= rect[1] && f.b[1] <= rect[3];
  // stages: rasters → polygon fills → polygon strokes and lines → points → text
  for (const stage of ['raster', 'fill', 'stroke', 'point']) {
    for (const d of items) {
      const st = S.items[d.id];
      if (stage === 'raster' && d.geom === 'raster') { await drawRaster(d, st, o); compose(st); continue; }
      if (d.geom === 'raster') continue;
      const fs = (await feats(d)).filter(f => inView(f) && yearsOk(d, f));
      if (stage === 'fill' && d.geom === 'poly' && st.mode !== 'contorno') {
        o.setTransform(...M);
        if (st.mode === 'foto') { o.fillStyle = '#000'; for (const f of fs) o.fill(f.path, 'evenodd'); o.setTransform(1, 0, 0, 1, 0, 0); o.globalCompositeOperation = 'source-in'; await drawRaster(ITEM[st.src === 'rilievo' ? 'rilievo:x' : 'ortofoto:x'], st, o); o.globalCompositeOperation = 'source-over'; }
        else { o.fillStyle = st.mode === 'pieno' ? st.color : pattern(o, st.mode, st.color, ppm, k, D.indexOf(d)); for (const f of fs) o.fill(f.path, 'evenodd'); }
        compose(st);
      }
      if (stage === 'stroke' && ((d.geom === 'poly' && st.stroke) || d.geom === 'line')) {
        o.setTransform(...M); o.lineJoin = 'round'; o.lineCap = 'round';
        const w = d.geom === 'line' ? +st.w : +st.sw, col = d.geom === 'line' ? st.color : st.sc;
        const dash = d.geom === 'line' ? (DASH[st.dash] || []) : (st.dash ? DASH.tratteggio : []);
        if (d.geom === 'line' && st.halo) { o.strokeStyle = S.transparent ? '#fff' : S.paper; o.lineWidth = (w * 2.6) * ppm / k; o.setLineDash([]); for (const f of fs) o.stroke(f.path); }
        o.strokeStyle = col; o.lineWidth = Math.max(w * ppm, .6) / k; o.setLineDash(dash.map(v => v * ppm / k));
        if (d.geom === 'line' && st.real) {
          // larghezza reale: la maggiore tra quella stimata del corso d'acqua (w metri, in scala) e lo spessore scelto, che vale per
          // un torrente di 4 m e cresce con w^0,65, così la gerarchia resta leggibile anche quando la larghezza vera è sotto il decimo di mm
          const byW = new Map(); for (const f of fs) { const v = +f.p.w || 4; byW.has(v) ? byW.get(v).push(f) : byW.set(v, [f]); }
          const kr = 1 / cosAt((rect[1] + rect[3]) / 2);           // metri reali → metri Mercator
          for (const [v, g] of [...byW].sort((a, b) => a[0] - b[0])) {
            const px = Math.max(w * ppm * (v / 4) ** .65, v * kr * k, .6);
            o.lineWidth = px / k; o.setLineDash(dash.map(u => u * Math.max(1, px / (w * ppm)) * ppm / k));
            for (const f of g) o.stroke(f.path);
          }
        } else for (const f of fs) o.stroke(f.path);
        o.setLineDash([]); compose(d.geom === 'line' ? st : { alpha: 1, blend: 'normal' });
      }
      if (stage === 'point' && d.geom === 'point') {
        o.setTransform(1, 0, 0, 1, 0, 0);
        for (const f of fs) {
          const [x, y] = P(f.pt[0], f.pt[1]); let r = st.size * ppm / 2;
          if (st.prop) { let n = 0; for (const [yy, v] of Object.entries(f.p.serie || {})) if (+yy >= S.yr[0] && +yy <= S.yr[1]) n += v; if (!n) continue; r = Math.sqrt(n) * st.size * ppm * .55; f.p._n = n; }
          shape(o, st.shape, x, y, r, st.color, f.p.lettera, ppm);
          if (st.label && st.labelKey !== undefined && f.p[st.labelKey || d.labelKey]) texts.push({ x: x + (st.shape === 'nessuno' ? 0 : r + .8 * ppm), y: y + .9 * ppm * (st.shape === 'nessuno' ? 1 : .35), t: String(f.p[st.labelKey]), size: st.shape === 'nessuno' ? 2.4 : 1.8, color: st.color, anchor: st.shape === 'nessuno' ? 'center' : 'left', w: st.shape === 'nessuno' ? 600 : 500 });
        }
        compose(st);
      }
    }
  }
  // area labels on tiles
  if (S.areaLabels !== 'off') {
    for (const d of items) {
      if (d.geom !== 'poly' || (S.areaLabels === 'vasa' && !d.area)) continue;
      for (const f of (await feats(d)).filter(f => inView(f) && yearsOk(d, f))) {
        const m2 = f.p.area_ha ? f.p.area_ha * 1e4 : polyAreaTrue(f); if (m2 / 1e4 < +S.areaMin) continue;
        const lp = labelPt(f, rect); if (!lp) continue; const [x, y] = P(lp[0], lp[1]);
        texts.push({ x, y: y + S.areaSize * ppm * .35, t: fmtArea(m2), size: +S.areaSize, color: '#1D2226', anchor: 'center', w: 500, halo: true });
      }
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (const t of texts) drawText(ctx, t, ppm);
  if (S.box) await drawBox(ctx, Wpx, Hpx, ppm, opt.stats || await stats());
  if (S.scale) drawScale(ctx, Wpx, Hpx, ppm, k, rect);
  if (S.north) drawNorth(ctx, Wpx, ppm);
}
function shape(o, s, x, y, r, col, letter, ppm) {
  o.fillStyle = col; o.strokeStyle = col; o.lineWidth = Math.max(1, .25 * ppm); o.beginPath();
  if (s === 'nessuno') return;
  if (s === 'cerchio') { o.arc(x, y, r, 0, 7); o.fill(); }
  else if (s === 'anello') { o.arc(x, y, r, 0, 7); o.fillStyle = '#fff'; o.fill(); o.stroke(); }
  else if (s === 'quadrato') o.fillRect(x - r, y - r, 2 * r, 2 * r);
  else if (s === 'quadrato vuoto') { o.fillStyle = '#fff'; o.fillRect(x - r, y - r, 2 * r, 2 * r); o.strokeRect(x - r, y - r, 2 * r, 2 * r); }
  else if (s === 'rombo' || s === 'rombo vuoto') { o.moveTo(x, y - r * 1.25); o.lineTo(x + r * 1.25, y); o.lineTo(x, y + r * 1.25); o.lineTo(x - r * 1.25, y); o.closePath(); if (s === 'rombo') o.fill(); else { o.fillStyle = '#fff'; o.fill(); o.stroke(); } }
  else if (s === 'triangolo') { o.moveTo(x, y - r * 1.2); o.lineTo(x + r * 1.1, y + r * .8); o.lineTo(x - r * 1.1, y + r * .8); o.closePath(); o.fill(); }
  else if (s === 'croce') { o.lineWidth = Math.max(1.2, r * .55); o.moveTo(x - r, y - r); o.lineTo(x + r, y + r); o.moveTo(x + r, y - r); o.lineTo(x - r, y + r); o.stroke(); }
  else if (s === 'lettera') { o.arc(x, y, r, 0, 7); o.fillStyle = '#fff'; o.fill(); o.stroke(); o.fillStyle = col; o.font = `600 ${r * 1.1}px Archivo, Arial, sans-serif`; o.textAlign = 'center'; o.textBaseline = 'middle'; o.fillText(letter || '', x, y + r * .05); o.textBaseline = 'alphabetic'; }
}
function drawText(ctx, t, ppm) {
  ctx.font = `${t.w || 500} ${t.size * ppm}px "Archivo Narrow", "Arial Narrow", Arial, sans-serif`;
  ctx.textAlign = t.anchor === 'center' ? 'center' : t.anchor === 'right' ? 'right' : 'left';
  if (t.halo !== false) { ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(255,255,255,.92)'; ctx.lineWidth = t.size * ppm * .32; ctx.strokeText(t.t, t.x, t.y); }
  ctx.fillStyle = t.color; ctx.fillText(t.t, t.x, t.y);
}
function swatchDraw(x, d, st, X, Y, s) {
  if (d.geom === 'poly') { if (st.mode === 'contorno') { x.strokeStyle = st.sc; x.lineWidth = Math.max(1, s * .12); x.strokeRect(X, Y, s * 1.3, s); } else { x.globalAlpha = +st.alpha; x.fillStyle = st.mode === 'foto' ? '#8A8F7C' : st.color; x.fillRect(X, Y, s * 1.3, s); x.globalAlpha = 1; if (st.stroke) { x.strokeStyle = st.sc; x.lineWidth = Math.max(1, s * .08); x.strokeRect(X, Y, s * 1.3, s); } } }
  else if (d.geom === 'line') { x.strokeStyle = st.color; x.lineWidth = Math.max(1, s * .16); x.beginPath(); x.moveTo(X, Y + s / 2); x.lineTo(X + s * 1.3, Y + s / 2); x.stroke(); }
  else if (d.geom === 'point') shape(x, st.shape === 'nessuno' ? 'cerchio' : st.shape, X + s * .65, Y + s / 2, s * .35, st.color, 'A', s * 2);
  else { x.fillStyle = '#9AA0A4'; x.fillRect(X, Y, s * 1.3, s); }
}
async function drawBox(ctx, Wpx, Hpx, ppm, ST) {
  // only surfaces: lengths and counts stay in the TXT; at most 14 rows, the largest first
  const all = ST.rows.filter(r => r.kind === 'poly' && r.m2 > 0).sort((a, b) => b.m2 - a.m2); if (!all.length) return;
  const rows = all.slice(0, all.length > 14 ? 13 : 14);
  if (all.length > rows.length) rows.push({ d: null, t: `altri ${all.length - rows.length} livelli nel file TXT`, val: '' });
  const fs = S.boxSize * ppm, lh = fs * 1.55, pad = fs * .9, sw = fs * 1.1;
  ctx.font = `500 ${fs}px "Archivo Narrow", Arial, sans-serif`;
  const nameW = Math.max(...rows.map(r => ctx.measureText(r.t).width)), valW = Math.max(...rows.map(r => ctx.measureText(r.val).width));
  const title = 'Nell\'inquadratura · ' + fmtArea(ST.frameM2, 'ha');
  ctx.font = `700 ${fs}px "Archivo Narrow", Arial, sans-serif`; const tw = ctx.measureText(title).width;
  const bw = Math.max(pad * 2 + sw * 1.3 + fs * .7 + nameW + fs * 1.4 + valW, pad * 2 + tw), bh = pad * 2 + lh * (rows.length + 1), mg = 3 * ppm;
  const bx = S.corner.endsWith('l') ? mg : Wpx - mg - bw, by = S.corner.startsWith('t') ? mg : Hpx - mg - bh;
  ctx.fillStyle = 'rgba(255,255,255,.93)'; ctx.fillRect(bx, by, bw, bh);
  let y = by + pad + fs; ctx.fillStyle = '#1D2226'; ctx.textAlign = 'left'; ctx.fillText(title, bx + pad, y);
  ctx.font = `500 ${fs}px "Archivo Narrow", Arial, sans-serif`;
  for (const r of rows) { y += lh; if (r.d) swatchDraw(ctx, r.d, S.items[r.d.id], bx + pad, y - fs * .85, sw); ctx.fillStyle = '#1D2226'; ctx.textAlign = 'left'; ctx.fillText(r.t, bx + pad + sw * 1.3 + fs * .7, y); ctx.textAlign = 'right'; ctx.fillText(r.val, bx + bw - pad, y); }
}
function drawScale(ctx, Wpx, Hpx, ppm, k, rect) {
  const mppx = 1 / k * cosAt((rect[1] + rect[3]) / 2), target = 25 * ppm * mppx;
  const nice = [50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000].reduce((a, b) => Math.abs(b - target) < Math.abs(a - target) ? b : a), len = nice / mppx;
  const x = Wpx - 6 * ppm - len, y = Hpx - 6 * ppm;
  ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(x - 2 * ppm, y - 5.5 * ppm, len + 4 * ppm, 7.5 * ppm);
  ctx.strokeStyle = '#1D2226'; ctx.lineWidth = .3 * ppm; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + len, y); ctx.moveTo(x, y - 1.2 * ppm); ctx.lineTo(x, y + .6 * ppm); ctx.moveTo(x + len, y - 1.2 * ppm); ctx.lineTo(x + len, y + .6 * ppm); ctx.stroke();
  ctx.fillStyle = '#1D2226'; ctx.font = `500 ${2 * ppm}px "IBM Plex Mono", monospace`; ctx.textAlign = 'center'; ctx.fillText(nice >= 1000 ? nice / 1000 + ' km' : nice + ' m', x + len / 2, y - 1.6 * ppm);
}
function drawNorth(ctx, Wpx, ppm) {
  const x = Wpx - 7 * ppm, y = 5 * ppm, s = 3 * ppm; ctx.fillStyle = '#1D2226'; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + s * .6, y + s * 2); ctx.lineTo(x, y + s * 1.5); ctx.lineTo(x - s * .6, y + s * 2); ctx.closePath(); ctx.fill();
  ctx.font = `600 ${2.2 * ppm}px Archivo, Arial`; ctx.textAlign = 'center'; ctx.fillText('N', x, y + s * 2 + 2.6 * ppm);
}

// ---------------------------------------------------------------- statistics of the framed view
async function stats() {
  const rect = viewRect(), rows = [];
  const frameM2 = (rect[2] - rect[0]) * (rect[3] - rect[1]) * cosAt((rect[1] + rect[3]) / 2) ** 2;
  for (const d of visibleItems()) {
    const r = { d, t: d.t, layer: d.layer, kind: d.geom, val: '', n: 0 };
    if (d.geom === 'raster') { r.val = ''; rows.push(r); continue; }
    const fs = (await feats(d)).filter(f => yearsOk(d, f) && f.b[2] >= rect[0] && f.b[0] <= rect[2] && f.b[3] >= rect[1] && f.b[1] <= rect[3]);
    if (d.geom === 'poly') { let m2 = 0, n = 0; for (const f of fs) { const a = polyAreaTrue(f, rect); if (a > 0) { m2 += a; n++; } } r.m2 = m2; r.n = n; r.pct = m2 / frameM2 * 100; r.val = fmtArea(m2); }
    else if (d.geom === 'line') { let m = 0, n = 0; for (const f of fs) { let fl = 0; for (const l of (f.lines || f.polys.flat())) for (let i = 1; i < l.length; i++) fl += segLen(l[i - 1], l[i], rect); if (fl > 0) { m += fl; n++; } } r.m = m; r.n = n; r.val = fmtLen(m); }
    else { const n = fs.filter(f => f.pt[0] >= rect[0] && f.pt[0] <= rect[2] && f.pt[1] >= rect[1] && f.pt[1] <= rect[3]).length; r.n = n; r.val = n + (n === 1 ? ' punto' : ' punti'); }
    rows.push(r);
  }
  return { rect, frameM2, rows };
}

// ---------------------------------------------------------------- preview
const cv = $('#sheet'), stage = $('#stage');
let raf = 0, busy = 0, lastStats = null;
function schedule() { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); }
async function draw() {
  const { W, H } = frameDims(), sw = stage.clientWidth - 48, sh = stage.clientHeight - 48;
  const scale = Math.min(sw / W, sh / H), dpr = Math.min(2, devicePixelRatio || 1);
  const cssW = Math.max(100, Math.floor(W * scale)), cssH = Math.max(80, Math.floor(H * scale));
  cv.style.width = cssW + 'px'; cv.style.height = cssH + 'px';
  const pw = Math.round(cssW * dpr), ph = Math.round(cssH * dpr); if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
  const id = ++busy; const t = setTimeout(() => { if (busy === id) $('#busy').hidden = false; }, 250);
  try {
    const buf = document.createElement('canvas'); buf.width = pw; buf.height = ph;
    await render(buf.getContext('2d'), pw, ph, pw / W);
    if (id !== busy) return;
    const c = cv.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, pw, ph);
    if (S.transparent) { for (let y = 0; y < ph; y += 16) for (let x = 0; x < pw; x += 16) { c.fillStyle = ((x + y) / 16) % 2 ? '#EDEEEA' : '#FFFFFF'; c.fillRect(x, y, 16, 16); } }
    c.drawImage(buf, 0, 0);
  } catch (e) { console.error(e); toast('Non riesco a disegnare un livello: ' + e.message); }
  finally { clearTimeout(t); if (id === busy) $('#busy').hidden = true; }
  const px = Math.round(W * S.dpi / 25.4), py = Math.round(H * S.dpi / 25.4), r = viewRect();
  $('#dims').textContent = `${Math.round(W)} × ${Math.round(H)} mm · ${px} × ${py} px a ${S.dpi} dpi · ${nf((r[2] - r[0]) * cosAt(S.view.cy) / 1000, 1)} × ${nf((r[3] - r[1]) * cosAt(S.view.cy) / 1000, 1)} km`;
  clearTimeout(draw.st); draw.st = setTimeout(updateStats, 350);
}
async function updateStats() { lastStats = await stats(); for (const r of lastStats.rows) { const el = document.getElementById('v-' + CSS.escape(r.d.id)); if (el) el.textContent = r.val; } }
new ResizeObserver(schedule).observe(stage);
// pan & zoom on the sheet
let drag = null;
cv.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, v: { ...S.view } }; cv.setPointerCapture(e.pointerId); cv.classList.add('drag'); hist.push(JSON.stringify(S)); });
cv.addEventListener('pointermove', e => { if (!drag) return; const k = S.view.w / cv.clientWidth; S.view.cx = drag.v.cx - (e.clientX - drag.x) * k; S.view.cy = drag.v.cy - (e.clientY - drag.y) * k; schedule(); });
cv.addEventListener('pointerup', () => { drag = null; cv.classList.remove('drag'); save(); });
cv.addEventListener('wheel', e => { e.preventDefault(); zoomAt(Math.exp(e.deltaY * .0015), e); }, { passive: false });
function zoomAt(f, e) {
  const r = cv.getBoundingClientRect(), k = S.view.w / r.width;
  const mx = e ? S.view.cx + (e.clientX - r.left - r.width / 2) * k : S.view.cx, my = e ? S.view.cy + (e.clientY - r.top - r.height / 2) * k : S.view.cy;
  const w = Math.min(Math.max(S.view.w * f, 800), 90000); const g = w / S.view.w;
  S.view = { cx: mx + (S.view.cx - mx) * g, cy: my + (S.view.cy - my) * g, w }; save(); schedule();
}

// ---------------------------------------------------------------- controls
function h(tag, attrs = {}, ...kids) { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (['checked', 'value', 'disabled'].includes(k)) e[k] = v; else e.setAttribute(k, v); } for (const c of kids) if (c != null && c !== '') e.append(c.nodeType ? c : document.createTextNode(c)); return e; }
const row = (label, ctl) => h('label', { class: 'row' }, h('span', {}, label), ctl);
const sel = (id, opts, val, on) => { const s = h('select', { id, onchange: e => on(e.target.value) }); for (const [v, l] of opts) s.append(h('option', { value: v }, l)); s.value = String(val); return s; };
const rng = (id, min, max, step, val, on) => h('input', { type: 'range', id, min, max, step, value: val, oninput: e => on(+e.target.value) });
const chk = (id, val, on) => h('input', { type: 'checkbox', id, checked: !!val, onchange: e => on(e.target.checked) });
const col = (id, val, on) => h('input', { type: 'color', id, value: val, oninput: e => on(e.target.value) });
const MODES = [['pieno', 'campitura'], ['tratteggio', 'tratteggio'], ['puntini', 'puntinato'], ['contorno', 'solo contorno'], ['foto', 'foto ritagliata']];
const BLENDS = [['normal', 'normale'], ['multiply', 'moltiplica'], ['screen', 'scolora'], ['overlay', 'sovrapponi'], ['darken', 'scurisci'], ['color', 'colore']];
const SHAPES = ['cerchio', 'anello', 'quadrato', 'quadrato vuoto', 'rombo', 'rombo vuoto', 'triangolo', 'croce', 'lettera', 'nessuno'].map(s => [s, s]);

function buildPresets() { const host = $('#presets'); host.innerHTML = ''; for (const [k, [t, sub]] of Object.entries(PRESETS)) host.append(h('button', { class: 'btn', type: 'button', id: 'pre-' + k, onclick: () => applyPreset(k) }, t, h('small', {}, sub))); }
function buildFrame() {
  const g = $('#frame'); g.innerHTML = '';
  g.append(h('div', { class: 'chips' }, ...Object.entries(FRAMES).map(([k, [t]]) => h('button', { class: 'btn', type: 'button', onclick: () => set(() => frameTo(k)) }, t)),
    h('button', { class: 'btn', type: 'button', title: 'Zoom avanti', onclick: () => zoomAt(1 / 1.3) }, '+'), h('button', { class: 'btn', type: 'button', title: 'Zoom indietro', onclick: () => zoomAt(1.3) }, '−')));
  g.append(row('Proporzione', sel('aspect', ASPECTS, String(S.aspect), v => set(() => S.aspect = +v))));
  g.append(row('Larghezza', h('div', { class: 'row2', style: 'flex-wrap:nowrap' }, h('input', { type: 'number', id: 'wmm', min: 40, max: 800, step: 5, value: S.wmm, onchange: e => set(() => S.wmm = Math.min(800, Math.max(40, +e.target.value || 180))) }), h('span', { class: 'note', style: 'margin:0' }, 'mm'),
    sel('dpi', [['150', '150 dpi'], ['300', '300 dpi'], ['600', '600 dpi']], S.dpi, v => set(() => S.dpi = +v)))));
  g.append(row('Foglio', h('div', { class: 'row2' }, col('paper', S.paper, live(v => S.paper = v)), h('label', { class: 'row2' }, chk('transp', S.transparent, v => set(() => S.transparent = v)), 'trasparente'))));
  g.append(h('div', { class: 'row2', style: 'margin-top:6px' }, h('label', { class: 'row2' }, chk('scale', S.scale, v => set(() => S.scale = v)), 'scala grafica'), h('label', { class: 'row2' }, chk('north', S.north, v => set(() => S.north = v)), 'nord')));
  g.append(h('p', { class: 'note' }, 'Cambiando livelli e stili l\'inquadratura resta ferma: più esportazioni si sovrappongono esattamente.'));
}
async function frameTo(k) {
  if (k === 'ap') { const f = (await file(LYR.vasa_perimetro.file))[0]; S.view = null; const a = [lonOf(f.b[0]), latOf(f.b[3]), lonOf(f.b[2]), latOf(f.b[1])]; fitBounds(a); }
  else if (k === 'parco') { const f = (await file('data/aree_protette_natda.geojson')).find(x => x.p.codice_euap === 'EUAP0241'); fitBounds([lonOf(f.b[0]), latOf(f.b[3]), lonOf(f.b[2]), latOf(f.b[1])]); }
  else fitBounds(FRAMES[k][1]);
  save(); schedule();
}
let openEd = null;
function refreshSwatches() {   // redraw the little swatches without rebuilding the list (keeps the colour picker open)
  document.querySelectorAll('#layers canvas[data-id]').forEach(c => { const d = ITEM[c.dataset.id], x = c.getContext('2d'); x.clearRect(0, 0, c.width, c.height); swatchDraw(x, d, S.items[d.id], 3, 4, 20); });
}
// ---------------------------------------------------------------- edit many elements at once
// A selection (quick picks or ticks in the list) and one set of controls: each control touches only what makes sense for each element.
const SEL = new Set(); let selMode = false, CLIP = null;
const PALETTES = {
  contrasto: ['Contrasto', ['#E3231B', '#2F56C6', '#F2A900', '#1E8A3C', '#8E44AD', '#E67E22', '#16A2B8', '#C2185B', '#6D4C41', '#455A64', '#7CB342', '#5C6BC0']],
  terra: ['Terre', ['#7E8A2E', '#C49A3A', '#A0522D', '#5B7F5B', '#D8C48E', '#8C6D46', '#4F6B3A', '#B8860B', '#9C7A54', '#6B5B3E', '#A9B06A', '#C9A27E']],
  tenui: ['Tenui', ['#E9B8A8', '#A9C4E2', '#F1DA9B', '#B6D7A8', '#CDB4DB', '#F4C99B', '#A8DADC', '#E7B7C8', '#D7C4B0', '#C2CCD3']],
  grigi: ['Grigi', ['#1D2226', '#3A4045', '#5A6166', '#7C858B', '#9AA2A7', '#B8BEC2', '#D0D4D6', '#E4E6E7']]
};
function hexHsl(hx) { const n = parseInt(hx.slice(1), 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, dd = mx - mn;
  const s = dd ? dd / (1 - Math.abs(2 * l - 1)) : 0, hh = !dd ? 0 : mx === r ? ((g - b) / dd + 6) % 6 : mx === g ? (b - r) / dd + 2 : (r - g) / dd + 4; return [hh * 60, s, l]; }
function hslHex(hh, s, l) { const f = n => { const k = (n + hh / 30) % 12, a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); }; return '#' + f(0) + f(8) + f(4); }
const ramp = (base, n) => { const [hh, s] = hexHsl(base); return Array.from({ length: n }, (_, i) => hslHex(hh, Math.max(.25, s), n < 2 ? .5 : .78 - .53 * i / (n - 1))); };
const selItems = () => D.filter(d => SEL.has(d.id));
function setColor(d, st, v) { if (d.geom === 'poly' && st.mode === 'contorno') st.sc = v; else if (d.geom !== 'raster') st.color = v; }
function quickPick(k) {
  SEL.clear();
  D.filter(d => S.items[d.id].on && (k === 'on' || (k === 'poly' && d.geom === 'poly') || (k === 'line' && d.geom === 'line') || (k === 'point' && d.geom === 'point'))).forEach(d => SEL.add(d.id));
  buildLayers(); if (k !== 'none' && !SEL.size) toast('Nessun elemento acceso di questo tipo');
}
function bulkPanel() {
  const sel = selItems(), n = sel.length, kinds = new Set(sel.map(d => d.geom)), first = sel[0] && S.items[sel[0].id];
  const each = (fn, geoms) => sel.forEach(d => { if (!geoms || geoms.includes(d.geom)) fn(S.items[d.id], d); });
  const p = h('div', { class: 'ed bulk' });
  p.append(h('div', { class: 'sub', style: 'margin-top:0' }, n ? `Modifica insieme · ${n} ${n === 1 ? 'elemento' : 'elementi'}` : 'Modifica insieme · nessuna selezione'));
  const chip = (t, k, title) => h('button', { class: 'btn chip', type: 'button', title, onclick: () => quickPick(k) }, t);
  p.append(h('div', { class: 'chips', style: 'margin:4px 0 6px' }, chip('Accesi', 'on', 'Tutti gli elementi accesi'), chip('Aree', 'poly', 'Le aree accese'), chip('Linee', 'line', 'Le linee accese'), chip('Punti', 'point', 'I punti accesi'),
    h('button', { class: 'btn chip' + (selMode ? ' on' : ''), type: 'button', 'aria-pressed': String(selMode), title: 'Mostra una casella di selezione accanto a ogni elemento della lista', onclick: () => { selMode = !selMode; buildLayers(); } }, selMode ? 'Fine scelta' : 'Scegli dalla lista'),
    n ? chip('Nessuno', 'none', 'Svuota la selezione') : ''));
  if (!n) { p.append(h('p', { class: 'note' }, 'Seleziona gli elementi con i pulsanti qui sopra o con «Scegli dalla lista» (anche un gruppo intero), poi cambia colore, palette, opacità e stile di tutti insieme.')); return p; }
  if (kinds.size === 1 && kinds.has('raster')) { /* only images: colour makes no sense */ }
  else {
    const c0 = first.mode === 'contorno' ? first.sc : first.color || '#1D2226';
    p.append(row('Colore', h('div', { class: 'row2', style: 'flex-wrap:nowrap' }, col('b-c', c0, live(v => { each((st, d) => setColor(d, st, v)); refreshSwatches(); })), h('span', { class: 'note', style: 'margin:0' }, 'uguale per tutti'))));
    const pals = h('div', { class: 'pals' });
    const applyPal = (cols, name) => set(() => { let i = 0; each((st, d) => { if (d.geom !== 'raster') setColor(d, st, cols[i++ % cols.length]); }); }, true) || toast('Palette ' + name);
    for (const [k, [t, cols]] of Object.entries(PALETTES)) pals.append(h('button', { class: 'pal', type: 'button', title: `Palette ${t}: un colore diverso a ogni elemento, nell'ordine della lista`, onclick: () => applyPal(cols, t) }, ...cols.slice(0, 6).map(c => h('i', { style: 'background:' + c })), h('span', {}, t)));
    const nb = sel.filter(d => d.geom !== 'raster').length;
    pals.append(h('button', { class: 'pal', type: 'button', title: 'Sfumature del colore scelto qui sopra, dal più chiaro al più scuro', onclick: () => applyPal(ramp($('#b-c').value, nb), 'sfumata') }, ...ramp(c0, 6).map(c => h('i', { style: 'background:' + c })), h('span', {}, 'Sfumature')));
    p.append(row('Palette', pals));
  }
  p.append(row('Opacità', rng('b-a', .05, 1, .05, first.alpha ?? 1, live(v => each(st => st.alpha = v)))));
  if (sel.some(d => d.geom !== 'point')) p.append(row('Fusione', sel_('b-b', BLENDS, v => each(st => st.blend = v, ['poly', 'line', 'raster']))));
  if (kinds.has('poly')) {
    p.append(h('div', { class: 'sub' }, 'Aree'), row('Tecnica', sel_('b-m', MODES.filter(m => m[0] !== 'foto'), v => each(st => { st.mode = v; if (v === 'contorno') st.stroke = true; }, ['poly']), true)),
      row('Bordo', sel_('b-s', [['si', 'sì'], ['no', 'no']], v => each(st => st.stroke = v === 'si', ['poly']), true)));
    const fp = S.items[sel.find(d => d.geom === 'poly').id];
    p.append(row('Colore bordo', col('b-sc', fp.sc, live(v => { each(st => st.sc = v, ['poly']); refreshSwatches(); }))), row('Bordo mm', rng('b-sw', .03, 1.2, .01, fp.sw, live(v => each(st => st.sw = v, ['poly'])))));
  }
  if (kinds.has('line')) {
    const fl = S.items[sel.find(d => d.geom === 'line').id];
    p.append(h('div', { class: 'sub' }, 'Linee'), row('Spessore mm', rng('b-w', .03, 2, .01, fl.w, live(v => { each(st => st.w = v, ['line']); refreshSwatches(); }))),
      row('Tratto', sel_('b-d', Object.keys(DASH).map(k => [k, k]), v => each(st => st.dash = v, ['line']), true)),
      h('div', { class: 'row2', style: 'margin:4px 0' }, h('button', { class: 'btn', type: 'button', title: 'Moltiplica lo spessore di ogni linea, mantenendo le differenze', onclick: () => set(() => each(st => st.w = Math.min(2, +(st.w * 1.25).toFixed(3)), ['line']), true) }, 'Più spesse'),
        h('button', { class: 'btn', type: 'button', onclick: () => set(() => each(st => st.w = Math.max(.03, +(st.w / 1.25).toFixed(3)), ['line']), true) }, 'Più sottili')));
  }
  if (kinds.has('point')) {
    const fpt = S.items[sel.find(d => d.geom === 'point').id];
    p.append(h('div', { class: 'sub' }, 'Punti'), row('Forma', sel_('b-sh', SHAPES, v => each(st => st.shape = v, ['point']), true)),
      row('Dimensione mm', rng('b-z', .3, 6, .05, fpt.size, live(v => { each(st => st.size = v, ['point']); refreshSwatches(); }))));
  }
  const acts = h('div', { class: 'row2', style: 'margin-top:8px' });
  if (CLIP) acts.append(h('button', { class: 'btn', type: 'button', title: 'Stesso tipo di disegno: tutto lo stile. Tipo diverso: colore, opacità e fusione.', onclick: () => set(() => each((st, d) => {
    if (d.geom === CLIP.geom) { for (const k of Object.keys(CLIP.st)) if (k !== 'on' && k in d.st) st[k] = clone(CLIP.st[k]); }
    else { const c = CLIP.geom === 'poly' && CLIP.st.mode === 'contorno' ? CLIP.st.sc : CLIP.st.color; if (c) setColor(d, st, c); if (CLIP.st.alpha != null) st.alpha = CLIP.st.alpha; if (CLIP.st.blend && d.geom !== 'point') st.blend = CLIP.st.blend; }
  }), true) }, `Incolla stile di «${CLIP.t}»`));
  acts.append(h('button', { class: 'btn', type: 'button', onclick: () => set(() => each((st, d) => { const on = st.on; Object.assign(st, clone(d.st), { on }); }), true) }, 'Stile originale'),
    h('button', { class: 'btn', type: 'button', onclick: () => set(() => each(st => st.on = true), true) }, 'Accendi'),
    h('button', { class: 'btn', type: 'button', onclick: () => set(() => each(st => st.on = false), true) }, 'Spegni'));
  p.append(acts);
  p.append(h('p', { class: 'note' }, 'Ogni comando cambia solo gli elementi a cui si applica. Annulla torna indietro di un passo. Per un elemento solo clicca il suo campione nella lista; «Copia stile» lì e «Incolla stile» qui lo estendono alla selezione.'));
  return p;
}
// select with a "leave as is" first option: applies on change and resets
const sel_ = (id, opts, on, rebuild = false) => sel(id, [['', '— lascia com\'è —'], ...opts], '', v => { if (v) set(() => on(v), rebuild); if (!rebuild) $('#' + id).value = ''; });

function buildLayers() {
  const host = $('#layers'), q = norm($('#lq').value.trim()); host.innerHTML = '';
  host.append(bulkPanel());
  const groups = [...CAT.gruppi.map(g => g.id), 'L'];
  let total = 0;
  for (const gid of groups) {
    const layers = CAT.livelli.filter(l => l.gruppo === gid && l.tipo !== 'alias');
    const items = D.filter(d => layers.some(l => l.id === d.layer) && (!q || norm(d.t + ' ' + LYR[d.layer].titolo).includes(q)));
    if (!items.length) continue; total += items.length;
    const nOn = items.filter(d => S.items[d.id].on).length;
    const det = h('details', { class: 'grp' }); det.open = !!q || nOn > 0 || gid === '07';
    const allSel = items.every(d => SEL.has(d.id));
    det.append(h('summary', {}, h('span', {}, h('span', { class: 'n' }, gid), GRP[gid]?.titolo || ''),
      h('span', { class: 'c' }, selMode ? h('button', { class: 'selgrp', type: 'button', title: allSel ? 'Togli il gruppo dalla selezione' : 'Seleziona tutto il gruppo',
        onclick: e => { e.preventDefault(); e.stopPropagation(); items.forEach(d => allSel ? SEL.delete(d.id) : SEL.add(d.id)); buildLayers(); } }, allSel ? '− gruppo' : '+ gruppo') : '', `${nOn}/${items.length}`)));
    let lastLayer = null;
    for (const d of items) {
      const st = S.items[d.id];
      if (d.layer !== lastLayer && D.filter(x => x.layer === d.layer).length > 1) { det.append(h('div', { class: 'sub' }, LYR[d.layer].titolo)); }
      lastLayer = d.layer;
      const sw = document.createElement('canvas'); sw.width = 52; sw.height = 28; sw.dataset.id = d.id; swatchDraw(sw.getContext('2d'), d, st, 3, 4, 20); sw.style.width = '26px'; sw.style.height = '14px';
      const it = h('div', { class: 'it' + (st.on ? '' : ' off') + (selMode ? ' pick' : '') + (SEL.has(d.id) ? ' picked' : '') },
        selMode ? h('input', { type: 'checkbox', class: 'selbox', title: 'Seleziona per modificare insieme', 'aria-label': 'Seleziona ' + d.t, checked: SEL.has(d.id), onchange: e => { e.target.checked ? SEL.add(d.id) : SEL.delete(d.id); buildLayers(); } }) : '',
        chk('c-' + d.id, st.on, v => set(() => st.on = v, true)),
        h('button', { class: 'sw', type: 'button', title: 'Modifica la resa', 'aria-label': 'Modifica la resa di ' + d.t, onclick: () => { openEd = openEd === d.id ? null : d.id; buildLayers(); } }, sw),
        h('label', { for: 'c-' + d.id }, d.t), h('span', { class: 'v', id: 'v-' + d.id }, ''));
      det.append(it);
      if (openEd === d.id) det.append(editor(d));
    }
    host.append(det);
  }
  $('#lcount').textContent = `${D.length} elementi da ${CAT.livelli.filter(l => l.tipo !== 'alias').length} livelli`;
  if (lastStats) for (const r of lastStats.rows) { const el = document.getElementById('v-' + CSS.escape(r.d.id)); if (el) el.textContent = r.val; }
}
function editor(d) {
  const st = S.items[d.id], e = h('div', { class: 'ed' }), up = (fn, re = false) => v => set(() => fn(v), re), L = fn => live(fn);
  if (d.geom === 'raster') {
    e.append(row('Opacità', rng('e-a', .05, 1, .05, st.alpha, L(v => st.alpha = v))), row('Fusione', sel('e-b', BLENDS, st.blend, up(v => st.blend = v))), h('label', { class: 'row2' }, chk('e-g', st.gray, up(v => st.gray = v)), 'bianco e nero'));
  } else if (d.geom === 'poly') {
    e.append(row('Tecnica', sel('e-m', MODES, st.mode, up(v => { st.mode = v; if (v === 'contorno') st.stroke = true; }, true))));
    if (st.mode === 'foto') e.append(row('Immagine', sel('e-src', [['orto', 'Ortofoto 2015'], ['rilievo', 'Rilievo']], st.src, up(v => st.src = v))));
    else if (st.mode !== 'contorno') e.append(row('Colore', col('e-c', st.color, L(v => st.color = v))));
    if (st.mode !== 'contorno') e.append(row('Opacità', rng('e-a', .05, 1, .05, st.alpha, L(v => st.alpha = v))), row('Fusione', sel('e-b', BLENDS, st.blend, up(v => st.blend = v))));
    e.append(h('div', { class: 'row2', style: 'margin:6px 0' }, h('label', { class: 'row2' }, chk('e-s', st.stroke, up(v => st.stroke = v, true)), 'bordo'), st.stroke ? col('e-sc', st.sc, L(v => st.sc = v)) : '', st.stroke ? h('label', { class: 'row2' }, chk('e-sd', st.dash, up(v => st.dash = v)), 'tratteggiato') : ''));
    if (st.stroke) e.append(row('Spessore mm', rng('e-sw', .03, 1.2, .01, st.sw, L(v => st.sw = v))));
  } else if (d.geom === 'line') {
    e.append(row('Colore', col('e-c', st.color, L(v => st.color = v))), row('Spessore mm', rng('e-w', .03, 2, .01, st.w, L(v => st.w = v))),
      row('Tratto', sel('e-d', Object.keys(DASH).map(k => [k, k]), st.dash, up(v => st.dash = v))), row('Opacità', rng('e-a', .05, 1, .05, st.alpha, L(v => st.alpha = v))),
      row('Fusione', sel('e-b', BLENDS, st.blend, up(v => st.blend = v))), h('label', { class: 'row2' }, chk('e-h', st.halo, up(v => st.halo = v)), 'alone del colore del foglio'));
    if ('real' in st) e.append(h('label', { class: 'row2', title: 'Ogni tratto prende la larghezza stimata del corso d\'acqua, che cresce verso valle. Lo spessore sopra vale per un torrente di 4 m.' },
      chk('e-r', st.real, up(v => st.real = v)), 'larghezza reale (si allarga verso valle)'));
  } else {
    e.append(row('Forma', sel('e-sh', SHAPES, st.shape, up(v => st.shape = v))), row('Colore', col('e-c', st.color, L(v => st.color = v))),
      row(st.prop ? 'Scala cerchi' : 'Dimensione mm', rng('e-z', .3, 6, .05, st.size, L(v => st.size = v))), row('Opacità', rng('e-a', .05, 1, .05, st.alpha, L(v => st.alpha = v))));
    if (st.labelKey !== undefined) e.append(h('label', { class: 'row2' }, chk('e-l', st.label, up(v => st.label = v)), st.prop ? 'numero di eventi' : 'nome'));
  }
  e.append(h('div', { class: 'row2', style: 'margin-top:6px' }, h('button', { class: 'btn', type: 'button', onclick: () => set(() => Object.assign(st, clone(d.st)), true) }, 'Stile originale'),
    h('button', { class: 'btn', type: 'button', title: 'Poi «Incolla stile» in Modifica insieme lo applica alla selezione', onclick: () => { CLIP = { geom: d.geom, st: clone(st), t: d.t }; buildLayers(); toast(`Stile di «${d.t}» copiato`); } }, 'Copia stile'),
    h('span', { class: 'note', style: 'margin:0' }, (LYR[d.layer].fonti || []).map(id => FON[id]?.autore || id).filter((v, i, a) => a.indexOf(v) === i).join(' · '))));
  return e;
}
function buildOpts() {
  const g = $('#opts'); g.innerHTML = '';
  g.append(row('Unità', sel('o-u', [['auto', 'automatica (ha / m²)'], ['ha', 'ettari'], ['m2', 'metri quadri']], S.unit, v => set(() => S.unit = v))));
  g.append(row('Su ogni tessera', sel('o-al', [['off', 'nessuna superficie'], ['vasa', 'solo livelli VASA'], ['all', 'tutti i poligoni visibili']], S.areaLabels, v => set(() => S.areaLabels = v, true))));
  if (S.areaLabels !== 'off') { g.append(row('Oltre (ha)', rng('o-min', 0, 50, .5, S.areaMin, live(v => S.areaMin = v))), row('Corpo mm', rng('o-sz', .8, 4, .1, S.areaSize, live(v => S.areaSize = v)))); }
  g.append(h('div', { class: 'row2', style: 'margin:8px 0 4px' }, h('label', { class: 'row2' }, chk('o-box', S.box, v => set(() => S.box = v, true)), 'Riquadro con le superfici sull\'immagine')));
  if (S.box) g.append(row('Angolo', sel('o-co', [['bl', 'in basso a sinistra'], ['br', 'in basso a destra'], ['tl', 'in alto a sinistra'], ['tr', 'in alto a destra']], S.corner, v => set(() => S.corner = v))), row('Corpo mm', rng('o-bs', 1.2, 4, .1, S.boxSize, live(v => S.boxSize = v))));
  const yrs = Array.from({ length: 15 }, (_, i) => [String(2012 + i), String(2012 + i)]);
  g.append(row('Anni tematici', h('div', { class: 'row2', style: 'flex-wrap:nowrap' }, sel('o-y0', yrs, S.yr[0], v => set(() => S.yr = [Math.min(+v, S.yr[1]), S.yr[1]], true)), h('span', {}, '–'), sel('o-y1', yrs, S.yr[1], v => set(() => S.yr = [S.yr[0], Math.max(+v, S.yr[0])], true)))));
  g.append(h('p', { class: 'note' }, 'Gli anni filtrano eventi, fototrappole e predazioni; i livelli 2022 compaiono solo se l\'intervallo comprende il 2022. Superfici, lunghezze e conteggi del TXT riguardano solo l\'area inquadrata.'));
}
function buildUI() { buildFrame(); buildLayers(); buildOpts(); }

// ---------------------------------------------------------------- saved views: frame, layers, styles and options under a name
const VKEY = 'atlante-lessinia-compositore-viste-v1';
let VIEWS = []; try { VIEWS = JSON.parse(localStorage.getItem(VKEY) || '[]'); if (!Array.isArray(VIEWS)) VIEWS = []; } catch (e) {}
let curView = null;
function saveViews() { try { localStorage.setItem(VKEY, JSON.stringify(VIEWS)); return true; } catch (e) { toast('Spazio del browser esaurito: elimina qualche vista o esportale in un file'); return false; } }
function thumb() {   // small JPEG of the preview sheet
  try { const k = 160 / cv.width, c = document.createElement('canvas'); c.width = 160; c.height = Math.max(1, Math.round(cv.height * k)); const x = c.getContext('2d'); x.fillStyle = S.paper; x.fillRect(0, 0, c.width, c.height); x.drawImage(cv, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', .72); } catch (e) { return ''; }
}
const snapshot = () => ({ s: clone(S), t: new Date().toISOString(), thumb: thumb() });
function storeView(v, fresh) { const prev = VIEWS.slice(); if (fresh) VIEWS.unshift(v); if (!saveViews()) { VIEWS = prev; return false; } curView = v.id; buildViews(); return true; }
function addView() {
  const inp = $('#vname'), name = inp.value.trim() || `Vista ${VIEWS.length + 1}`, same = VIEWS.find(v => v.name.toLowerCase() === name.toLowerCase());
  if (same) { if (!confirm(`Esiste già una vista «${same.name}». Sostituirla con lo stato attuale?`)) return; return updateView(same.id); }
  if (storeView(Object.assign({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name }, snapshot()), true)) { inp.value = ''; toast(`Vista «${name}» salvata`); }
}
function updateView(id) { const v = VIEWS.find(x => x.id === id); if (!v) return; const old = { s: v.s, t: v.t, thumb: v.thumb }; Object.assign(v, snapshot()); if (storeView(v)) toast(`Vista «${v.name}» aggiornata`); else Object.assign(v, old); }
function openView(id) { const v = VIEWS.find(x => x.id === id); if (!v) return; set(() => { S = hydrate(v.s); }, true); curView = id; buildViews(); toast(`Vista «${v.name}» aperta`); }
function renameView(id) { const v = VIEWS.find(x => x.id === id); const n = v && prompt('Nuovo nome della vista', v.name); if (!n || !n.trim()) return; v.name = n.trim(); saveViews(); buildViews(); }
function deleteView(id) { const v = VIEWS.find(x => x.id === id); if (!v || !confirm(`Eliminare la vista «${v.name}»?`)) return; VIEWS = VIEWS.filter(x => x !== v); if (curView === id) curView = null; saveViews(); buildViews(); toast(`Vista «${v.name}» eliminata`); }
function moveView(id, d) { const i = VIEWS.findIndex(x => x.id === id), j = i + d; if (i < 0 || j < 0 || j >= VIEWS.length) return; [VIEWS[i], VIEWS[j]] = [VIEWS[j], VIEWS[i]]; saveViews(); buildViews(); }
async function exportViews() {
  if (!VIEWS.length) return toast('Nessuna vista da esportare');
  const data = JSON.stringify({ tipo: 'atlante-lessinia-compositore-viste', versione: 1, esportato: new Date().toISOString(), viste: VIEWS }, null, 1);
  if (await deliver(`lessinia_viste_${stamp()}.json`, new Blob([data], { type: 'application/json' }))) toast(`Esportate ${VIEWS.length} viste`);
}
function importViews(f) {
  if (!f) return;
  f.text().then(t => {
    const j = JSON.parse(t), list = Array.isArray(j) ? j : j.viste;
    if (!Array.isArray(list)) throw new Error('il file non contiene viste del compositore');
    let n = 0; const prev = VIEWS.slice();
    for (const v of list) {
      if (!v || !v.s || !v.s.items) continue;
      const nv = { id: v.id || Date.now().toString(36) + n, name: String(v.name || 'Vista importata'), t: v.t || new Date().toISOString(), thumb: typeof v.thumb === 'string' && v.thumb.startsWith('data:image/') ? v.thumb : '', s: v.s };
      const i = VIEWS.findIndex(x => x.id === nv.id); if (i >= 0) VIEWS[i] = nv; else VIEWS.push(nv); n++;
    }
    if (!saveViews()) { VIEWS = prev; return; }
    buildViews(); toast(n ? `Importate ${n} viste` : 'Nessuna vista valida nel file');
  }).catch(e => toast('Importazione non riuscita: ' + e.message)).finally(() => { $('#vfile').value = ''; });
}
function buildViews() {
  const host = $('#views'); host.innerHTML = '';
  $('#vcount').textContent = VIEWS.length ? `${VIEWS.length} ${VIEWS.length === 1 ? 'salvata' : 'salvate'} in questo browser` : 'inquadratura, livelli, stili e opzioni';
  host.append(h('form', { class: 'vadd', onsubmit: e => { e.preventDefault(); addView(); } },
    h('input', { type: 'text', id: 'vname', placeholder: `Nome della vista (es. Vista ${VIEWS.length + 1})`, 'aria-label': 'Nome della vista', maxlength: 80 }),
    h('button', { class: 'btn primary', type: 'submit' }, 'Salva vista')));
  if (!VIEWS.length) host.append(h('p', { class: 'note' }, 'Nessuna vista salvata. Una vista conserva l\'inquadratura, i livelli accesi con la loro resa, il foglio e le opzioni delle superfici.'));
  const ul = h('ul', { class: 'vlist' });
  VIEWS.forEach((v, i) => {
    const on = Object.values(v.s.items || {}).filter(x => x.on).length, dt = new Date(v.t);
    const img = v.thumb ? h('img', { src: v.thumb, alt: '' }) : h('span', { class: 'noimg' });
    ul.append(h('li', { class: 'vit' + (v.id === curView ? ' cur' : '') },
      h('button', { class: 'vopen', type: 'button', title: 'Apri la vista', onclick: () => openView(v.id) }, img,
        h('span', { class: 'vtx' }, h('b', {}, v.name), h('small', {}, `${on} ${on === 1 ? 'elemento' : 'elementi'} · ${Math.round(v.s.wmm || 180)} mm · ${dt.toLocaleDateString('it-IT')} ${dt.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`))),
      h('span', { class: 'vact' },
        h('button', { class: 'btn', type: 'button', title: 'Sovrascrivi con lo stato attuale', onclick: () => { if (v.id === curView || confirm(`Sovrascrivere «${v.name}» con lo stato attuale?`)) updateView(v.id); } }, 'Aggiorna'),
        h('button', { class: 'btn', type: 'button', title: 'Rinomina', onclick: () => renameView(v.id) }, 'Rinomina'),
        h('button', { class: 'btn ico', type: 'button', title: 'Sposta su', 'aria-label': 'Sposta su', disabled: i === 0, onclick: () => moveView(v.id, -1) }, '↑'),
        h('button', { class: 'btn ico', type: 'button', title: 'Sposta giù', 'aria-label': 'Sposta giù', disabled: i === VIEWS.length - 1, onclick: () => moveView(v.id, 1) }, '↓'),
        h('button', { class: 'btn ico', type: 'button', title: 'Elimina', 'aria-label': `Elimina ${v.name}`, onclick: () => deleteView(v.id) }, '×'))));
  });
  if (VIEWS.length) host.append(ul);
  host.append(h('div', { class: 'row2', style: 'margin-top:8px' },
    h('button', { class: 'btn', type: 'button', disabled: !VIEWS.length, onclick: exportViews }, 'Esporta viste (.json)'),
    h('button', { class: 'btn', type: 'button', onclick: () => $('#vfile').click() }, 'Importa…'),
    h('input', { type: 'file', id: 'vfile', accept: '.json,application/json', hidden: '', onchange: e => importViews(e.target.files[0]) })));
}
$('#lq').addEventListener('input', buildLayers);
$('#undo').addEventListener('click', () => { if (!hist.length) return toast('Niente da annullare'); S = JSON.parse(hist.pop()); save(); buildUI(); schedule(); });

// ---------------------------------------------------------------- export
const stamp = () => new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', '');
async function deliver(name, data) {
  const dl = window.claude?.use ? await window.claude.use('downloads').catch(() => null) : null;
  if (dl) { try { await dl.save({ filename: name, data }); return true; } catch (e) { toast(e?.code === 'declined' ? 'Esportazione annullata' : 'Esportazione non riuscita'); return false; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: 'text/plain;charset=utf-8' })); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); return true;
}
function txt(ST, name) {
  const { W, H } = frameDims(), r = ST.rect, now = new Date();
  const L = [], pad = (s, n) => String(s).padEnd(n);
  const used = new Set(); ST.rows.forEach(x => (LYR[x.d.layer].fonti || []).forEach(f => used.add(f)));
  L.push('ATLANTE DELLA LESSINIA · COMPOSIZIONE', '');
  L.push(`Esportata il   ${now.toLocaleString('it-IT')}`);
  L.push(`Immagine       ${name}.png · ${Math.round(W)} × ${Math.round(H)} mm · ${S.dpi} dpi · ${Math.round(W * S.dpi / 25.4)} × ${Math.round(H * S.dpi / 25.4)} px`);
  L.push(`Inquadratura   O ${lonOf(r[0]).toFixed(5)}  S ${latOf(r[3]).toFixed(5)}  E ${lonOf(r[2]).toFixed(5)}  N ${latOf(r[1]).toFixed(5)} (WGS84)`);
  L.push(`Area inquadrata ${nf((r[2] - r[0]) * cosAt((r[1] + r[3]) / 2) / 1000, 2)} × ${nf((r[3] - r[1]) * cosAt((r[1] + r[3]) / 2) / 1000, 2)} km = ${fmtArea(ST.frameM2, 'ha')}`);
  L.push(`Anni tematici  ${S.yr[0]}–${S.yr[1]}`);
  L.push('Disegno in Web Mercator (EPSG:3857) come l\'atlante. Superfici e lunghezze corrette per la latitudine e calcolate solo dentro l\'inquadratura.', '');
  L.push('LIVELLI VISIBILI (dal basso verso l\'alto, raggruppati per tipo di disegno)', '');
  for (const x of ST.rows) {
    const st = S.items[x.d.id], g = GRP[LYR[x.d.layer].gruppo], bl = (BLENDS.find(b => b[0] === st.blend) || [, st.blend])[1];
    const resa = x.kind === 'raster' ? `immagine, opacità ${Math.round(st.alpha * 100)}%, fusione ${bl}${st.gray ? ', bianco e nero' : ''}`
      : x.kind === 'poly' ? `${st.mode}${st.mode === 'pieno' || st.mode === 'tratteggio' || st.mode === 'puntini' ? ' ' + st.color : ''}, opacità ${Math.round(st.alpha * 100)}%, fusione ${bl}${st.stroke ? `, bordo ${st.sc} ${st.sw} mm` : ''}`
      : x.kind === 'line' ? `linea ${st.color} ${st.w} mm${st.real ? ' (larghezza reale stimata, minimo per un torrente di 4 m)' : ''} ${st.dash}, opacità ${Math.round(st.alpha * 100)}%` : `${st.shape} ${st.color} ${st.size} mm`;
    const lt = LYR[x.d.layer].titolo; L.push(`[${g.id}] ${lt}${D.filter(d => d.layer === x.d.layer).length > 1 ? ' — ' + x.d.t : ''}`);
    L.push(`     resa: ${resa}`);
    if (x.kind === 'poly') L.push(`     nell'inquadratura: ${fmtArea(x.m2, 'ha')} = ${Math.round(x.m2).toLocaleString('it-IT')} m² (${nf(x.pct, 2)} % dell'inquadratura) · ${x.n} ${x.n === 1 ? 'poligono' : 'poligoni'}`);
    if (x.kind === 'line') L.push(`     nell'inquadratura: ${fmtLen(x.m)} · ${x.n} ${x.n === 1 ? 'tratto' : 'tratti'}`);
    if (x.kind === 'point') L.push(`     nell'inquadratura: ${x.n} ${x.n === 1 ? 'elemento' : 'elementi'}${/pozze/.test(x.d.layer) ? ' (la VASA indica per le pozze solo una superficie complessiva: ' + (x.d.layer === 'vasa_pozze' ? '13,59' : '14,12') + ' ha in tutto il perimetro)' : ''}`);
    L.push(`     periodo: ${LYR[x.d.layer].periodo} · stato: ${LYR[x.d.layer].stato}`, '');
  }
  L.push('TABELLA (separata da tabulazioni, incollabile in un foglio di calcolo)', '');
  L.push(['gruppo', 'livello', 'elemento', 'tipo', 'superficie_ha', 'superficie_m2', 'percentuale_inquadratura', 'lunghezza_m', 'numero'].join('\t'));
  for (const x of ST.rows) L.push([LYR[x.d.layer].gruppo, LYR[x.d.layer].titolo, x.d.t, x.kind, x.m2 != null ? (x.m2 / 1e4).toFixed(4) : '', x.m2 != null ? Math.round(x.m2) : '', x.pct != null ? x.pct.toFixed(3) : '', x.m != null ? Math.round(x.m) : '', x.kind === 'raster' ? '' : x.n].join('\t'));
  L.push('', 'NOTE');
  L.push('- Poligoni sovrapposti dello stesso livello (frequenti in OpenStreetMap) sono contati più volte: le somme tra livelli diversi non vanno sommate tra loro.');
  L.push('- Uso del suolo VASA: in Veneto Carta della Copertura del Suolo 2012 riclassificata; ad Ala e Avio e per il 1954 i poligoni sono digitalizzati dalle mappe dell\'allegato (confini a circa 15–20 m).');
  if (ST.rows.some(x => x.d.wms)) { const kx = Math.round(W * S.dpi / 25.4) / (r[2] - r[0]), z = Math.max(6, Math.min(ITEM['ortofoto:x'].wms.zmax || 17, Math.ceil(Math.log2(WORLD * kx / TPX)))); L.push(`- Ortofoto: in Veneto AGEA 2024 (Regione del Veneto, WMS ${ITEM['ortofoto:x'].wms.layer}, circa 20 cm a terra) richiesta a ${nf(WORLD / 2 ** z / TPX * cosAt((r[1] + r[3]) / 2), 2)} m per pixel; ad Ala e Avio ortofoto 2015 a circa 10 m.`); }
  L.push('- Le superfici delle tessere scritte sull\'immagine si riferiscono all\'intera tessera, anche se l\'inquadratura la taglia.', '');
  L.push('FONTI');
  for (const id of used) { const f = FON[id]; if (f) L.push(`- ${f.autore}${f.anno ? ' (' + f.anno + ')' : ''}, ${f.titolo}. Licenza: ${f.licenza}.${f.url ? ' ' + f.url : ''}`); }
  return L.join('\n') + '\n';
}
async function exportAll(withPng) {
  const b1 = $('#exPng'), b2 = $('#exTxt'); b1.disabled = b2.disabled = true; const label = b1.textContent; b1.textContent = 'Preparo…';
  try {
    await document.fonts.ready;
    const ST = await stats(), name = `lessinia_composizione_${stamp()}`;
    if (withPng) {
      const { W, H } = frameDims(), ppm = S.dpi / 25.4, c = document.createElement('canvas'); c.width = Math.round(W * ppm); c.height = Math.round(H * ppm);
      await render(c.getContext('2d'), c.width, c.height, ppm, { stats: ST, wait: true });
      const blob = await new Promise(r => c.toBlob(r, 'image/png'));
      if (!await deliver(name + '.png', blob)) return;
      await new Promise(r => setTimeout(r, 400));
    }
    if (await deliver(name + '.txt', txt(ST, name))) toast(withPng ? `Salvati ${name}.png e .txt` : `Salvato ${name}.txt`);
  } catch (e) { console.error(e); toast('Esportazione non riuscita: ' + e.message); }
  finally { b1.disabled = b2.disabled = false; b1.textContent = label; }
}
$('#exPng').addEventListener('click', () => exportAll(true));
$('#exTxt').addEventListener('click', () => exportAll(false));

buildPresets(); buildViews(); buildUI(); schedule();
document.fonts?.ready.then(schedule);
window.__compositore = { get S() { return S; }, D, stats, render, txt };
})();
