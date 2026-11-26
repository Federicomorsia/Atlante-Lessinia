"""Assembla le pagine di src/ in app/, usando la copia locale di MapLibre.
Eseguire: python3 build/make.py. Non modifica i dati in app/data/.
app/ è la directory servita localmente e configurata per Vercel.

Pagine:
  src/index.html   + src/app.js      -> app/index.html    (atlante MapLibre)
  src/matrice.html + src/matrice.js  -> app/matrice.html  (tavola a matrice, Canvas 2D)
  src/compositore.html + src/compositore.js -> app/compositore.html (livelli personalizzabili, export PNG + TXT)
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAPLIBRE_CSS = (ROOT / 'app/vendor/maplibre-gl.css').read_text()

PAGES = [('index.html', 'app.js'), ('matrice.html', 'matrice.js'), ('compositore.html', 'compositore.js')]


def build(page, script):
    html = (ROOT / 'src' / page).read_text()
    js = (ROOT / 'src' / script).read_text()
    assert html.count('/*__APP_JS__*/') == 1, page
    frag = html.replace('/*__APP_JS__*/', js)
    if '/*__MAPLIBRE_CSS__*/' in frag:
        frag = frag.replace('/*__MAPLIBRE_CSS__*/', MAPLIBRE_CSS)
    head_end = frag.index('</style>') + len('</style>')
    full = ('<!doctype html>\n<html lang="it">\n<head>\n<meta charset="utf-8">\n'
            '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
            + frag[:head_end] + '\n</head>\n<body>\n' + frag[head_end:] + '\n</body>\n</html>\n')
    (ROOT / 'app' / page).write_text(full)
    print(f'app/{page} aggiornato da src/{page} + src/{script}')


for page, script in PAGES:
    build(page, script)
print('dati e vendor conservati')
