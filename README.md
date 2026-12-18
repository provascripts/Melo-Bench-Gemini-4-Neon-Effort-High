# Melo — Simulazione Fisica Interattiva

Simulazione interattiva in tempo reale di un melo (*Malus domestica*) governata dalla fisica: gravità, massa, inerzia, elasticità del legno, smorzamento interno, collisioni e carico dinamico degli animali.

🔗 **Demo pubblica (GitHub Pages):** https://provascripts.github.io/Melo-Bench-Gemini-4-Neon-Effort-High/

---

## Modello Fisico

- **Albero elastico articolato (XPBD):** ogni segmento di tronco, branca primaria, ramo secondario e rametto ha una massa reale calcolata dal volume del legno e una rigidezza flessionale scalata sul raggio ($k_\theta \propto r^{3.12}$, ispirata alla teoria della trave di Eulero-Bernoulli).
- **Propagazione bidirezionale degli impulsi:** vincoli assiali inestensibili e vincoli angolari accoppiati che conservano quantità di moto lineare e angolare propagano scosse, flessioni e onde d'urto sia dal tronco verso la chioma sia dai rami esterni verso il tronco.
- **Mele accoppiate tramite picciolo:** ogni mela è simulata come massa pendolare legata al ramo da un vincolo di picciolo bidirezionale. Il distacco avviene quando la tensione o la fatica cumulata superano la resistenza del picciolo (variabile con la maturazione), provocando il rimbalzo elastico verso l'alto del ramo liberato e la caduta della mela con collisioni contro rami, altre mele (reazioni a catena) e terreno collinare.
- **Foglie aerodinamiche:** centinaia di foglie individuali oscillano con il vento e l'accelerazione locale dei rami, si staccano agli urti o alle raffiche e planano con resistenza anisotropa e portanza oscillante.
- **Animali fisicamente accoppiati:** Pettirosso (0.3 kg), Scoiattolo (1.3 kg), Corvo (1.9 kg) e Gatto (5.4 kg) atterrano trasferendo il loro impulso di caduta al ramo, camminano spostando il baricentro e flettendo progressivamente i rami, spiccano salti con reazione uguale e contraria (3ª legge di Newton) e reagiscono agli urti improvvisi.
- **Proiettili e collisioni:** Sasso, Palla elastica ($e = 0.85$), Ceppo pesante e Raffica di pigne con collisioni capsula-cerchio e trasferimento realistico di impulso al legno, alle mele e al fogliame.
- **Audio procedurale:** foley sintetizzato in tempo reale tramite Web Audio API (fruscio delle foglie proporzionale al moto della chioma, colpi sul legno, scricchiolii sotto sforzo, schiocco dei piccioli, rimbalzi sull'erba e cinguettii).

## Comandi Principali

- **Scuoti (`1`):** afferra e trascina tronco o rami direttamente col mouse/touch; premi `Spazio` o **Scossa** per una scossa rapida al tronco.
- **Lancia (`2`):** trascina all'indietro come una fionda (con anteprima della traiettoria balistica) o clicca per lanciare oggetti contro il melo.
- **Vento (`3`):** trascina nell'aria per generare raffiche localizzate; premi `G` o **Raffica** per una folata trasversale.
- **Animali (`4`):** clicca una specie o un ramo per inviare Pettirosso, Corvo, Scoiattolo o Gatto.
- **Ispezione Fisica (`X`):** visualizza in tempo reale la mappa di sforzo flessionale del legno, i vettori di velocità, i carichi gravitazionali degli animali in Newton e la tensione sui piccioli.
- **Pausa (`P`), Rallentatore (`1× / 0.5× / 0.25×`), Fotogramma singolo e Parametri Fisici:** controlla gravità, rigidezza del legno, smorzamento, tenuta dei piccioli e vento ambientale.

## Struttura del Progetto

- `index.html` — Struttura semantica e controlli interattivi
- `styles.css` — Stile botanico responsive
- `js/math.js` — Geometria 2D, heightmap del prato e campo del vento
- `js/tree.js` — Generazione procedurale del melo e solver XPBD delle travi elastiche
- `js/entities.js` — Mele accoppiate, foglie aerodinamiche, proiettili e particelle
- `js/animals.js` — Comportamento e accoppiamento fisico della fauna
- `js/renderer.js` — Renderer Canvas 2D e modalità Ispezione Fisica
- `js/audio.js` — Sintetizzatore foley Web Audio API
- `js/main.js` — Loop fisico a passo fisso (12 substep/frame), input e telemetria
