"""Paesaggio rurale storico degli Alti Pascoli (VASA) e ortofoto 2015.

Legge:
  raw/vasa/*.geojson                 ricostruzione della VASA (EPSG:32632), vedi research/vasa_ricostruzione/
  raw/rv_ortofoto/*                  ortofoto 2015 Regione Veneto + PAT, WMS in EPSG:3857 sull'estensione dell'atlante
Scrive in app/data/ e data/:
  vasa_uso_suolo_attuale.geojson     12 categorie VASA, CCS 2012 riclassificata (Veneto) + digitalizzazione (Trentino)
  vasa_uso_suolo_1954.geojson        12 categorie VASA, digitalizzate dalla mappa 1954 dell'allegato
  vasa_perimetro.geojson             perimetro degli Alti Pascoli ricavato dalla mappa VASA
  vasa_pozze_attuale.geojson         pozze d'alpeggio (punti) dalla mappa attuale
  vasa_pozze_1954.geojson            pozze d'alpeggio (punti) dalla mappa 1954
  rv_boschi_1954.geojson             boschi al 1954, Regione Veneto (solo classe "bosco", dentro il perimetro)
  ortofoto_2015_3857.jpg + ortofoto_meta.json

Eseguire: python3 build/vasa.py  (richiede pyproj, shapely, pillow, numpy)
"""
import json
from pathlib import Path
import numpy as np
from PIL import Image
from pyproj import Transformer
import shapely
from shapely.geometry import shape, mapping

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / 'raw/vasa'
OUTS = [ROOT / 'app/data', ROOT / 'data']
TR = Transformer.from_crs(32632, 4326, always_xy=True)
EXT = [10.8, 45.48, 11.34, 45.84]          # estensione dell'atlante (catalogo.json)

FONTE = {'CCS 2012 Regione Veneto': 'ccs2012', 'digitalizzato da PDF': 'pdf'}


def to_wgs(geom):
    g = shapely.transform(shape(geom), lambda a: np.round(np.c_[TR.transform(a[:, 0], a[:, 1])], 6))
    return json.loads(json.dumps(mapping(g)))


def write(name, feats, meta):
    fc = {'type': 'FeatureCollection', 'meta': meta, 'features': feats}
    for o in OUTS:
        (o / name).write_text(json.dumps(fc, ensure_ascii=False, separators=(',', ':')))
    print(f'{name}: {len(feats)} elementi, {(OUTS[0] / name).stat().st_size // 1024} KB')


def uso_suolo(src, name, periodo):
    feats = []
    for f in json.load(open(RAW / src))['features']:
        p = f['properties']
        q = {'categoria': p['categoria_vasa'], 'fonte': FONTE.get(p.get('fonte'), 'pdf'), 'area_ha': p['area_ha'], 'periodo': periodo}
        if p.get('codice_ccs'):
            q['codice_ccs'] = p['codice_ccs']; q['legenda_ccs'] = p.get('legenda_ccs')
        feats.append({'type': 'Feature', 'properties': q, 'geometry': to_wgs(f['geometry'])})
    write(name, feats, {'periodo': periodo, 'categorie': 12,
                        'nota': 'Superfici in ettari calcolate in EPSG:32632 sulla geometria semplificata.'})


uso_suolo('uso_suolo_attuale.geojson', 'vasa_uso_suolo_attuale.geojson', 'attuale (CCS 2012, ortofoto 2015)')
uso_suolo('uso_suolo_1954.geojson', 'vasa_uso_suolo_1954.geojson', '1954 (volo GAI)')

per = json.load(open(RAW / 'perimetro_alti_pascoli.geojson'))['features'][0]
write('vasa_perimetro.geojson', [{'type': 'Feature', 'geometry': to_wgs(per['geometry']),
      'properties': {'nome': 'Alti Pascoli della Lessinia', 'area_ha': per['properties']['area_ha'], 'area_dichiarata_ha': 10377.43,
                     'registro': 'Registro nazionale dei paesaggi rurali storici (2020)'}}],
      {'metodo': 'Linea del perimetro della mappa VASA (Allegato 2), georiferita sulla CCS 2012 della Regione del Veneto.'})

for src, name, per_ in [('pozze_attuale.geojson', 'vasa_pozze_attuale.geojson', 'attuale'), ('pozze_1954.geojson', 'vasa_pozze_1954.geojson', '1954')]:
    write(name, [{'type': 'Feature', 'geometry': to_wgs(f['geometry']), 'properties': {'periodo': per_}}
                 for f in json.load(open(RAW / src))['features']],
          {'nota': 'Puntini della mappa VASA; posizione ± 20 m, nessuna superficie per singola pozza.',
           'superficie_totale_vasa_ha': 13.59 if per_ == 'attuale' else 14.12})

write('rv_boschi_1954.geojson', [{'type': 'Feature', 'geometry': to_wgs(f['geometry']), 'properties': {'area_ha': f['properties']['area_ha']}}
                                 for f in json.load(open(RAW / 'boschi_1954_regione_veneto.geojson'))['features']],
      {'nota': 'Solo classe "bosco", ritagliata sul perimetro degli Alti Pascoli e solo in Veneto.'})

# ---- ortofoto 2015: Regione Veneto, con il buco trentino riempito dall'ortofoto PAT
ve = np.asarray(Image.open(ROOT / 'raw/rv_ortofoto/ortofoto2015_3857_full.jpg').convert('RGB')).astype(np.int16)
tn = np.asarray(Image.open(ROOT / 'raw/rv_ortofoto/ortofoto2015_trento_3857_full.png').convert('RGBA')).astype(np.int16)
from scipy.ndimage import binary_dilation
blank = binary_dilation(ve.min(axis=2) > 240, iterations=3)       # bianco "no data" + bordo JPEG
use_tn = blank & (tn[..., 3] > 0)
# tonalità: porta media e deviazione di ogni canale PAT su quelle della foto veneta vicino al confine
ring = binary_dilation(blank, iterations=60) & ~blank
src_px, ref_px = tn[..., :3][use_tn].astype(float), ve[ring].astype(float)
matched = (src_px - src_px.mean(0)) / (src_px.std(0) + 1e-6) * ref_px.std(0) + ref_px.mean(0)
out = ve.copy(); out[use_tn] = np.clip(matched, 0, 255).astype(np.int16)
Image.fromarray(out.astype(np.uint8)).save(OUTS[0] / 'ortofoto_2015_3857.jpg', quality=80, optimize=True, progressive=True)
meta = {'coordinates': [[EXT[0], EXT[3]], [EXT[2], EXT[3]], [EXT[2], EXT[1]], [EXT[0], EXT[1]]], 'bounds_lonlat': EXT,
        'size': [out.shape[1], out.shape[0]], 'crs': 'EPSG:3857',
        'fonti': ['Regione del Veneto, OrthoPhoto 2015 (WMS rv:OrthoPhoto_2015_pyramid)', 'Provincia autonoma di Trento, ortofoto 2015 (WMS ecw-rgb-2015)'],
        'pixel_trentino': round(float(use_tn.mean()), 3), 'pixel_vuoti': round(float((blank & ~use_tn).mean()), 3)}
for o in OUTS:
    (o / 'ortofoto_meta.json').write_text(json.dumps(meta, ensure_ascii=False))
print('ortofoto_2015_3857.jpg', (OUTS[0] / 'ortofoto_2015_3857.jpg').stat().st_size // 1024, 'KB', meta['pixel_trentino'], meta['pixel_vuoti'])

# ---- catalogo, fonti e registro: voci di questo script (idempotente; build/thematic.py riscrive fonti.json da zero)
VCOL = [['Prati e pascoli', '#4FB848'], ['Zone boscate', '#F5822A'], ['Aree a vegetazione rada', '#E1BF6C'], ['Rocce nude', '#545B56'],
        ['Prati stabili (foraggere permanenti)', '#9955A1'], ['Zone urbanizzate di tipo residenziale', '#18406E'],
        ['Zone industriali, commerciali ed infrastrutturali', '#644D9F'], ['Pozze alpeggio', '#56C8E0'], ['Malghe', '#E32440'],
        ['Zone verdi artificiali non agricole', '#7EC56C'], ['Corsi di acqua naturale', '#CE7EA6'],
        ['Zone estrattive, cantieri, discariche e terreni artefatti e abbandonati', '#5D61AC']]
NEW_GROUP = {'id': '07', 'titolo': 'Paesaggio rurale storico · Alti Pascoli (VASA)'}
NEW_LAYERS = [
    {'id': 'ortofoto', 'gruppo': '01', 'dopo': 'rilievo', 'titolo': 'Ortofoto', 'tipo': 'raster', 'file': 'data/ortofoto_2015_3857.jpg',
     'fonti': ['VENETO_AGEA2024', 'VENETO_ORTO2015', 'PAT_ORTO2015'], 'stato': 'verificato', 'periodo': '2024 (Veneto) · 2015 (Trentino)', 'visibile': False,
     'wms': {'url': 'https://idt2-geoserver.regione.veneto.it/geoserver/wms', 'layer': 'rv:ortofoto_agea_2024', 'zmax': 17,
             'clip': {'file': 'data/confini_regioni.geojson', 'nome': 'Veneto'}},  # il servizio riempie di nero fuori dal Veneto
     'nota': "In Veneto ortofoto AGEA 2024 a 20 cm, caricata dal servizio WMS regionale alla risoluzione dell'inquadratura. Ad Ala e Avio, e se il servizio non risponde, ortofoto 2015 di Veneto e Trentino ricampionata a circa 10 m.",
     'legenda': {'forma': 'raster', 'testo': 'Regione del Veneto (AGEA 2024, 20 cm) · Provincia di Trento 2015'}},
    {'id': 'vasa_perimetro', 'gruppo': '07', 'titolo': 'Perimetro degli Alti Pascoli', 'tipo': 'geojson', 'file': 'data/vasa_perimetro.geojson',
     'fonti': ['VASA2020', 'VENETO_CCS2012'], 'stato': 'interpretazione', 'periodo': 'Registro 2020', 'visibile': True, 'interattivo': True,
     'nota': 'Ricavato dalla mappa VASA: 10.394 ha contro i 10.377 dichiarati.',
     'legenda': {'forma': 'linea', 'colore': '#7E8A2E', 'spessore': 2, 'testo': 'Paesaggio iscritto nel Registro nazionale dei paesaggi rurali storici'}},
    {'id': 'vasa_attuale', 'gruppo': '07', 'titolo': 'Uso del suolo VASA · attuale', 'tipo': 'geojson', 'file': 'data/vasa_uso_suolo_attuale.geojson',
     'fonti': ['VENETO_CCS2012', 'VASA2020'], 'stato': 'verificato', 'periodo': 'CCS 2012 / ortofoto 2015', 'visibile': False, 'interattivo': True,
     'nota': 'Veneto: CCS 2012 riclassificata. Ala e Avio: digitalizzati dalla mappa VASA.',
     'legenda': {'forma': 'categorie', 'voci': VCOL, 'testo': 'Dodici categorie VASA, colori della legenda originale'}},
    {'id': 'vasa_1954', 'gruppo': '07', 'titolo': 'Uso del suolo VASA · 1954', 'tipo': 'geojson', 'file': 'data/vasa_uso_suolo_1954.geojson',
     'fonti': ['VASA2020', 'VENETO_FORESTE1954'], 'stato': 'interpretazione', 'periodo': '1954 (volo GAI)', 'visibile': False, 'interattivo': True,
     'nota': 'Digitalizzato dai colori della mappa 1954 dell\'allegato: la fotointerpretazione originale non è pubblicata.',
     'legenda': {'forma': 'categorie', 'voci': VCOL, 'testo': 'Dodici categorie VASA, colori della legenda originale'}},
    {'id': 'rv_boschi_1954', 'gruppo': '07', 'titolo': 'Boschi al 1954 · Regione Veneto', 'tipo': 'geojson', 'file': 'data/rv_boschi_1954.geojson',
     'fonti': ['VENETO_FORESTE1954'], 'stato': 'verificato', 'periodo': '1954', 'visibile': False, 'interattivo': True,
     'nota': 'Solo dentro il perimetro e solo in Veneto.',
     'legenda': {'forma': 'bordo', 'colore': '#6B4A2B', 'tratteggio': '2 2', 'testo': 'Fonte citata dalla VASA per i boschi al 1954'}},
    {'id': 'vasa_pozze', 'gruppo': '07', 'titolo': 'Pozze d\'alpeggio VASA · attuale', 'tipo': 'geojson', 'file': 'data/vasa_pozze_attuale.geojson',
     'fonti': ['VASA2020'], 'stato': 'interpretazione', 'periodo': 'attuale', 'visibile': False, 'interattivo': True,
     'nota': 'Puntini della mappa VASA, ± 20 m. Le pozze OSM sono nel livello 01 "Specchi d\'acqua".',
     'legenda': {'forma': 'punto', 'colore': '#2F6FA0'}},
    {'id': 'vasa_pozze_1954', 'gruppo': '07', 'titolo': 'Pozze d\'alpeggio VASA · 1954', 'tipo': 'geojson', 'file': 'data/vasa_pozze_1954.geojson',
     'fonti': ['VASA2020'], 'stato': 'interpretazione', 'periodo': '1954', 'visibile': False, 'interattivo': True,
     'nota': 'Puntini della mappa VASA 1954, ± 20 m.',
     'legenda': {'forma': 'punto', 'colore': '#7A5A2E'}},
]
NEW_FONTI = [
    {'id': 'VASA2020', 'titolo': 'Valutazione storico ambientale degli Alti Pascoli della Lessinia (VASA), Allegato n. 2 al dossier di candidatura',
     'autore': 'Dossier di candidatura degli Alti Pascoli della Lessinia', 'anno': 2020, 'tipo': 'Studio tecnico (PDF)', 'url': '',
     'licenza': 'Documento del dossier; nessuna licenza dichiarata', 'consultato': '2026-11-26',
     'note': 'Mappe degli usi del suolo 1954 e attuali in 12 categorie, tabelle delle superfici e delle dinamiche. Perimetro, uso 1954, parte trentina e pozze sono ricostruiti dalle immagini delle mappe (metodo in research/vasa_ricostruzione/).'},
    {'id': 'VENETO_CCS2012', 'titolo': 'Banca dati della Carta della Copertura del Suolo, aggiornamento 2012', 'autore': 'Regione del Veneto', 'anno': 2012,
     'tipo': 'Dataset ufficiale (WFS rv:c0506121_ccs2012s)', 'url': 'https://inspire-geoportal.ec.europa.eu/srv/api/records/r_veneto:c0506121_CCS2012S',
     'licenza': 'IODL 2.0', 'consultato': '2026-11-26',
     'note': 'Base dell\'uso del suolo VASA attuale. Codici Corine di quarto e quinto livello riclassificati nelle 12 categorie VASA secondo la tabella dell\'allegato.'},
    {'id': 'VENETO_FORESTE1954', 'titolo': 'Boschi al 1954 (L\'evoluzione dei boschi veneti)', 'autore': 'Regione del Veneto', 'anno': 2011,
     'tipo': 'Dataset ufficiale (WFS rv:c0605091_foreste1954)', 'url': 'https://idt2.regione.veneto.it/', 'licenza': 'IODL 2.0', 'consultato': '2026-11-26',
     'note': 'Fotointerpretazione del volo GAI 1954; classi bosco / non bosco / non classificabile.'},
    {'id': 'VENETO_AGEA2024', 'titolo': 'Ortofoto AGEA 2024', 'autore': 'Regione del Veneto (volo AGEA)', 'anno': 2024, 'tipo': 'Servizio WMS (rv:ortofoto_agea_2024)', 'url': 'https://idt2-geoserver.regione.veneto.it/geoserver/wms', 'licenza': 'Condizioni del Geoportale della Regione del Veneto per i dati AGEA (da verificare)', 'consultato': '2026-11-29', 'note': "Risoluzione a terra circa 20 cm, copertura uniforme del Veneto; non copre la parte trentina. Caricata a richiesta, non copiata nell'atlante."},
    {'id': 'VENETO_ORTO2015', 'titolo': 'Ortofoto 2015', 'autore': 'Regione del Veneto', 'anno': 2015, 'tipo': 'Servizio WMS (rv:OrthoPhoto_2015_pyramid)',
     'url': 'https://idt2.regione.veneto.it/', 'licenza': 'IODL 2.0', 'consultato': '2026-11-26', 'note': 'Ricampionata in EPSG:3857 a circa 10 m.'},
    {'id': 'PAT_ORTO2015', 'titolo': 'Ortofoto digitale 2015', 'autore': 'Provincia autonoma di Trento', 'anno': 2015, 'tipo': 'Servizio WMS (ecw-rgb-2015)',
     'url': 'https://www.provincia.tn.it/News/Approfondimenti/Ortofoto-digitale-2015', 'licenza': 'Vedi condizioni PAT', 'consultato': '2026-11-26',
     'note': 'Usata solo dove manca l\'ortofoto veneta (Ala, Avio, Vallagarina).'},
]
NEW_REG = [
    {'dataset': 'Uso del suolo VASA · Alti Pascoli, attuale e 1954', 'stato': 'parziale', 'formato': 'WFS CCS 2012 + mappe PDF georiferite → GeoJSON',
     'anno': '1954; 2012/2015', 'note': 'Attuale: CCS 2012 riclassificata in Veneto, digitalizzazione nella parte trentina. 1954: solo digitalizzazione della mappa dell\'allegato. Superfici entro ±2% dalle tabelle VASA per prati e boschi.'},
    {'dataset': 'Perimetro degli Alti Pascoli della Lessinia', 'stato': 'parziale', 'formato': 'Mappa PDF georiferita → GeoJSON',
     'anno': '2020', 'note': 'Perimetro ufficiale non scaricabile; ricostruito con scarto dello 0,16% sulla superficie dichiarata.'},
    {'dataset': 'Ortofoto 2015 Veneto + Trentino', 'stato': 'integrato', 'formato': 'WMS → JPEG EPSG:3857', 'anno': '2015',
     'note': 'Circa 10 m di risoluzione a terra sull\'intera estensione dell\'atlante.'},
    {'dataset': 'Ortofoto AGEA 2024 Veneto', 'stato': 'integrato', 'formato': 'WMS a richiesta (EPSG:3857, tessere 512–1024 px)', 'anno': '2024', 'note': "Circa 20 cm a terra; caricata dal servizio regionale. Sotto resta l'ortofoto 2015 a 10 m per il Trentino e come riserva."},
]
cat_p = ROOT / 'app/data/catalogo.json'
cat = json.load(open(cat_p))
if not any(g['id'] == '07' for g in cat['gruppi']):
    i = next(k for k, g in enumerate(cat['gruppi']) if g['id'] == '03') + 1
    cat['gruppi'].insert(i, NEW_GROUP)
ids = {l['id'] for l in NEW_LAYERS}
cat['livelli'] = [l for l in cat['livelli'] if l['id'] not in ids]
for l in NEW_LAYERS:
    l = dict(l); after = l.pop('dopo', None)
    if after:
        cat['livelli'].insert(next(k for k, x in enumerate(cat['livelli']) if x['id'] == after) + 1, l)
    else:
        last = max((k for k, x in enumerate(cat['livelli']) if x['gruppo'] in ('03', '07')), default=len(cat['livelli']) - 1)
        cat['livelli'].insert(last + 1, l)
cat_p.write_text(json.dumps(cat, ensure_ascii=False, indent=1))
fon_p = ROOT / 'app/data/fonti.json'
fon = [f for f in json.load(open(fon_p)) if f['id'] not in {f['id'] for f in NEW_FONTI}] + NEW_FONTI
fon_p.write_text(json.dumps(fon, ensure_ascii=False, indent=1))
reg_p = ROOT / 'app/data/registro_dataset.json'
reg = [r for r in json.load(open(reg_p)) if r['dataset'] not in {r['dataset'] for r in NEW_REG}] + NEW_REG
reg_p.write_text(json.dumps(reg, ensure_ascii=False, indent=1))
print('catalogo, fonti e registro aggiornati:', len(cat['livelli']), 'livelli,', len(fon), 'fonti,', len(reg), 'voci di registro')
