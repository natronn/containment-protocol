import './style.css';
import { GameEngine } from './game/gameEngine';
import { SoundEngine } from './game/soundEngine';
import { geocodeCity, loadVectorCity } from './map/vectorCityLoader';
import { VisionMode, WorldRenderer } from './render/worldRenderer';
import { CITY_PRESETS, PassiveUpgrades, TOOL_SPECS, ToolId, UnitKind, VectorCityMap } from './types';

const sound = new SoundEngine();
const container = document.getElementById('canvas-container')!;
const renderer = new WorldRenderer(container);

let engine: GameEngine | null = null;
let currentCityData: VectorCityMap | null = null;
let activeTool: ToolId = 'none';

const CZ_TOOLS: Record<Exclude<ToolId, 'none'>, { label: string; glyph: string }> = {
  garrison: { label: 'GARRISON', glyph: '▣' },
  wall: { label: 'BARIKÁDA', glyph: '═' },
  gate: { label: 'BRÁNA', glyph: '╬' },
  corridor: { label: 'KORIDOR', glyph: '»' },
  broadcast: { label: 'VYSÍLAČ', glyph: '◉' },
  hold: { label: 'HOLD', glyph: '◎' },
  turret: { label: 'VĚŽ', glyph: '▲' },
  mortar: { label: 'MINOMET', glyph: '◈' },
  fire_mortar: { label: 'ZÁP. MIN.', glyph: '✹' },
  howitzer: { label: 'HOUFNICE', glyph: '✦' },
  apc: { label: 'APC', glyph: '⬡' },
  tank: { label: 'TANK', glyph: '⬢' },
  battleship: { label: 'ŘÍČNÍ LOĎ', glyph: '⚓' },
  gas_bomb: { label: 'PLYN', glyph: '☢' },
  call_to_arms: { label: 'DOMOBR.', glyph: '⚑' },
  airstrike: { label: 'NÁLET', glyph: '✈' },
};

const UNIT_NAMES: Record<UnitKind, string> = {
  garrison: 'Garrison',
  turret: 'Automatická věž',
  mortar: 'Minomet',
  fire_mortar: 'Zápalný minomet',
  howitzer: 'Houfnice',
  apc: 'Obrněné APC',
  tank: 'Těžký Tank',
  battleship: 'Říční dělový člun',
  militia: 'Domobrana',
};

// DOM refs
const orbitalBrand = document.getElementById('orbital-brand')!;
const orbCityName = document.getElementById('orb-city-name')!;
const liveDot = document.getElementById('live-dot')!;
const orbStatLabel = document.getElementById('orb-stat-label')!;
const visionBar = document.getElementById('vision-bar')!;
const missionStrip = document.getElementById('mission-strip')!;
const telemetryBox = document.getElementById('telemetry-box')!;
const telCiv = document.getElementById('tel-civ')!;
const telInf = document.getElementById('tel-inf')!;
const telEvac = document.getElementById('tel-evac')!;
const telBudget = document.getElementById('tel-budget')!;

const unitInspector = document.getElementById('unit-inspector')!;
const uiName = document.getElementById('ui-name')!;
const uiTag = document.getElementById('ui-tag')!;
const uiDmg = document.getElementById('ui-dmg')!;
const uiRate = document.getElementById('ui-rate')!;
const uiRange = document.getElementById('ui-range')!;
const uiAmmo = document.getElementById('ui-ammo')!;
const uiReloads = document.getElementById('ui-reloads')!;
const uiHp = document.getElementById('ui-hp')!;
const uiKills = document.getElementById('ui-kills')!;
const uiMoveHint = document.getElementById('ui-move-hint')!;

const satScale = document.getElementById('sat-scale')!;
const satZoom = document.getElementById('sat-zoom')!;
const satLevel = document.getElementById('sat-level')!;
const commLog = document.getElementById('comm-log')!;
const commEntries = document.getElementById('comm-entries')!;
const bottomDock = document.getElementById('bottom-dock')!;
const actionPrompt = document.getElementById('action-prompt')!;
const toolBar = document.getElementById('tool-bar')!;
const bottomRightActions = document.getElementById('bottom-right-actions')!;
const priceTagsLayer = document.getElementById('price-tags-layer')!;
const cursorPill = document.getElementById('cursor-pill')!;

const coordLat = document.getElementById('coord-lat')!;
const coordLon = document.getElementById('coord-lon')!;

const btnStartOutbreak = document.getElementById('btn-start-outbreak')!;
const btnResetSim = document.getElementById('btn-reset-sim')!;
const speedGroup = document.getElementById('speed-group')!;
const btnLoadout = document.getElementById('btn-loadout')!;
const btnMenu = document.getElementById('btn-menu')!;
const menuOverlay = document.getElementById('menu-overlay')!;
const loadoutOverlay = document.getElementById('loadout-overlay')!;
const loadingOverlay = document.getElementById('loading-overlay')!;
const gameoverOverlay = document.getElementById('gameover-overlay')!;
const loadingTitle = document.getElementById('loading-title')!;
const loadingSub = document.getElementById('loading-sub')!;
const citySearchInput = document.getElementById('city-search-input') as HTMLInputElement;
const btnCitySearch = document.getElementById('btn-city-search')!;

const toolButtons = new Map<ToolId, HTMLButtonElement>();

function logComm(msg: string, tone: 'info' | 'warn' | 'danger' | 'success' = 'info') {
  const now = new Date();
  const ts = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(
    now.getSeconds()
  ).padStart(2, '0')}`;
  const div = document.createElement('div');
  div.className = `comm-item ${tone}`;
  div.innerHTML = `<span class="ct">${ts}</span> — <span class="cm">${msg}</span>`;
  commEntries.prepend(div);
  while (commEntries.childElementCount > 6) commEntries.lastElementChild?.remove();
}

function setTool(tool: ToolId) {
  if (tool !== 'none' && engine && !engine.unlockedTools.has(tool)) {
    openLoadout();
    return;
  }
  activeTool = activeTool === tool ? 'none' : tool;
  renderer.activeTool = activeTool;
  renderer.dragStart = null;

  for (const [id, btn] of toolButtons) {
    btn.classList.toggle('active', id === activeTool);
  }

  if (activeTool === 'none') {
    actionPrompt.classList.add('hidden');
    cursorPill.classList.add('hidden');
    priceTagsLayer.innerHTML = '';
  } else {
    actionPrompt.textContent = TOOL_SPECS[activeTool].shortDesc;
    actionPrompt.classList.remove('hidden');
    cursorPill.classList.remove('hidden');
  }
}

function buildCityPresets() {
  const grid = document.getElementById('city-preset-grid')!;
  grid.innerHTML = '';
  for (const p of CITY_PRESETS) {
    const btn = document.createElement('button');
    btn.className = 'city-card';
    btn.innerHTML = `
      <div class="cc-badge">${p.badge}</div>
      <div class="cc-name">${p.name}</div>
      <div class="cc-desc">${p.description}</div>
    `;
    btn.addEventListener('click', () => startCity(p.name, p.lat, p.lon, p.bundledMap));
    grid.appendChild(btn);
  }
}

function buildToolBar() {
  toolBar.innerHTML = '';
  toolButtons.clear();
  const order: Array<Exclude<ToolId, 'none'>> = [
    'garrison',
    'wall',
    'gate',
    'corridor',
    'broadcast',
    'hold',
    'turret',
    'mortar',
    'fire_mortar',
    'howitzer',
    'apc',
    'tank',
    'battleship',
    'gas_bomb',
    'call_to_arms',
    'airstrike',
  ];
  for (const id of order) {
    const spec = TOOL_SPECS[id];
    const cz = CZ_TOOLS[id];
    const btn = document.createElement('button');
    btn.className = 'tool-btn';
    btn.title = `${spec.name} [${spec.hotkey}] — ${spec.shortDesc}`;
    btn.innerHTML = `
      <span class="tb-key">[${spec.hotkey}]</span>
      <span class="tb-glyph">${cz.glyph}</span>
      <span class="tb-name">${cz.label}</span>
      <span class="tb-cost">${id === 'garrison' ? '$25+' : `$${spec.cost}`}</span>
      <span class="tb-cd hidden"></span>
    `;
    btn.addEventListener('click', () => setTool(id));
    toolBar.appendChild(btn);
    toolButtons.set(id, btn);
  }
}

function openLoadout() {
  if (!engine) return;
  document.getElementById('loadout-sp')!.textContent = `BODY DOVEDNOSTÍ: ${engine.skillPoints}`;

  const grid = document.getElementById('loadout-grid')!;
  grid.innerHTML = '';
  const unlockables: Array<Exclude<ToolId, 'none'>> = [
    'gas_bomb',
    'fire_mortar',
    'apc',
    'howitzer',
    'tank',
    'battleship',
  ];
  for (const id of unlockables) {
    const spec = TOOL_SPECS[id];
    const cz = CZ_TOOLS[id];
    const owned = engine.unlockedTools.has(id);
    const card = document.createElement('div');
    card.className = `lo-card ${owned ? 'owned' : ''}`;
    card.innerHTML = `
      <div class="lo-name">${cz.glyph} ${spec.name} [${spec.hotkey}]</div>
      <div class="lo-desc">${spec.shortDesc}</div>
      <button class="orb-action-btn ${owned ? '' : 'btn-cyan'}">${
        owned ? 'ODEMČENO' : `ODEMKNOUT (${spec.unlockCost ?? 1} BOD)`
      }</button>
    `;
    if (!owned) {
      card.querySelector('button')!.addEventListener('click', () => {
        if (engine?.unlockToolInLoadout(id)) {
          logComm(`VÝBAVA ODEMČENA: ${spec.name}`, 'success');
          openLoadout();
        }
      });
    }
    grid.appendChild(card);
  }

  const upgGrid = document.getElementById('upgrades-grid')!;
  upgGrid.innerHTML = '';
  const upgDefs: Array<{ key: keyof PassiveUpgrades; title: string; desc: string }> = [
    { key: 'garrisonRange', title: 'Optika Garrisonu', desc: '+15 % dostřel všech obsazených budov' },
    { key: 'wallArmor', title: 'Železobetonové zdi', desc: '+30 % výdrž barikád a bran' },
    { key: 'gasDuration', title: 'Koncentrovaný plyn', desc: '+3 s delší omráčení Plynové bomby' },
  ];
  for (const u of upgDefs) {
    const lvl = engine.upgrades[u.key];
    const card = document.createElement('div');
    card.className = `lo-card ${lvl > 0 ? 'owned' : ''}`;
    card.innerHTML = `
      <div class="lo-name">${u.title} (${lvl}/3)</div>
      <div class="lo-desc">${u.desc}</div>
      <button class="orb-action-btn ${lvl >= 3 ? '' : 'btn-cyan'}">${lvl >= 3 ? 'MAX' : 'VYLEPŠIT (1 BOD)'}</button>
    `;
    if (lvl < 3) {
      card.querySelector('button')!.addEventListener('click', () => {
        if (engine?.buyPassiveUpgrade(u.key)) openLoadout();
      });
    }
    upgGrid.appendChild(card);
  }

  loadoutOverlay.classList.remove('hidden');
}

async function startCity(name: string, lat: number, lon: number, bundledMap?: string) {
  menuOverlay.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  loadingOverlay.classList.remove('hidden');
  loadingTitle.textContent = `NAVAZUJI SAT-LINK: ${name}`;
  loadingSub.textContent = 'Načítám reálnou vektorovou 3D geometrii budov, ostrovů a mostů...';

  coordLat.textContent = `${lat.toFixed(4)}°N`;
  coordLon.textContent = `${lon.toFixed(4)}°E`;

  const cityData = await loadVectorCity(name, lat, lon, 380, bundledMap, (s) => (loadingSub.textContent = s));
  currentCityData = cityData;
  launchLevel(cityData, 1, 2, 2);
  loadingOverlay.classList.add('hidden');
}

function launchLevel(
  cityData: VectorCityMap,
  level: number,
  sp: number,
  totalSp: number,
  unlocked?: Set<ToolId>,
  upgrades?: PassiveUpgrades
) {
  setTool('none');
  engine = new GameEngine(cityData, sound, level, sp, totalSp, unlocked, upgrades);
  engine.onToast = (m, t) => logComm(m, t);
  engine.onBuildingsChanged = () => engine && renderer.syncBuildingColors(engine.city);
  engine.onMapEntitiesChanged = () => engine && renderer.syncMapEntities(engine);
  engine.onLevelEnded = (won) => showLevelEnd(won);

  renderer.loadVectorCity(engine.city);
  renderer.syncBuildingColors(engine.city);
  renderer.syncMapEntities(engine);

  orbCityName.textContent = cityData.name;
  commEntries.innerHTML = '';
  logComm(
    cityData.isProcedural
      ? `SAT-LINK: ${cityData.name} (organická záloha) — SEKTOR ${level}/6.`
      : `SAT-LINK: ${cityData.name} (REÁLNÁ OSM GEOMETRIE: ${cityData.buildings.length} budov).`,
    'success'
  );
  logComm('Obsaď budovy [1], táhni koridory [4] k evakuaci, nebo zdi [2] přes mosty.', 'info');

  orbitalBrand.classList.remove('hidden');
  visionBar.classList.remove('hidden');
  telemetryBox.classList.remove('hidden');
  satScale.classList.remove('hidden');
  commLog.classList.remove('hidden');
  bottomDock.classList.remove('hidden');
  bottomRightActions.classList.remove('hidden');
  gameoverOverlay.classList.add('hidden');
  btnStartOutbreak.classList.remove('hidden');

  setTool('garrison');
}

function showLevelEnd(won: boolean) {
  if (!engine) return;
  setTool('none');
  const s = engine.getHudSnapshot();
  document.getElementById('go-title')!.textContent = won ? `SEKTOR ${s.level} ZAJIŠTĚN` : 'SEKTOR PROLOMEN';
  document.getElementById('go-subtitle')!.textContent = won
    ? `Evakuováno ${s.civiliansSafePct} % civilistů (cíl ${s.needSafePct} %). Získal jsi +1 bod do VÝBAVY (Tab).`
    : `Evakuováno pouze ${s.civiliansSafePct} % (cíl ${s.needSafePct} %). Zkus přerozdělit body v Loadoutu!`;
  document.getElementById('btn-next-level')!.classList.toggle('hidden', !won || s.level >= s.maxLevel);
  gameoverOverlay.classList.remove('hidden');
}

// Renderer hooks
renderer.onWorldClick = (x, z) => {
  if (!engine) return;
  if (activeTool === 'none') {
    engine.selectOrToggleAt(x, z);
    return;
  }
  if (activeTool === 'garrison') {
    if (engine.garrisonBuildingAt(x, z)) logComm('GARRISON BUDOVY AKTIVOVÁN.', 'success');
    return;
  }
  if (activeTool === 'gate') {
    if (engine.placeGate(x, z)) logComm('TAKTICKÁ BRÁNA POSTAVENA.', 'info');
    return;
  }
  if (activeTool === 'broadcast') {
    engine.placeBroadcast(x, z);
    return;
  }
  if (activeTool === 'hold') {
    if (engine.placeHoldZone(x, z)) logComm('HOLD ZÓNA AKTIVNÍ.', 'success');
    return;
  }
  if (activeTool === 'gas_bomb') {
    if (engine.deployGasBomb(x, z)) setTool('none');
    return;
  }
  if (activeTool === 'call_to_arms') {
    if (engine.deployCallToArms(x, z)) setTool('none');
    return;
  }
  if (activeTool === 'airstrike') {
    if (engine.callAirstrike(x, z)) {
      logComm('KOBERCOVÝ NÁLET NA CESTĚ!', 'danger');
      setTool('none');
    }
    return;
  }
  if (
    activeTool === 'turret' ||
    activeTool === 'mortar' ||
    activeTool === 'fire_mortar' ||
    activeTool === 'howitzer' ||
    activeTool === 'apc' ||
    activeTool === 'tank' ||
    activeTool === 'battleship'
  ) {
    if (engine.placeUnit(activeTool, x, z)) logComm(`NASAZENA JEDNOTKA: ${TOOL_SPECS[activeTool].name}`, 'info');
  }
};

renderer.onDragComplete = (tool, x1, z1, x2, z2) => {
  if (!engine) return;
  if (tool === 'wall' && engine.placeWall(x1, z1, x2, z2)) {
    logComm('PERIMETROVÁ BARIKÁDA VYBUDOVÁNA.', 'info');
  } else if (tool === 'corridor') {
    engine.placeCorridor(x1, z1, x2, z2);
  }
};

renderer.onRightClickWorld = (x, z) => {
  engine?.commandMoveSelectedUnit(x, z);
};

renderer.onRightClickCancel = () => setTool('none');

// Vision Mode Switcher
document.querySelectorAll<HTMLButtonElement>('.vis-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.mode as VisionMode;
    renderer.setVisionMode(mode);
    document.querySelectorAll('.vis-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    satScale.style.opacity = mode === 'thermal' ? '1' : '0.45';
    logComm(`ZOBRAZENÍ: ${btn.textContent?.replace('•', '').trim()}`, 'info');
  });
});

btnStartOutbreak.addEventListener('click', () => {
  if (!engine) return;
  engine.startOutbreak();
  btnStartOutbreak.classList.add('hidden');
});

btnResetSim.addEventListener('click', () => {
  if (engine && currentCityData) {
    launchLevel(
      currentCityData,
      engine.level,
      engine.skillPoints,
      engine.totalSkillPointsEarned,
      engine.unlockedTools,
      engine.upgrades
    );
  }
});

speedGroup.querySelectorAll<HTMLButtonElement>('.spd-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!engine) return;
    engine.speed = Number(btn.dataset.speed);
    speedGroup.querySelectorAll('.spd-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
  });
});

btnLoadout.addEventListener('click', openLoadout);
document.getElementById('btn-close-loadout')!.addEventListener('click', () => loadoutOverlay.classList.add('hidden'));
document.getElementById('btn-respec')!.addEventListener('click', () => {
  engine?.respecLoadout();
  openLoadout();
});
btnMenu.addEventListener('click', () => {
  setTool('none');
  menuOverlay.classList.remove('hidden');
});

document.getElementById('btn-next-level')!.addEventListener('click', () => {
  if (engine && currentCityData) {
    launchLevel(
      currentCityData,
      engine.level + 1,
      engine.skillPoints,
      engine.totalSkillPointsEarned,
      engine.unlockedTools,
      engine.upgrades
    );
  }
});
document.getElementById('btn-retry-level')!.addEventListener('click', () => {
  if (engine && currentCityData) {
    launchLevel(
      currentCityData,
      engine.level,
      engine.skillPoints,
      engine.totalSkillPointsEarned,
      engine.unlockedTools,
      engine.upgrades
    );
  }
});
document.getElementById('btn-new-city')!.addEventListener('click', () => {
  gameoverOverlay.classList.add('hidden');
  menuOverlay.classList.remove('hidden');
});

async function handleSearch() {
  const q = citySearchInput.value.trim();
  if (!q) return;
  btnCitySearch.textContent = '[ HLEDÁM... ]';
  const res = await geocodeCity(q);
  btnCitySearch.textContent = '[ NAČÍST Z OSM ]';
  if (!res) {
    logComm(`Město „${q}“ nenalezeno.`, 'warn');
    return;
  }
  startCity(res.name, res.lat, res.lon);
}
btnCitySearch.addEventListener('click', handleSearch);
citySearchInput.addEventListener('keydown', (e) => e.key === 'Enter' && handleSearch());

window.addEventListener('keydown', (e) => {
  if (document.activeElement?.tagName === 'INPUT') return;
  if (e.code === 'Tab') {
    e.preventDefault();
    if (!engine) return;
    if (loadoutOverlay.classList.contains('hidden')) openLoadout();
    else loadoutOverlay.classList.add('hidden');
    return;
  }
  if (e.code === 'Escape') {
    loadoutOverlay.classList.add('hidden');
    setTool('none');
    if (engine) engine.selectedUnitId = null;
    return;
  }
  if (e.code === 'Space' && engine && engine.phase === 'outbreak') {
    e.preventDefault();
    engine.speed = engine.speed === 0 ? 1 : 0;
    return;
  }
  const map: Record<string, ToolId> = {
    Digit1: 'garrison',
    Digit2: 'wall',
    Digit3: 'gate',
    Digit4: 'corridor',
    Digit5: 'broadcast',
    Digit6: 'hold',
    Digit7: 'turret',
    Digit8: 'mortar',
    Digit9: 'fire_mortar',
    Digit0: 'howitzer',
    KeyR: 'apc',
    KeyT: 'tank',
    KeyB: 'battleship',
    KeyQ: 'gas_bomb',
    KeyF: 'call_to_arms',
    KeyE: 'airstrike',
  };
  if (map[e.code] && engine) setTool(map[e.code]);
});

function updateHud() {
  if (!engine) return;
  const s = engine.getHudSnapshot();

  telCiv.textContent = s.civiliansAlive.toLocaleString('cs-CZ');
  telInf.textContent = s.zombiesAlive.toLocaleString('cs-CZ');
  telEvac.textContent = s.civiliansSafe.toLocaleString('cs-CZ');
  telBudget.textContent = `$${s.budget.toLocaleString('cs-CZ')}`;

  const isOutbreak = s.phase === 'outbreak';
  liveDot.classList.toggle('alert', isOutbreak);
  orbStatLabel.textContent = isOutbreak ? 'ORBIT STAT: POPLACH' : 'ORBIT STAT: LIVE';

  missionStrip.textContent = `SEKTOR ${s.level}/${s.maxLevel}  •  EVAKUOVÁNO: ${s.civiliansSafePct} % (CÍL ${s.needSafePct} %)  •  ZÓNY ${s.zonesSecured}/${s.zonesTotal}`;
  satLevel.textContent = `SEKTOR ${s.level}/${s.maxLevel}`;
  satZoom.textContent = `ZOOM ${Math.max(0.5, 950 / renderer.camDistance).toFixed(1)}×`;

  // Unit & Ammo Inspector (ZAR Garrison 1/4 style!)
  if (s.selectedUnit) {
    const u = s.selectedUnit;
    unitInspector.classList.remove('hidden');
    uiName.textContent = UNIT_NAMES[u.kind];
    uiTag.textContent = u.reloadTimer > 0 ? `PŘEBÍJÍ ${u.reloadTimer.toFixed(1)}s` : u.isReturningToReload ? 'JEDE PŘEBÍT' : 'PŘIPRAVENO';
    uiDmg.textContent = String(u.damage);
    uiRate.textContent = `${u.fireRate.toFixed(1)}/s`;
    uiRange.textContent = `${Math.round(u.range)} m`;
    uiAmmo.textContent = `${u.ammo}/${u.maxAmmo}`;
    uiReloads.textContent = u.reloadsLeft === -1 ? '∞ (Safe zóna)' : String(u.reloadsLeft);
    uiHp.textContent = `${Math.round(u.hp)}/${u.maxHp}`;
    uiKills.textContent = String(u.kills);
    uiMoveHint.classList.toggle('hidden', u.moveSpeed <= 0);
  } else {
    unitInspector.classList.add('hidden');
  }

  for (const [id, btn] of toolButtons) {
    if (id === 'none') continue;
    const spec = TOOL_SPECS[id];
    const unlocked = s.unlockedTools.has(id);
    const cd =
      id === 'gas_bomb'
        ? s.gasCooldown
        : id === 'call_to_arms'
        ? s.callToArmsCooldown
        : id === 'airstrike'
        ? s.airstrikeCooldown
        : 0;
    btn.classList.toggle('locked', !unlocked);
    btn.classList.toggle(
      'disabled',
      unlocked && ((spec.onlyOutbreak && s.phase !== 'outbreak') || s.budget < spec.cost || cd > 0)
    );
    const cdEl = btn.querySelector('.tb-cd') as HTMLElement;
    if (cd > 0) {
      cdEl.textContent = `${Math.ceil(cd)}s`;
      cdEl.classList.remove('hidden');
    } else {
      cdEl.classList.add('hidden');
    }
  }
}

function updatePriceTags() {
  if (!engine) return;
  if (activeTool !== 'none') {
    cursorPill.style.left = `${renderer.hoverScreen.x + 14}px`;
    cursorPill.style.top = `${renderer.hoverScreen.y + 14}px`;
  }
  if (activeTool !== 'garrison') {
    if (priceTagsLayer.childElementCount > 0) priceTagsLayer.innerHTML = '';
    return;
  }
  const tags = renderer.getNearbyBuildingPriceTags(engine);
  priceTagsLayer.innerHTML = tags
    .map(
      (t) =>
        `<div class="price-tag ${t.isHovered ? 'hovered' : ''} ${t.canAfford ? '' : 'expensive'}" style="left:${t.screenX}px;top:${t.screenY}px">$${t.cost}</div>`
    )
    .join('');
}

let lastT = performance.now();
let hudAcc = 0;

function loop(now: number) {
  requestAnimationFrame(loop);
  const dt = Math.min((now - lastT) / 1000, 0.05);
  lastT = now;
  if (engine) {
    engine.step(dt);
    renderer.render(engine, dt);
    updatePriceTags();
    hudAcc += dt;
    if (hudAcc >= 0.12) {
      hudAcc = 0;
      updateHud();
    }
  }
}

buildCityPresets();
buildToolBar();
requestAnimationFrame(loop);
