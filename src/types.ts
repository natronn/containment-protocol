export interface Vec2 {
  x: number;
  z: number;
}

export type GamePhase = 'menu' | 'prep' | 'outbreak' | 'level_complete' | 'defeat';

export type UnitKind =
  | 'garrison'
  | 'turret'
  | 'mortar'
  | 'fire_mortar'
  | 'howitzer'
  | 'apc'
  | 'tank'
  | 'battleship'
  | 'militia';

export type ToolId =
  | 'none'
  | 'garrison'
  | 'wall'
  | 'gate'
  | 'corridor'
  | 'broadcast'
  | 'hold'
  | 'turret'
  | 'mortar'
  | 'fire_mortar'
  | 'howitzer'
  | 'apc'
  | 'tank'
  | 'battleship'
  | 'gas_bomb'
  | 'call_to_arms'
  | 'airstrike';

export interface ToolSpec {
  id: Exclude<ToolId, 'none'>;
  name: string;
  shortDesc: string;
  hotkey: string;
  cost: number;
  range?: number;
  radius?: number;
  cooldown?: number;
  unlockCost?: number;
  onlyOutbreak?: boolean;
  isDrag?: boolean;
  waterOnly?: boolean;
}

export const TOOL_SPECS: Record<Exclude<ToolId, 'none'>, ToolSpec> = {
  garrison: {
    id: 'garrison',
    name: 'GARRISON',
    shortDesc: 'KLIKNI NA 3D BUDOVU PRO OBSADU (GARRISON)',
    hotkey: '1',
    cost: 40,
    range: 92,
  },
  wall: {
    id: 'wall',
    name: 'BARIKÁDA',
    shortDesc: 'TÁHNI MYŠÍ PŘES ULICI NEBO MOST PRO STAVBU ZDI',
    hotkey: '2',
    cost: 30,
    isDrag: true,
  },
  gate: {
    id: 'gate',
    name: 'BRÁNA',
    shortDesc: 'UMÍSTI ŽLUTOU BRÁNU (KLIKNUTÍM OTEVŘEŠ / ZAVŘEŠ)',
    hotkey: '3',
    cost: 65,
    radius: 13,
  },
  corridor: {
    id: 'corridor',
    name: 'KORIDOR',
    shortDesc: 'TÁHNI SMĚROVÝ EVAKUAČNÍ KORIDOR — CIVILISTÉ SPRINTUJÍ VE SMĚRU ŠIPKY',
    hotkey: '4',
    cost: 45,
    isDrag: true,
  },
  broadcast: {
    id: 'broadcast',
    name: 'VYSÍLAČ',
    shortDesc: 'PŘITAHUJE CIVILISTY Z ŠIROKÉHO OKOLÍ K EVAKUACI',
    hotkey: '5',
    cost: 110,
    radius: 185,
  },
  hold: {
    id: 'hold',
    name: 'HOLD ZÓNA',
    shortDesc: 'STÁHNE CIVILISTY DO BEZPEČNÉHO KRUHU (PRO CALL TO ARMS)',
    hotkey: '6',
    cost: 85,
    radius: 68,
  },
  turret: {
    id: 'turret',
    name: 'VĚŽ',
    shortDesc: 'AUTOMATICKÁ VĚŽ NA KŘIŽOVATKY A MOSTY',
    hotkey: '7',
    cost: 120,
    range: 86,
    radius: 6,
  },
  mortar: {
    id: 'mortar',
    name: 'MINOMET',
    shortDesc: 'PLOŠNÉ GRANÁTY NA DÁLKU',
    hotkey: '8',
    cost: 185,
    range: 205,
    radius: 8,
  },
  fire_mortar: {
    id: 'fire_mortar',
    name: 'ZÁP. MIN.',
    shortDesc: 'ZÁPALNÝ MINOMET — HOŘÍCÍ ULICE',
    hotkey: '9',
    cost: 240,
    range: 215,
    radius: 8,
    unlockCost: 1,
  },
  howitzer: {
    id: 'howitzer',
    name: 'HOUFNICE',
    shortDesc: 'TĚŽKÁ HOUFNICE S OBŘÍM DOSTŘELEM',
    hotkey: '0',
    cost: 340,
    range: 390,
    radius: 10,
    unlockCost: 2,
  },
  apc: {
    id: 'apc',
    name: 'APC',
    shortDesc: 'HLÍDKOVÉ OBRNĚNÉ VOZIDLO — PŘEBÍJÍ V SAFE ZÓNĚ',
    hotkey: 'R',
    cost: 220,
    range: 88,
    radius: 7,
    unlockCost: 1,
  },
  tank: {
    id: 'tank',
    name: 'TANK',
    shortDesc: 'TĚŽKÝ PŘEMÍSTITELNÝ TANK PRO KLÍČOVÉ MOSTY',
    hotkey: 'T',
    cost: 310,
    range: 135,
    radius: 9,
    unlockCost: 2,
  },
  battleship: {
    id: 'battleship',
    name: 'ŘÍČNÍ LOĎ',
    shortDesc: 'UMÍSTI NA ŘEKU — TĚŽKÁ PALBA NA OBĚ NÁBŘEŽÍ',
    hotkey: 'B',
    cost: 380,
    range: 260,
    radius: 14,
    unlockCost: 2,
    waterOnly: true,
  },
  gas_bomb: {
    id: 'gas_bomb',
    name: 'PLYN. BOMBA',
    shortDesc: 'OMRÁČÍ A ZASTAVÍ ZOMBÍKY V OBLAKU PLYNU',
    hotkey: 'Q',
    cost: 130,
    radius: 82,
    cooldown: 16,
    unlockCost: 1,
    onlyOutbreak: true,
  },
  call_to_arms: {
    id: 'call_to_arms',
    name: 'DOMOBRANA',
    shortDesc: 'CALL TO ARMS — OZBROJÍ CIVILISTY V OKOLÍ DO BOJE',
    hotkey: 'F',
    cost: 150,
    radius: 85,
    cooldown: 22,
    onlyOutbreak: true,
  },
  airstrike: {
    id: 'airstrike',
    name: 'NÁLET',
    shortDesc: 'KOBERCOVÝ NÁLET BOMBARDÉRŮ PO PŘÍMCE',
    hotkey: 'E',
    cost: 270,
    radius: 55,
    cooldown: 24,
    onlyOutbreak: true,
  },
};

export interface CityPreset {
  id: string;
  name: string;
  country: string;
  lat: number;
  lon: number;
  badge: string;
  description: string;
  bundledMap?: string;
}

export const CITY_PRESETS: CityPreset[] = [
  {
    id: 'prague',
    name: 'PRAHA',
    country: 'CZ',
    lat: 50.0855,
    lon: 14.4195,
    badge: '100% REÁLNÁ OSM MAPA',
    description: 'Staré Město, Malá Strana, Vltava s ostrovy a mosty.',
    bundledMap: './maps/prague.json',
  },
  {
    id: 'tokyo',
    name: 'TOKIO — CÍSAŘSKÝ PALÁC',
    country: 'JP',
    lat: 35.6852,
    lon: 139.7528,
    badge: 'PŘÍKOPY & PARKY',
    description: 'Hustá zástavba kolem vodních příkopů a parků paláce.',
  },
  {
    id: 'brno',
    name: 'BRNO',
    country: 'CZ',
    lat: 49.1951,
    lon: 16.608,
    badge: 'CENTRUM & ŠPILBERK',
    description: 'Historické jádro, park Špilberk a radiální třídy.',
  },
  {
    id: 'manhattan',
    name: 'NEW YORK',
    country: 'US',
    lat: 40.7549,
    lon: -73.984,
    badge: 'MANHATTAN',
    description: 'Dlouhé bulváry a vysoké bloky s dalekým výhledem.',
  },
  {
    id: 'london',
    name: 'LONDÝN',
    country: 'UK',
    lat: 51.5095,
    lon: -0.118,
    badge: 'TEMŽE & MOSTY',
    description: 'Meandr Temže, nábřeží a spletité uličky.',
  },
  {
    id: 'paris',
    name: 'PAŘÍŽ',
    country: 'FR',
    lat: 48.8566,
    lon: 2.3522,
    badge: 'SEINA & OSTROVY',
    description: 'Île de la Cité a klasické pařížské bloky.',
  },
];

export type BuildingRole = 'normal' | 'garrison' | 'safe' | 'objective' | 'outbreak';

export interface BuildingData {
  id: string;
  points: Vec2[];
  holes?: Vec2[][];
  height: number;
  area: number;
  garrisonCost: number;
  center: Vec2;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  role: BuildingRole;
  garrisonUnitId: number | null;
}

export interface RoadData {
  points: Vec2[];
  width: number;
  isBridge?: boolean;
}

export interface AreaData {
  points: Vec2[];
  holes?: Vec2[][];
}

export interface VectorCityMap {
  name: string;
  worldSize: number;
  activeRadius: number;
  isProcedural: boolean;
  buildings: BuildingData[];
  roads: RoadData[];
  parks: AreaData[];
  water: AreaData[];
}

export interface WallSegment {
  id: number;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  hp: number;
  maxHp: number;
  cost: number;
}

export interface GateStructure {
  id: number;
  x: number;
  z: number;
  angle: number;
  radius: number;
  isOpen: boolean;
  hp: number;
  maxHp: number;
  cost: number;
}

export interface EvacCorridor {
  id: number;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  width: number;
  dirX: number;
  dirZ: number;
  length: number;
  cost: number;
}

export interface BroadcastTower {
  id: number;
  x: number;
  z: number;
  radius: number;
  cost: number;
}

export interface HoldZone {
  id: number;
  x: number;
  z: number;
  outerRadius: number;
  innerRadius: number;
}

export interface Unit {
  id: number;
  kind: UnitKind;
  x: number;
  y: number;
  z: number;
  targetX: number | null;
  targetZ: number | null;
  moveSpeed: number;
  range: number;
  fireRate: number;
  cooldown: number;
  damage: number;
  splashRadius: number;
  hp: number;
  maxHp: number;
  ammo: number;
  maxAmmo: number;
  reloadsLeft: number; // -1 = infinite (inside safe zone!)
  reloadTimer: number;
  reloadDuration: number;
  isReturningToReload: boolean;
  kills: number;
  cost: number;
  buildingId: string | null;
  angle: number;
}

export interface HazardZone {
  id: number;
  kind: 'gas' | 'fire';
  x: number;
  z: number;
  radius: number;
  timeLeft: number;
  maxTime: number;
}

export interface ShellFX {
  id: number;
  startX: number;
  startY: number;
  startZ: number;
  targetX: number;
  targetZ: number;
  progress: number;
  duration: number;
  damage: number;
  splashRadius: number;
  kind: 'mortar' | 'fire_mortar' | 'howitzer' | 'battleship' | 'tank';
  ownerUnitId: number;
}

export interface AirstrikeRun {
  id: number;
  startX: number;
  startZ: number;
  endX: number;
  endZ: number;
  progress: number;
  duration: number;
  bombsDropped: number;
  totalBombs: number;
}

export interface TracerFX {
  x1: number;
  y1: number;
  z1: number;
  x2: number;
  y2: number;
  z2: number;
  color: number;
  life: number;
  maxLife: number;
}

export interface ExplosionFX {
  x: number;
  y: number;
  z: number;
  radius: number;
  life: number;
  maxLife: number;
  color: number;
}

export interface OutbreakZone {
  x: number;
  z: number;
  radius: number;
}

export interface KillStatsRow {
  kind: UnitKind;
  label: string;
  units: number;
  kills: number;
}

export interface PassiveUpgrades {
  garrisonRange: number; // 0..3 (+15% per rank)
  wallArmor: number; // 0..3 (+30% HP per rank)
  gasDuration: number; // 0..3 (+3s per rank)
}

export interface HudSnapshot {
  phase: GamePhase;
  cityName: string;
  level: number;
  maxLevel: number;
  budget: number;
  skillPoints: number;
  totalSkillPointsEarned: number;
  unlockedTools: Set<ToolId>;
  upgrades: PassiveUpgrades;
  civiliansStart: number;
  civiliansAlive: number;
  civiliansSafe: number;
  civiliansSafePct: number;
  civiliansLeftPct: number;
  needSafePct: number;
  zonesSecured: number;
  zonesTotal: number;
  coveragePct: number;
  maxCoveragePct: number;
  zombiesAlive: number;
  zombieHealth: number;
  elapsed: number;
  speed: number;
  gasCooldown: number;
  callToArmsCooldown: number;
  airstrikeCooldown: number;
  selectedUnit: Unit | null;
  killStats: KillStatsRow[];
}
