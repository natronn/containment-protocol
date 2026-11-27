# AGENTS.md — Pokyny pro AI agenta (Containment Protocol)

Tento soubor slouží jako předávací dokumentace pro pokračování vývoje na jiném PC.

## 1. O projektu
**Containment Protocol** je webová 3D taktická hra (Three.js + TypeScript + Vite) inspirovaná hrou **Zombies Aren't Real** (`Steam app/5185890`), zasazená do českého vizuálního stylu **ORBITÁLNÍ DISPEČINK** s přepínáním kamerových režimů (**TERMOVIZE / STANDARD / HUSTOTA**).

## 2. Klíčové preference uživatele (DODRŽOVAT!)
- **Jazyk:** Komunikuj s uživatelem **česky** a udržuj veškeré texty ve hře v **češtině**.
- **Žádná šachovnicová města:** Uživatel vyžaduje realistická, nepravidelná města (vnitrobloky, zakřivené ulice, řeka s ostrovy a mosty — viz předbalená reálná Praha v `public/maps/prague.json`).
- **Žádné rastrové mapy s popisky ani rozmazané heatmapy:** Svět je čistá stylizovaná vektorová 3D geometrie + tisíce ostrých zářících teček davu (`THREE.Points`) proudících výhradně po ulicích a mostech.
- **Vizuální styl Orbitálního dispečinku:**
  - `TERMOVIZE •` (výchozí): půlnoční indigová 3D zástavba, `UnrealBloomPass`, aditivně zářící zlatobílí civilisté (`37°C`), žhavě karmínoví nakažení (`41°C`), fialoví plavci, azurové kruhy evakuace.
  - `STANDARD`: ostrý vektorový vzhled *Zombies Aren't Real* (teplé šedé budovy se stíny, zelené parky, modrá řeka, bílí civilisté, neonově zelení zombíci, kruhový Fog of War).
  - `HUSTOTA`: analytický azurovo-červený pohled.

## 3. Architektura projektu
- `public/maps/prague.json` — Předbalená **100 % reálná OSM vektorová Praha** (745 KB: 2 171 budov včetně vnitrobloků, 757 ulic/mostů, 169 parků, 17 vodních polygonů Vltavy s ostrovy).
- `src/types.ts` — Veškeré datové typy, `TOOL_SPECS`, `CITY_PRESETS`, pasivní upgrady a HUD snapshot.
- `src/map/vectorCityLoader.ts` — Načítá předbalené mapy (`./maps/*.json`), `IndexedDB` cache, Overpass API (včetně multipolygonů s dírami) a organický evropský fallback.
- `src/game/streetGrid.ts` — Navigační mřížka (buňka 4 m): rasterizace vody s ostrovy, mostů (průchozí nad vodou), 3D budov s vnitrobloky, zdí, bran, DDA Line of Sight a BFS flow-field k Safe budovám, Hold zónám a Vysílačům.
- `src/game/gameEngine.ts` — Simulace až **7 000 agentů** v plochých `TypedArray` (60 FPS):
  - **Garrison budov (`[1]`)** — kliknutím na 3D budovu ji obsadíš (zmodrá a střílí z oken), dynamická cena podle plochy budovy.
  - **Azurové perimetrové zdi (`[2]`)** tažením myši + **Žluté interaktivní brány (`[3]`)** (kliknutím otevřít/uzamknout).
  - **Crowd Engineering:** Směrové **Evakuační koridory (`[4]`)** tažením, **Vysílače (`[5]`)**, **HOLD zóny (`[6]`)** a **Domobrana / Call to Arms (`[F]`)**.
  - **Jednotky & Munice:** Věž (`[7]`), Minomet (`[8]`), Zápalný minomet (`[9]`), Houfnice (`[0]`), **APC (`[R]`)** (samo jezdí přebíjet do Safe zóny), **Tank (`[T]`)**, **Říční dělový člun (`[B]`)** (umísťuje se přímo na Vltavu!), **Plynová bomba (`[Q]`)** (omráčení), **Nálet (`[E]`)**.
  - **Systém munice & přebíjení:** Jednotky uvnitř Safe zóny mají `∞` munici, jinak omezený počet zásobníků.
  - **Plavci (Swimmers):** Od 2. sektoru část zombíků přeplave řeku mimo mosty.
  - **Loadout (`Tab`) s Respecem:** Odemknutí techniky + 3 pasivní vylepšení + bezplatné přerozdělení bodů.
- `src/render/worldRenderer.ts` — Three.js scéna, `EffectComposer` + `UnrealBloomPass`, 3 kamerové režimy, extrudované 3D budovy s `Shape.holes`, projekce plovoucích cenovek `$XX` nad budovami, RTS kamera.
- `src/game/soundEngine.ts` — Procedurální Web Audio syntetizátor.
- `src/main.ts`, `index.html`, `src/style.css` — Český Orbitální dispečink HUD, Inspektor jednotek s municí (vlevo pod hlavičkou), `ZÁZNAM KOMUNIKACE`, `VÝBAVA (Tab)`.

## 4. Vývoj a ověřování
```bash
npm install
npm run dev       # http://localhost:5174 (na Windows PowerShell případně npm.cmd)
npm run build     # tsc && vite build — před každým commitem musí projít bez chyb
```
Po každé větší změně vždy spusť `npm run build` a ověř hru v prohlížeči bez konzolových chyb.

## 5. Doporučené další kroky (Backlog)
1. **Předbalit další reálná města** (`tokyo.json`, `brno.json`, `london.json`, `manhattan.json`, `paris.json`) pomocí oficiálního OSM API (`https://api.openstreetmap.org/api/0.6/map.json?bbox=...` po 2×2 dlaždicích — je výrazně spolehlivější než přetížený Overpass).
2. **Uzavřené polygonové Safe Zóny:** Automatická detekce uzavřené plochy ohraničené azurovými zdmi/branami (jednotky uvnitř získají `∞` munici).
3. **Ukládání postupu kampaně** (`localStorage`) a tlačítko ztlumení zvuku přímo v HUDu.
4. **Další taktické jednotky:** Průzkumný/útočný dron, odstřelovači na střechách, vrtulníková letka.
