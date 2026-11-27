# CONTAINMENT PROTOCOL — Orbitální dispečink

Taktická 3D hra inspirovaná *Zombies Aren't Real* s reálnou vektorovou mapou Prahy (2 171 budov, Vltava s ostrovy a mosty), přepínačem režimů **TERMOVIZE / STANDARD / HUSTOTA**, WebGL Bloomem, davovou simulací (7 000 agentů) a kompletní českou lokalizací.

## Rychlé spuštění na druhém PC

### Požadavky
- [Node.js](https://nodejs.org/) (v18+ nebo novější)
- Git

### 1. Naklonování repozitáře
```bash
git clone https://github.com/natronn/containment-protocol.git
cd containment-protocol
```

### 2. Instalace závislostí
```bash
npm install
```
*(Na Windows PowerShell, pokud je zakázané spouštění `.ps1` skriptů, použij `npm.cmd install`.)*

### 3. Spuštění vývojového serveru
```bash
npm run dev
```
*(Nebo `npm.cmd run dev` na Windows.)*

Hra poběží na **`http://localhost:5174`**.

### 4. Produkční build
```bash
npm run build
```

## Ovládání ve hře
- **Pohyb kamery:** `WASD` / šipky nebo tažení myší
- **Zoom:** Kolečko myši
- **Rotace kamery:** `Z` / `C`
- **Výbava & Respec:** `Tab`
- **Pauza:** `Mezerník`
- **Zrušit nástroj:** `ESC` nebo pravé tlačítko myši
- **Nástroje:** `[1]` Garrison, `[2]` Barikáda (tažením), `[3]` Brána (kliknutím otevřít/zavřít), `[4]` Evakuační koridor (tažením), `[5]` Vysílač, `[6]` Hold zóna, `[7]` Věž, `[8]` Minomet, `[9]` Zápalný minomet, `[0]` Houfnice, `[R]` APC, `[T]` Tank, `[B]` Říční dělový člun (na Vltavu), `[Q]` Plynová bomba, `[F]` Domobrana (Call to Arms), `[E]` Nálet
