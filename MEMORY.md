# Project Memory

> Memoria persistente specifica di questo repository. Non salvare credenziali, segreti o note temporanee. Aggiorna le voci esistenti senza duplicarle.

_Ultimo aggiornamento: 2026-12-18_

## Contesto del Progetto
- Repository pubblico `provascripts/Melo-Bench-Gemini-4-Neon-Effort-High`: simulazione interattiva di un melo governata dalla fisica, pubblicata tramite GitHub Pages dal branch `main` (cartella radice `/`).
- Stack senza build step: HTML5, Vanilla CSS, ES Modules JavaScript su Canvas 2D + Web Audio API procedurale.

## Decisioni
- **[2026-12-18] Solver fisico XPBD articolato**: adottato un solver XPBD con 12 substep/frame, vincoli assiali inestensibili e vincoli angolari accoppiati che conservano momento lineare e angolare, con rigidezza $k_\theta \propto r^{3.12}$ e accoppiamento bidirezionale simultaneo per i piccioli delle mele.
- **[2026-12-18] Pubblicazione diretta GitHub Pages da `main` senza workflows**: rispetta il vincolo dell'utente di non usare subagent né workflows, garantendo caricamento immediato di `index.html`.

## Correzioni
- **[2026-12-18] Filtraggio accelerazione e tensione indipendente dai substep**: evitare derivate grezze `(vx - prevVx)/dtSub` per il distacco di mele e foglie; usare filtri passa-basso esponenziali con costante di tempo fisica (`~36-55 ms`) così gli urti generano distacchi progressivi e realistici.
- **[2026-12-18] Giunti corteccia Canvas 2D**: disegnare i segmenti rastremati come trapezio chiuso più cerchi pieni ai nodi invece di archi nello stesso path per evitare buchi da auto-intersezione ai giunti.

## Errori Risolti
- **[2026-12-18] Buchi circolari sui giunti del tronco**: l'inversione dell'orientamento degli archi in `_drawTreeWood` causava auto-intersezione del path → risolto separando il trapezio rastremato dai cerchi pieni ai nodi (`js/renderer.js`).

## Conoscenze Riutilizzabili
- Scala del mondo fisico: `1200 × 760` unità logiche (`100 unità = 1 metro`, gravità default `981 u/s²`).
- Handle di ispezione runtime disponibile in `window.__SIM__` per test e verifiche fisiche.
