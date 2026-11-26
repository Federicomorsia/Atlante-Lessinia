# Ricostruzione della VASA degli Alti Pascoli

Script usati per ricavare i livelli del gruppo 07 dall'allegato n. 2 (Valutazione storico ambientale) del dossier di candidatura. Sono conservati come documentazione del metodo: i percorsi al loro interno puntano alla cartella di lavoro originale. I risultati in EPSG:32632 stanno in `raw/vasa/`; `build/vasa.py` li porta nell'atlante.

1. `extract.py` estrae testo e immagini dalle pagine del PDF (PyMuPDF).
2. `raster.py`, `match.py`, `refine.py` georiferiscono la mappa attuale (p. 6) confrontando bosco e pascolo con la Carta della Copertura del Suolo 2012 della Regione del Veneto (WFS `rv:c0506121_ccs2012s`): corrispondenza 86%, scala 17,24 m/pixel. L'ortofoto 2015 dello sfondo coincide con quella del WMS regionale.
3. `perim2.py` ricava il perimetro dalla linea gialla della mappa, lungo la mezzeria del tratto: 10.394 ha contro 10.377 dichiarati.
4. `geo6.py` aggancia la mappa 1954 (p. 7) alla prima attraverso il perimetro (corrispondenza 98%, 11,1 m/pixel).
5. `build.py` riclassifica i codici CCS 2012 nelle 12 categorie VASA (la tabella di p. 4, verificata incrociando i colori della mappa con i codici: per esempio 98% di "Pascoli di pertinenza della malga" → Prati e pascoli), ritaglia sul perimetro e sul confine regionale, e vettorializza dai colori della legenda la parte trentina e tutto il 1954.
6. `pozze.py` legge le pozze come puntini isolati nel pascolo (167 attuali, 195 nel 1954).
7. `export.py` scrive i GeoJSON in EPSG:32632.

Limiti: le correzioni degli autori sull'ortofoto 2015 non sono pubbliche; i confini digitalizzati hanno un'incertezza di circa 15–20 m; le tabelle dell'allegato contengono alcune incongruenze (la legenda sotto la mappa attuale riporta i valori del 1954; righe sfalsate nella tabella dell'indice storico).
