# Atlante della Lessinia — versione 0.2 (10 ottobre 2026)

Prototipo di atlante cartografico per il progetto *Diplomazia Multispecie della Lessinia* (Communication Design, Politecnico di Milano).

## Come aprirlo sul tuo computer

1. Doppio clic su `avvia_atlante.command` (la prima volta: tasto destro → Apri, per l'avviso di sicurezza di macOS).
2. Si apre il browser su `http://localhost:8765`. Per chiudere, chiudi la finestra del Terminale.

In alternativa, da Terminale: `cd app && python3 -m http.server 8765`.
Il file `app/index.html` non funziona con doppio clic diretto: i browser bloccano la lettura dei file di dati da `file://`.

La versione locale esporta la vista in PNG (pulsante *Esporta PNG*) con scala grafica, nord, estensione e attribuzioni.

## Struttura

```
Atlante-Lessinia/
├── app/                  atlante pronto all'uso (interfaccia + dati)
│   ├── index.html        interfaccia (MapLibre GL JS 4.7.1, nessuna API key)
│   ├── matrice.html      tavola a matrice (Canvas 2D)
│   ├── compositore.html  livelli personalizzabili, esportazione PNG + TXT (Canvas 2D)
│   ├── data/             tutti i livelli: GeoJSON, raster, catalogo, fonti
│   └── vendor/           copia locale di MapLibre
├── data/                 livelli di base elaborati (output degli script)
├── raw/                  dati originali scaricati (ISTAT, EEA, TINITALY, OSM, VASA, ortofoto)
├── scripts/              elaborazione dei dati di base (Python)
├── build/                dati tematici (thematic.py, vasa.py) e assemblaggio (make.py)
├── research/             schede delle ricerche; vasa_ricostruzione/ = metodo della VASA
└── src/                  sorgenti delle pagine (index, matrice, compositore)
```

## Aggiungere un dataset

1. Metti il file GeoJSON (WGS84) in `app/data/`.
2. Aggiungi una voce in `app/data/catalogo.json` (gruppo, titolo, file, fonti, stato, periodo, legenda).
3. Se la fonte è nuova, aggiungila a `app/data/fonti.json`.
4. Per uno stile cartografico specifico aggiungi il layer MapLibre in `src/app.js` e riassembla con `build/make.py`.

I dati non sono mai scritti dentro l'interfaccia: coordinate e numeri stanno solo nei file di `data/`.

## Tavola a matrice (`matrice.html`)

Seconda pagina, raggiungibile dal link nell'intestazione dell'atlante. Disegna la Lessinia come griglia di simboli su Canvas 2D: × per il bosco, vuoto per prateria e pascolo, punti per l'arbusteto, trattini per roccia e ghiaione, tratteggio per abitati e cave. Fiumi, torrenti e laghi sono a linea continua. La griglia (lato regolabile da 60 a 400 m) si ricava nel browser dai GeoJSON OSM già presenti in `app/data/`. Una cella prende la classe che ne copre più di metà.

Sorgenti: `src/matrice.html` e `src/matrice.js`. Il codice segue la sequenza `buildGrid` → `transform` → `render`. I futuri cursori (espansione del bosco, quota) andranno in `transform()`, che per ora restituisce la griglia invariata.

## Compositore (`compositore.html`)

Terza pagina, raggiungibile dall'intestazione dell'atlante o dal pulsante *Personalizza ed esporta →*, che apre la stessa inquadratura con gli stessi livelli accesi e lo stesso intervallo di anni.

- **Tutti i livelli mappabili del catalogo** (42), scomposti in 84 elementi dove un livello ha categorie: classi delle coperture OSM, 12 categorie VASA per periodo, tipi di strade e sentieri, categorie di eventi, tipi di ambito.
- **Modifica insieme**: in cima alla lista, una selezione (accesi, aree, linee, punti, oppure «Scegli dalla lista» con caselle tonde e «+ gruppo») e un solo pannello per colore, palette (Contrasto, Terre, Tenui, Grigi, Sfumature del colore scelto: un colore diverso a ogni elemento), opacità, fusione, tecnica e bordo delle aree, spessore e tratto delle linee, forma e dimensione dei punti. «Copia stile» nell'editor di un elemento e «Incolla stile» nel pannello estendono uno stile alla selezione; ci sono anche Stile originale, Accendi e Spegni. Tutto si annulla con *Annulla*.
- **Resa per elemento**: poligoni a campitura, tratteggio, puntinato, solo contorno o foto ritagliata; linee con spessore e tratto; punti con forma e dimensione; opacità e fusione (normale, moltiplica, scolora…) per ogni elemento.
- **Viste salvate**: quante se ne vogliono, ognuna con nome e miniatura; conservano inquadratura, livelli accesi con la loro resa, foglio e opzioni delle superfici. Si aprono (con *Annulla* per tornare indietro), si aggiornano, rinominano, riordinano ed eliminano; *Esporta viste* e *Importa…* le portano in un file `.json` da un browser all'altro.
- **Inquadratura**: trascina e usa la rotella sul foglio; proporzione, larghezza in mm, risoluzione. L'inquadratura non cambia quando cambiano livelli o stili, così esportazioni diverse si sovrappongono esattamente.
- **Superfici**: facoltative sull'immagine, sulle singole tessere e in un riquadro dei totali.
- **Esportazione**: un PNG e un TXT con lo stesso nome. Il TXT riporta inquadratura in WGS84, area inquadrata, per ogni elemento visibile resa, superficie in ha e m² con percentuale dell'inquadratura, lunghezze in km, numero di elementi, una tabella separata da tabulazioni e le fonti.

Il disegno è in Web Mercator come l'atlante; superfici e lunghezze sono corrette per la latitudine e calcolate solo dentro l'inquadratura (ritaglio dei poligoni sul rettangolo). Poligoni sovrapposti dello stesso livello, frequenti in OSM, vengono contati più volte. Lo stato della pagina resta nel browser (`localStorage`).

## Rete stradale completa (gruppo 06)

Strade e piste coprono tutta la rete `highway=*` di OpenStreetMap sull'estensione, dalle autostrade alle strade dei paesi, dalle piste forestali ai sentieri, ai marciapiedi e alle scale:

- `osm_viabilita.geojson`: principali (`motorway` … `secondary`), locali (`tertiary`, `unclassified`, `road`), strade dei paesi (`residential`, `living_street`, `pedestrian`), strade di servizio (`service`: accessi, cortili, parcheggi). I raccordi (`*_link`) hanno la classe della strada e `raccordo: 1`.
- `osm_piste_sentieri.geojson`: piste (`track`), sentieri e mulattiere (`path`, `bridleway`, `via_ferrata`), marciapiedi, scale e ciclabili (`footway`, `steps`, `cycleway`). Non c'è più il taglio sopra i 45,56° di latitudine.
- Esclusi: aree pedonali disegnate come poligoni, strade in progetto o in costruzione, piattaforme.

Aggiornamento: scarica i quattro quadranti da Overpass in `raw/osm_highway_{a,b,c,d}.json` con `[out:json][timeout:240];way["highway"](S,O,N,E);out tags geom;` (a 45.66–45.84 / 10.80–11.07, b 45.66–45.84 / 11.07–11.34, c 45.48–45.66 / 10.80–11.07, d 45.48–45.66 / 11.07–11.34), poi `python3 build/strade.py`. Lo script usa solo la libreria standard e sostituisce la parte `roads` di `scripts/03_osm.py`.

## Corsi d'acqua con forma realistica (gruppo 01)

I corsi d'acqua non sono più linee tutte uguali: ogni tratto ha una larghezza stimata che cresce verso valle, le curve sono ammorbidite e i fiumi che OSM disegna come aree (Adige, canale Biffis, Agno, Chiampo, Alpone, Illasi e altri) compaiono con la loro sagoma reale.

- `build/idro.py` (solo libreria standard) legge `raw/osm_water.json`, ricostruisce la rete orientata (OSM disegna i corsi d'acqua nel verso della corrente) e accumula i km di reticolo a monte di ogni punto. La larghezza è `1 m + 1,4 m × √km`, a classi del 25%, con 25 m minimi per i fiumi. Canali e rogge restano a 4 m e non accumulano, perché sono derivazioni artificiali spesso ad anello. È una **stima cartografica**, non una misura dell'alveo.
- Le linee sono spezzate alle confluenze e ammorbidite con due passate di Chaikin, a estremi fermi. I tratti che scorrono dentro un'area d'acqua disegnata hanno `alveo: 1` e non si disegnano, perché la forma la dà l'area.
- **Atlante**: lo spessore è il maggiore tra la larghezza vera in scala e un minimo leggibile che cresce con la dimensione del corso d'acqua. Da lontano si legge la gerarchia, da vicino il torrente ha la sua larghezza. Gli alvei come aree fanno parte del livello «Idrografia»; la scheda di un tratto riporta larghezza stimata e km di reticolo a monte.
- **Compositore**: nuovo elemento «Alvei di fiumi e torrenti (aree)». Le due voci di linea hanno l'opzione *larghezza reale (si allarga verso valle)*: lo spessore scelto vale per un torrente di 4 m.

Aggiornamento: rigenera `raw/osm_water.json` con la query di `scripts/03_osm.py`, poi `python3 scripts/03_osm.py water` (per le aree) e `python3 build/idro.py`.

## Paesaggio rurale storico · Alti Pascoli (gruppo 07)

Nuovo gruppo di livelli dalla *Valutazione storico ambientale* (VASA, allegato n. 2 del dossier di candidatura degli Alti Pascoli della Lessinia al Registro nazionale dei paesaggi rurali storici):

- **Perimetro degli Alti Pascoli**: ricavato dalla mappa della VASA georiferita sulla Carta della Copertura del Suolo 2012; 10.394 ha contro i 10.377 dichiarati.
- **Uso del suolo VASA · attuale**: in Veneto la CCS 2012 della Regione riclassificata nelle 12 categorie VASA secondo la tabella dell'allegato; ad Ala e Avio digitalizzato dalla mappa. Le correzioni fatte dagli autori sull'ortofoto 2015 non sono pubbliche, per questo rocce e vegetazione rada differiscono dalle tabelle.
- **Uso del suolo VASA · 1954**: digitalizzato dalla mappa 1954 dell'allegato (la fotointerpretazione del volo GAI non è pubblicata). Nell'atlante si vede un periodo alla volta.
- **Boschi al 1954 · Regione Veneto**: la fonte citata dalla VASA per i boschi, solo parte veneta.
- **Pozze d'alpeggio VASA** (attuale e 1954): punti letti dalla mappa, ± 20 m. Le pozze OSM restano nel livello 01.
- **Ortofoto** (gruppo 01): in Veneto l'ortofoto AGEA 2024 a circa 20 cm, caricata dal WMS della Regione (`rv:ortofoto_agea_2024`) alla risoluzione richiesta. Nell'atlante entra dallo zoom 12,5; nel compositore segue l'inquadratura e i dpi dell'esportazione. Il servizio riempie di nero tutto ciò che sta fuori dal Veneto, per questo l'immagine è ritagliata sul confine regionale. Sotto resta l'ortofoto 2015 a circa 10 m (Regione del Veneto e, ad Ala e Avio, Provincia di Trento), che copre il Trentino e fa da riserva se il servizio non risponde. Spenta all'avvio.

Ricostruzione: `python3 build/vasa.py` (richiede `pyproj shapely pillow numpy scipy`) legge `raw/vasa/` e `raw/rv_ortofoto/`, scrive i file in `app/data/` e `data/` e aggiunge le proprie voci a catalogo, fonti e registro. **`build/thematic.py` riscrive `fonti.json` da zero: dopo averlo eseguito, riesegui `build/vasa.py`.** Il metodo di georeferenziazione e digitalizzazione è in `research/vasa_ricostruzione/`.

## Novità della versione 0.2

Aggiornamento del 17 ottobre 2026: **Fototrappole del lupo**, nel gruppo F dei Livelli. 13 schede di località e reti della Lessinia veronese, trentina e vicentina, con 16 link video e 24 fonti. Ricerca per luogo, provincia o autore; filtro per anno delle evidenze; collegamenti tra località e reti. Tutte le posizioni sono dichiaratamente indicative. Le schede non corrispondono a 13 dispositivi distinti e non costituiscono un censimento esaustivo. Le disponibilità video non confermate sono indicate, con rinvio alla pagina fonte. Metodo e limiti in `research/fototrappole_lupo.md`.

Per ricostruire la pagina dopo modifiche a `src/`: `python3 build/make.py`. Lo script usa il CSS locale in `app/vendor/`, aggiorna `app/index.html` e conserva i dati esistenti; non richiede dipendenze Python o Node aggiuntive.

- **Archivio eventi 2012–2026** (`app/data/tema_eventi_archivio.json`, `tema_eventi.geojson`): 186 eventi in sette categorie (osservazioni, riproduzione, mortalità, predazioni, interazioni, prevenzione, decisioni istituzionali), 93 localizzati in mappa al toponimo OSM o al comune. Ogni evento ha data del fatto, luogo, precisione, tipo di evidenza, stato di verifica e fonti con URL.
- **Stati di verifica degli eventi**: accertato, documentato, segnalato, smentito.
- **Predazioni per malga 2012–2024**: 12 malghe localizzate (più Castilverio, non localizzabile) dalla tesi Tabarelli de Fatis (2025), con la serie MUSE–PAT 2013–2022 come confronto per le malghe di Ala.
- **Relazioni tra eventi** (`tema_relazioni.json`): cinque relazioni tematiche e undici collegamenti documentati (storici, geografici, istituzionali). Non rappresentano percorsi di animali.
- **Ambiti diplomatici** (`tema_ambiti_diplomatici.geojson`): dodici ipotesi progettuali (osservazione, rappresentanza, mediazione, negoziazione) costruite sugli eventi e su geometrie reali.
- **Tempo**: modalità Intervallo, Anno singolo e Cumulativo, fino al 2026.
- **Pannello Eventi**: archivio completo con ricerca, anche per gli eventi non localizzabili.
- `research/`: le schede grezze delle quattro ricerche documentali; `build/eventi.py` e `build/ambiti.py` le trasformano nei file dell'atlante.

## Gradi di verifica

Ogni elemento ha un campo `stato`:

- **verificato**: geometria o valore da fonte ufficiale o scientifica identificata;
- **osservazione**: evento datato registrato da monitoraggio o studio;
- **fonte secondaria**: dato riportato dalla stampa (es. parere ISPRA citato);
- **interpretazione** e **ipotesi progettuale**: previsti nel modello dati, non usati come geometrie in questa versione.

## Dataset

| Livello | Fonte | Formato | Anno | Licenza | Limiti |
|---|---|---|---|---|---|
| Confini comunali, provinciali, regionali | ISTAT, confini non generalizzati | Shapefile | 1/1/2026 | CC BY 3.0 IT | Semplificati a 2 m |
| Parco Naturale Regionale della Lessinia | EEA NatDA v24 (dati MASE, EUAP0241) | ArcGIS REST | 2024 | EEA | Da confrontare con la perimetrazione regionale |
| Natura 2000 | EEA Natura 2000 End 2024 | ArcGIS REST | 2024 | EEA | — |
| DTM, curve di livello, ombreggiatura | TINITALY 1.1, INGV (doi:10.13127/tinitaly/1.1) | GeoTIFF 10 m | 2023 | CC BY 4.0 | Curve da griglia 20 m con smoothing |
| Boschi, praterie, idrografia, viabilità, sentieri, toponimi, malghe | OpenStreetMap via Overpass API | JSON | 10/10/2026 | ODbL | Completezza variabile |
| Predazioni per malga (Ala) | MUSE–PAT 2023, Tab. 4–5 | PDF | 2013–2022 | — | Solo malghe trentine a impatto cronico |
| Predazioni per area / comune | Parco Lessinia 2023; MUSE–PAT 2023; Regione Veneto 2020; stampa | PDF / web | 2019–2025 | — | Ripartizione per comune parziale |
| Osservazioni storiche del lupo | Menini 2015; Bombieri et al. 2022 | PDF | 2012 | — | Localizzate al toponimo |
| Branchi per comune | Parco Lessinia 2023 | PDF | 2022 | — | Non sono perimetri di territorio |
| Uso del suolo VASA attuale | Regione del Veneto, CCS 2012 (WFS) + allegato VASA | WFS / PDF | 2012–2015 | IODL 2.0 / — | Correzioni degli autori non pubbliche; Trentino digitalizzato |
| Uso del suolo VASA 1954, perimetro, pozze | Allegato VASA (dossier di candidatura) | PDF | 1954; 2020 | — | Digitalizzati da immagini a 11–17 m/pixel |
| Boschi al 1954 | Regione del Veneto, foreste1954 (WFS) | WFS | 1954 | IODL 2.0 | Solo Veneto |
| Ortofoto 2015 | Regione del Veneto (WMS) e PAT (WMS) | JPEG | 2015 | IODL 2.0 / PAT | Ricampionata a circa 10 m |

Consultazione di tutte le fonti: 10 ottobre 2026. L'elenco completo con URL è in `app/data/fonti.json` e nel pannello *Fonti* dell'atlante.

## Dati non reperiti

- Perimetri delle superfici di pascolo delle singole malghe (Piano malghe PAT; Regione Veneto / Comuni).
- Coordinate dei singoli eventi di predazione (non pubbliche).
- Serie annuale delle predazioni per comune nella Lessinia veronese (disponibile solo il 2022, parziale).
- Testo integrale della tesi Tabarelli de Fatis (UniPD 2024), che contiene la mappatura 2012–2024 per malga.
- Perimetrazione ufficiale del Parco dal geoportale della Regione Veneto (download dietro login).
- Territori dei branchi, corridoi, spostamenti: non pubblicati, non rappresentati.
- Tane e siti riproduttivi: esclusi per tutela della specie.

## Verifiche da fare prima di un uso pubblico

- Confrontare il perimetro del Parco EEA con la cartografia della L.R. 12/1990 e successive modifiche (2016).
- Controllare in QGIS le geometrie OSM dei boschi e delle praterie nell'Alta Lessinia.
- Chiedere a MUSE/PAT e al Parco i dati 2023–2025 per malga e per comune.
