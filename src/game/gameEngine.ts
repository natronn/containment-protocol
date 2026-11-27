import {
  AirstrikeRun,
  BroadcastTower,
  BuildingData,
  EvacCorridor,
  ExplosionFX,
  GamePhase,
  GateStructure,
  HazardZone,
  HoldZone,
  HudSnapshot,
  KillStatsRow,
  OutbreakZone,
  PassiveUpgrades,
  ShellFX,
  TOOL_SPECS,
  ToolId,
  TracerFX,
  Unit,
  UnitKind,
  VectorCityMap,
  WallSegment,
} from '../types';
import { SoundEngine } from './soundEngine';
import { CELL_GATE_CLOSED, CELL_WALL, StreetGrid } from './streetGrid';

export const MAX_AGENTS = 7000;
export const STATE_DEAD = 0;
export const STATE_CIVILIAN = 1;
export const STATE_ZOMBIE = 2;
export const STATE_SAVED = 3;

const LEVEL_CONFIGS = [
  { activeRadius: 380, civilians: 2600, zombies: 110, zombieHp: 1, swimmerRatio: 0.0, budget: 720, needSafePct: 12, zones: 4 },
  { activeRadius: 480, civilians: 3600, zombies: 185, zombieHp: 1, swimmerRatio: 0.12, budget: 960, needSafePct: 18, zones: 6 },
  { activeRadius: 560, civilians: 4600, zombies: 270, zombieHp: 2, swimmerRatio: 0.2, budget: 1220, needSafePct: 24, zones: 8 },
  { activeRadius: 640, civilians: 5400, zombies: 380, zombieHp: 2, swimmerRatio: 0.25, budget: 1480, needSafePct: 30, zones: 9 },
  { activeRadius: 720, civilians: 6000, zombies: 500, zombieHp: 3, swimmerRatio: 0.3, budget: 1760, needSafePct: 36, zones: 10 },
  { activeRadius: 820, civilians: 6600, zombies: 650, zombieHp: 3, swimmerRatio: 0.35, budget: 2100, needSafePct: 42, zones: 12 },
];

export const DEFAULT_UNLOCKED: ToolId[] = [
  'garrison',
  'wall',
  'gate',
  'corridor',
  'broadcast',
  'hold',
  'turret',
  'mortar',
  'call_to_arms',
  'airstrike',
];

export class GameEngine {
  public city: VectorCityMap;
  public grid: StreetGrid;
  public sound: SoundEngine;

  public phase: GamePhase = 'prep';
  public level = 1;
  public readonly maxLevel = 6;
  public speed = 1;
  public budget = 720;
  public skillPoints = 2;
  public totalSkillPointsEarned = 2;
  public elapsed = 0;

  public unlockedTools = new Set<ToolId>(DEFAULT_UNLOCKED);
  public upgrades: PassiveUpgrades = { garrisonRange: 0, wallArmor: 0, gasDuration: 0 };

  // Flat TypedArrays for 7,000 crisp street agents
  public agentCount = 0;
  public agentX = new Float32Array(MAX_AGENTS);
  public agentZ = new Float32Array(MAX_AGENTS);
  public agentState = new Uint8Array(MAX_AGENTS);
  public agentHp = new Float32Array(MAX_AGENTS);
  public agentAngle = new Float32Array(MAX_AGENTS);
  public agentStun = new Float32Array(MAX_AGENTS);
  public agentSwimmer = new Uint8Array(MAX_AGENTS);

  private readonly shSize = 18;
  private shCells = new Map<number, number[]>();

  public walls: WallSegment[] = [];
  public gates: GateStructure[] = [];
  public corridors: EvacCorridor[] = [];
  public broadcasts: BroadcastTower[] = [];
  public holdZones: HoldZone[] = [];
  public units: Unit[] = [];
  public hazards: HazardZone[] = [];
  public shells: ShellFX[] = [];
  public airstrikes: AirstrikeRun[] = [];
  public tracers: TracerFX[] = [];
  public explosions: ExplosionFX[] = [];
  public outbreakZones: OutbreakZone[] = [];

  public safeBuildings: BuildingData[] = [];
  public objectiveBuildings: BuildingData[] = [];
  public selectedUnitId: number | null = null;

  public civiliansStart = 0;
  public civiliansSafe = 0;
  public zombiesAlive = 0;
  public civiliansAlive = 0;
  public gasCooldown = 0;
  public callToArmsCooldown = 0;
  public airstrikeCooldown = 0;

  private nextId = 1;
  public onToast?: (msg: string, tone?: 'info' | 'warn' | 'danger' | 'success') => void;
  public onMapEntitiesChanged?: () => void;
  public onBuildingsChanged?: () => void;
  public onLevelEnded?: (won: boolean) => void;

  constructor(
    city: VectorCityMap,
    sound: SoundEngine,
    level = 1,
    skillPoints = 2,
    totalSp = 2,
    unlocked?: Set<ToolId>,
    upgrades?: PassiveUpgrades
  ) {
    this.city = city;
    this.sound = sound;
    this.level = Math.max(1, Math.min(this.maxLevel, level));
    this.skillPoints = skillPoints;
    this.totalSkillPointsEarned = Math.max(skillPoints, totalSp);
    if (unlocked) this.unlockedTools = new Set(unlocked);
    if (upgrades) this.upgrades = { ...upgrades };

    const cfg = LEVEL_CONFIGS[this.level - 1];
    this.city.activeRadius = Math.min(city.worldSize * 0.46, cfg.activeRadius);
    this.grid = new StreetGrid(city);
    this.initLevel();
  }

  private initLevel() {
    const cfg = LEVEL_CONFIGS[this.level - 1];
    this.phase = 'prep';
    this.speed = 1;
    this.budget = cfg.budget;
    this.elapsed = 0;
    this.gasCooldown = 0;
    this.callToArmsCooldown = 0;
    this.airstrikeCooldown = 0;
    this.selectedUnitId = null;

    this.walls = [];
    this.gates = [];
    this.corridors = [];
    this.broadcasts = [];
    this.holdZones = [];
    this.units = [];
    this.hazards = [];
    this.shells = [];
    this.airstrikes = [];
    this.tracers = [];
    this.explosions = [];
    this.outbreakZones = [];

    for (const b of this.city.buildings) {
      b.role = 'normal';
      b.garrisonUnitId = null;
    }

    const activeBlds = this.city.buildings.filter(
      (b) => Math.hypot(b.center.x, b.center.z) < this.city.activeRadius * 0.85
    );
    const shuffled = [...activeBlds].sort((a, b) => b.area - a.area);

    // 3-6 Turquoise SAFE buildings
    this.safeBuildings = [];
    const safeTarget = Math.min(6, Math.max(3, Math.floor(cfg.zones / 2)));
    for (const b of shuffled) {
      if (this.safeBuildings.length >= safeTarget) break;
      if (this.safeBuildings.some((o) => Math.hypot(o.center.x - b.center.x, o.center.z - b.center.z) < 120)) continue;
      b.role = 'safe';
      this.safeBuildings.push(b);
    }

    // 3-6 Pink Objective / Outbreak buildings
    this.objectiveBuildings = [];
    const objCount = Math.min(6, Math.max(3, cfg.zones - safeTarget));
    for (const b of shuffled) {
      if (this.objectiveBuildings.length >= objCount) break;
      if (b.role !== 'normal') continue;
      if (this.safeBuildings.some((o) => Math.hypot(o.center.x - b.center.x, o.center.z - b.center.z) < 110)) continue;
      if (this.objectiveBuildings.some((o) => Math.hypot(o.center.x - b.center.x, o.center.z - b.center.z) < 110)) continue;
      b.role = 'objective';
      this.objectiveBuildings.push(b);
      this.outbreakZones.push({
        x: b.center.x,
        z: b.center.z,
        radius: 50 + Math.min(34, Math.sqrt(b.area) * 0.5),
      });
    }

    this.grid.rebuildDynamic(this.walls, this.gates, this.safeBuildings, this.holdZones, this.broadcasts);

    this.agentCount = 0;
    for (let i = 0; i < cfg.civilians && this.agentCount < MAX_AGENTS; i++) {
      const pos = this.grid.findRandomStreetInCircle(this.city.activeRadius * 0.94, 30);
      if (!pos) continue;
      const idx = this.agentCount++;
      this.agentX[idx] = pos.x + (Math.random() - 0.5) * 3;
      this.agentZ[idx] = pos.z + (Math.random() - 0.5) * 3;
      this.agentState[idx] = STATE_CIVILIAN;
      this.agentHp[idx] = 1;
      this.agentAngle[idx] = Math.random() * Math.PI * 2;
      this.agentStun[idx] = 0;
      this.agentSwimmer[idx] = 0;
    }

    this.civiliansStart = this.agentCount;
    this.civiliansAlive = this.agentCount;
    this.civiliansSafe = 0;
    this.zombiesAlive = 0;
  }

  public startOutbreak() {
    if (this.phase !== 'prep') return;
    this.phase = 'outbreak';
    this.speed = 1;
    const cfg = LEVEL_CONFIGS[this.level - 1];

    const perZone = Math.max(15, Math.ceil(cfg.zombies / Math.max(1, this.outbreakZones.length)));
    for (const oz of this.outbreakZones) {
      for (let i = 0; i < perZone && this.agentCount < MAX_AGENTS; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = 10 + Math.random() * oz.radius * 0.85;
        const spot = this.grid.findNearestStreet(oz.x + Math.cos(a) * r, oz.z + Math.sin(a) * r, 35);
        if (!spot) continue;
        const idx = this.agentCount++;
        this.agentX[idx] = spot.x + (Math.random() - 0.5) * 2.5;
        this.agentZ[idx] = spot.z + (Math.random() - 0.5) * 2.5;
        this.agentState[idx] = STATE_ZOMBIE;
        this.agentHp[idx] = cfg.zombieHp * 35;
        this.agentAngle[idx] = Math.random() * Math.PI * 2;
        this.agentStun[idx] = 0;
        this.agentSwimmer[idx] = Math.random() < cfg.swimmerRatio ? 1 : 0;
      }
    }

    this.recountAgents();
    this.sound.playAlarm();
    const swimMsg = cfg.swimmerRatio > 0 ? ' POZOR: DETEKOVÁNI PLAVCI V ŘECE!' : '';
    this.onToast?.(`NÁKAZA SPUŠTĚNA — CÍL EVAKUACE ${cfg.needSafePct} %.${swimMsg}`, 'danger');
  }

  // Loadout unlock, passive upgrades, and Respec!
  public unlockToolInLoadout(toolId: Exclude<ToolId, 'none'>): boolean {
    if (this.unlockedTools.has(toolId)) return true;
    const cost = TOOL_SPECS[toolId].unlockCost ?? 1;
    if (this.skillPoints < cost) {
      this.onToast?.(`Potřebuješ ${cost} bod(y) dovedností.`, 'warn');
      return false;
    }
    this.skillPoints -= cost;
    this.unlockedTools.add(toolId);
    this.sound.playPlace();
    return true;
  }

  public buyPassiveUpgrade(key: keyof PassiveUpgrades): boolean {
    if (this.upgrades[key] >= 3) return false;
    if (this.skillPoints < 1) {
      this.onToast?.('Nedostatek bodů dovedností.', 'warn');
      return false;
    }
    this.skillPoints -= 1;
    this.upgrades[key] += 1;
    this.sound.playPlace();
    return true;
  }

  public respecLoadout() {
    this.unlockedTools = new Set(DEFAULT_UNLOCKED);
    this.upgrades = { garrisonRange: 0, wallArmor: 0, gasDuration: 0 };
    this.skillPoints = this.totalSkillPointsEarned;
    this.sound.playPlace();
    this.onToast?.(`Body dovedností přerozděleny (${this.skillPoints} bodů k dispozici).`, 'info');
  }

  public garrisonBuildingAt(x: number, z: number): boolean {
    const b = this.grid.getBuildingAt(x, z);
    if (!b) {
      this.onToast?.('Klikni přímo na 3D budovu pro Garrison.', 'warn');
      return false;
    }
    if (Math.hypot(b.center.x, b.center.z) > this.city.activeRadius) {
      this.onToast?.('Mimo aktivní sektor.', 'warn');
      return false;
    }
    if (b.role === 'garrison') {
      if (b.garrisonUnitId !== null) this.selectedUnitId = b.garrisonUnitId;
      return false;
    }
    if (this.budget < b.garrisonCost) {
      this.onToast?.(`Nedostatek rozpočtu ($${b.garrisonCost})`, 'warn');
      return false;
    }

    this.budget -= b.garrisonCost;
    const unitId = this.nextId++;
    b.role = 'garrison';
    b.garrisonUnitId = unitId;

    const rangeBonus = 1 + this.upgrades.garrisonRange * 0.15;
    const range = Math.min(160, (78 + Math.sqrt(b.area) * 0.9) * rangeBonus);
    const inSafe = this.isNearSafeZone(b.center.x, b.center.z);

    this.units.push({
      id: unitId,
      kind: 'garrison',
      x: b.center.x,
      y: b.height + 1,
      z: b.center.z,
      targetX: null,
      targetZ: null,
      moveSpeed: 0,
      range,
      fireRate: 3.6 + Math.min(3.0, b.area / 500),
      cooldown: 0,
      damage: 22,
      splashRadius: 0,
      hp: 640,
      maxHp: 640,
      ammo: 180,
      maxAmmo: 180,
      reloadsLeft: inSafe ? -1 : 4,
      reloadTimer: 0,
      reloadDuration: 5.0,
      isReturningToReload: false,
      kills: 0,
      cost: b.garrisonCost,
      buildingId: b.id,
      angle: 0,
    });

    this.selectedUnitId = unitId;
    this.sound.playPlace();
    this.onBuildingsChanged?.();
    this.onMapEntitiesChanged?.();
    return true;
  }

  public isNearSafeZone(x: number, z: number): boolean {
    for (const sb of this.safeBuildings) {
      if (Math.hypot(sb.center.x - x, sb.center.z - z) < 130) return true;
    }
    for (const hz of this.holdZones) {
      if (Math.hypot(hz.x - x, hz.z - z) < hz.outerRadius + 25) return true;
    }
    return false;
  }

  public computeWallCost(x1: number, z1: number, x2: number, z2: number): number {
    return Math.max(20, Math.round(Math.hypot(x2 - x1, z2 - z1) * 0.6));
  }

  public placeWall(x1: number, z1: number, x2: number, z2: number): boolean {
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (len < 10) return false;
    const cost = this.computeWallCost(x1, z1, x2, z2);
    if (this.budget < cost) {
      this.onToast?.(`Nedostatek rozpočtu ($${cost})`, 'warn');
      return false;
    }
    this.budget -= cost;
    const armorMult = 1 + this.upgrades.wallArmor * 0.3;
    const hp = Math.round((480 + len * 3.2) * armorMult);
    this.walls.push({ id: this.nextId++, x1, z1, x2, z2, hp, maxHp: hp, cost });
    this.grid.rebuildDynamic(this.walls, this.gates, this.safeBuildings, this.holdZones, this.broadcasts);
    this.sound.playPlace();
    this.onMapEntitiesChanged?.();
    return true;
  }

  public placeCorridor(x1: number, z1: number, x2: number, z2: number): boolean {
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (len < 24) return false;
    const cost = Math.max(35, Math.round(len * 0.35));
    if (this.budget < cost) {
      this.onToast?.(`Nedostatek rozpočtu na koridor ($${cost})`, 'warn');
      return false;
    }
    this.budget -= cost;
    this.corridors.push({
      id: this.nextId++,
      x1,
      z1,
      x2,
      z2,
      width: 28,
      dirX: (x2 - x1) / len,
      dirZ: (z2 - z1) / len,
      length: len,
      cost,
    });
    this.sound.playPlace();
    this.onMapEntitiesChanged?.();
    this.onToast?.('EVAKUAČNÍ KORIDOR AKTIVNÍ — civilisté sprintují ve směru šipky!', 'success');
    return true;
  }

  public placeBroadcast(x: number, z: number): boolean {
    const spec = TOOL_SPECS.broadcast;
    if (this.budget < spec.cost) {
      this.onToast?.(`Nedostatek rozpočtu ($${spec.cost})`, 'warn');
      return false;
    }
    if (!this.grid.isWalkableForCivilian(x, z)) {
      this.onToast?.('Vysílač umísti na volnou plochu nebo ulici.', 'warn');
      return false;
    }
    this.budget -= spec.cost;
    this.broadcasts.push({
      id: this.nextId++,
      x,
      z,
      radius: spec.radius ?? 185,
      cost: spec.cost,
    });
    this.grid.rebuildDynamic(this.walls, this.gates, this.safeBuildings, this.holdZones, this.broadcasts);
    this.sound.playPlace();
    this.onMapEntitiesChanged?.();
    this.onToast?.('VYSÍLAČ AKTIVNÍ — přitahuje civilisty z okolí!', 'success');
    return true;
  }

  public placeGate(x: number, z: number): boolean {
    const spec = TOOL_SPECS.gate;
    if (this.budget < spec.cost) {
      this.onToast?.(`Nedostatek rozpočtu ($${spec.cost})`, 'warn');
      return false;
    }
    this.budget -= spec.cost;
    const hp = Math.round(580 * (1 + this.upgrades.wallArmor * 0.3));
    this.gates.push({
      id: this.nextId++,
      x,
      z,
      angle: 0,
      radius: 13,
      isOpen: true,
      hp,
      maxHp: hp,
      cost: spec.cost,
    });
    this.grid.rebuildDynamic(this.walls, this.gates, this.safeBuildings, this.holdZones, this.broadcasts);
    this.sound.playPlace();
    this.onMapEntitiesChanged?.();
    return true;
  }

  public placeHoldZone(x: number, z: number): boolean {
    const spec = TOOL_SPECS.hold;
    if (this.budget < spec.cost) {
      this.onToast?.(`Nedostatek rozpočtu ($${spec.cost})`, 'warn');
      return false;
    }
    this.budget -= spec.cost;
    this.holdZones.push({ id: this.nextId++, x, z, outerRadius: 72, innerRadius: 26 });
    this.grid.rebuildDynamic(this.walls, this.gates, this.safeBuildings, this.holdZones, this.broadcasts);
    this.sound.playPlace();
    this.onMapEntitiesChanged?.();
    return true;
  }

  public placeUnit(kind: Exclude<UnitKind, 'garrison' | 'militia'>, x: number, z: number): boolean {
    if (!this.unlockedTools.has(kind)) {
      this.onToast?.(`Odemkni ${TOOL_SPECS[kind].name} ve VÝBAVĚ (Tab)!`, 'warn');
      return false;
    }
    const spec = TOOL_SPECS[kind];
    if (this.budget < spec.cost) {
      this.onToast?.(`Nedostatek rozpočtu ($${spec.cost})`, 'warn');
      return false;
    }

    if (kind === 'battleship') {
      if (!this.grid.isWaterAt(x, z)) {
        this.onToast?.('Říční dělový člun lze nasadit pouze NA ŘEKU (Vltavu)!', 'warn');
        return false;
      }
    } else if (!this.grid.isWalkableForCivilian(x, z)) {
      this.onToast?.('Jednotku umísti na ulici nebo park.', 'warn');
      return false;
    }

    this.budget -= spec.cost;
    const inSafe = this.isNearSafeZone(x, z);
    const id = this.nextId++;

    const cfgMap: Record<
      Exclude<UnitKind, 'garrison' | 'militia'>,
      { fireRate: number; dmg: number; splash: number; hp: number; ammo: number; reload: number; speed: number }
    > = {
      turret: { fireRate: 7.5, dmg: 18, splash: 0, hp: 260, ammo: 220, reload: 4.5, speed: 0 },
      mortar: { fireRate: 0.42, dmg: 80, splash: 26, hp: 180, ammo: 24, reload: 6.5, speed: 0 },
      fire_mortar: { fireRate: 0.38, dmg: 65, splash: 28, hp: 180, ammo: 20, reload: 7.0, speed: 0 },
      howitzer: { fireRate: 0.25, dmg: 165, splash: 46, hp: 220, ammo: 16, reload: 8.5, speed: 0 },
      apc: { fireRate: 6.0, dmg: 22, splash: 0, hp: 420, ammo: 140, reload: 4.0, speed: 36 },
      tank: { fireRate: 0.65, dmg: 130, splash: 28, hp: 780, ammo: 32, reload: 6.0, speed: 22 },
      battleship: { fireRate: 0.9, dmg: 150, splash: 38, hp: 1200, ammo: 90, reload: 6.0, speed: 0 },
    };
    const c = cfgMap[kind];

    this.units.push({
      id,
      kind,
      x,
      y: 0,
      z,
      targetX: null,
      targetZ: null,
      moveSpeed: c.speed,
      range: spec.range ?? 90,
      fireRate: c.fireRate,
      cooldown: 0,
      damage: c.dmg,
      splashRadius: c.splash,
      hp: c.hp,
      maxHp: c.hp,
      ammo: c.ammo,
      maxAmmo: c.ammo,
      reloadsLeft: inSafe || kind === 'battleship' ? -1 : 5,
      reloadTimer: 0,
      reloadDuration: c.reload,
      isReturningToReload: false,
      kills: 0,
      cost: spec.cost,
      buildingId: null,
      angle: 0,
    });

    this.selectedUnitId = id;
    this.sound.playPlace();
    this.onMapEntitiesChanged?.();
    return true;
  }

  public deployGasBomb(x: number, z: number): boolean {
    if (!this.unlockedTools.has('gas_bomb')) {
      this.onToast?.('Odemkni PLYNOVOU BOMBU ve VÝBAVĚ (Tab)!', 'warn');
      return false;
    }
    if (this.phase !== 'outbreak') {
      this.onToast?.('Plynovou bombu lze shodit až po spuštění nákazy.', 'warn');
      return false;
    }
    const spec = TOOL_SPECS.gas_bomb;
    if (this.gasCooldown > 0) {
      this.onToast?.(`Plynová bomba se nabíjí (${Math.ceil(this.gasCooldown)}s)`, 'warn');
      return false;
    }
    if (this.budget < spec.cost) {
      this.onToast?.(`Nedostatek rozpočtu ($${spec.cost})`, 'warn');
      return false;
    }
    this.budget -= spec.cost;
    this.gasCooldown = spec.cooldown ?? 16;
    const dur = 10 + this.upgrades.gasDuration * 3;
    this.hazards.push({
      id: this.nextId++,
      kind: 'gas',
      x,
      z,
      radius: spec.radius ?? 82,
      timeLeft: dur,
      maxTime: dur,
    });
    this.sound.playExplosion(false);
    this.onToast?.(`PLYNOVÁ BOMBA NASAZENA — zombíci omráčeni (${dur}s)!`, 'success');
    return true;
  }

  /** CALL TO ARMS: Converts nearby civilians into armed Militia units! */
  public deployCallToArms(x: number, z: number): boolean {
    if (this.phase !== 'outbreak') {
      this.onToast?.('Domobranu lze zmobilizovat až po spuštění nákazy.', 'warn');
      return false;
    }
    const spec = TOOL_SPECS.call_to_arms;
    if (this.callToArmsCooldown > 0) {
      this.onToast?.(`Domobrana se nabíjí (${Math.ceil(this.callToArmsCooldown)}s)`, 'warn');
      return false;
    }
    if (this.budget < spec.cost) {
      this.onToast?.(`Nedostatek rozpočtu ($${spec.cost})`, 'warn');
      return false;
    }

    const recruited: number[] = [];
    this.queryNearby(x, z, spec.radius ?? 85, (idx) => {
      if (this.agentState[idx] === STATE_CIVILIAN && recruited.length < 6) {
        recruited.push(idx);
      }
    });

    if (recruited.length === 0) {
      this.onToast?.('V oblasti nejsou žádní civilisté k mobilizaci!', 'warn');
      return false;
    }

    this.budget -= spec.cost;
    this.callToArmsCooldown = spec.cooldown ?? 22;

    for (const idx of recruited) {
      this.agentState[idx] = STATE_SAVED; // counted as armed defenders
      this.civiliansSafe++;
      this.units.push({
        id: this.nextId++,
        kind: 'militia',
        x: this.agentX[idx],
        y: 0,
        z: this.agentZ[idx],
        targetX: null,
        targetZ: null,
        moveSpeed: 24,
        range: 68,
        fireRate: 2.8,
        cooldown: 0,
        damage: 18,
        splashRadius: 0,
        hp: 120,
        maxHp: 120,
        ammo: 80,
        maxAmmo: 80,
        reloadsLeft: 2,
        reloadTimer: 0,
        reloadDuration: 4,
        isReturningToReload: false,
        kills: 0,
        cost: 0,
        buildingId: null,
        angle: 0,
      });
    }

    this.sound.playAlarm();
    this.onMapEntitiesChanged?.();
    this.onToast?.(`CALL TO ARMS: Mobilizováno ${recruited.length} družstev domobrany!`, 'success');
    return true;
  }

  public callAirstrike(x: number, z: number): boolean {
    if (this.phase !== 'outbreak') {
      this.onToast?.('Nálet lze přivolat až po spuštění nákazy.', 'warn');
      return false;
    }
    const spec = TOOL_SPECS.airstrike;
    if (this.airstrikeCooldown > 0) {
      this.onToast?.(`Nálet se nabíjí (${Math.ceil(this.airstrikeCooldown)}s)`, 'warn');
      return false;
    }
    if (this.budget < spec.cost) {
      this.onToast?.(`Nedostatek rozpočtu ($${spec.cost})`, 'warn');
      return false;
    }
    this.budget -= spec.cost;
    this.airstrikeCooldown = spec.cooldown ?? 24;
    const ang = Math.random() * Math.PI * 2;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    this.airstrikes.push({
      id: this.nextId++,
      startX: x - dx * 340,
      startZ: z - dz * 340,
      endX: x + dx * 340,
      endZ: z + dz * 340,
      progress: 0,
      duration: 2.2,
      bombsDropped: 0,
      totalBombs: 6,
    });
    this.sound.playAlarm();
    return true;
  }

  /** Select a unit/garrison or toggle a gate when clicking with no build tool active */
  public selectOrToggleAt(x: number, z: number): boolean {
    for (const g of this.gates) {
      if (Math.hypot(g.x - x, g.z - z) < g.radius + 10) {
        g.isOpen = !g.isOpen;
        this.grid.rebuildDynamic(this.walls, this.gates, this.safeBuildings, this.holdZones, this.broadcasts);
        this.sound.playPlace();
        this.onMapEntitiesChanged?.();
        this.onToast?.(g.isOpen ? 'BRÁNA OTEVŘENA' : 'BRÁNA UZAMČENA', g.isOpen ? 'success' : 'warn');
        return true;
      }
    }

    let bestU: Unit | null = null;
    let bestD = 24;
    for (const u of this.units) {
      const d = Math.hypot(u.x - x, u.z - z);
      if (d < bestD) {
        bestD = d;
        bestU = u;
      }
    }
    if (bestU) {
      this.selectedUnitId = bestU.id;
      return true;
    }

    const b = this.grid.getBuildingAt(x, z);
    if (b && b.garrisonUnitId !== null) {
      this.selectedUnitId = b.garrisonUnitId;
      return true;
    }

    this.selectedUnitId = null;
    return false;
  }

  public commandMoveSelectedUnit(x: number, z: number): boolean {
    if (this.selectedUnitId === null) return false;
    const u = this.units.find((x) => x.id === this.selectedUnitId);
    if (!u || u.moveSpeed <= 0) return false;
    if (!this.grid.isWalkableForCivilian(x, z)) return false;
    u.targetX = x;
    u.targetZ = z;
    u.isReturningToReload = false;
    this.sound.playPlace();
    return true;
  }

  public step(rawDt: number) {
    this.updateFX(rawDt);
    if (this.phase === 'menu' || this.phase === 'level_complete' || this.phase === 'defeat') return;
    if (this.speed <= 0) return;

    const dt = Math.min(rawDt, 0.05) * this.speed;

    if (this.phase === 'prep') {
      this.stepPrepCivilians(dt);
      this.stepUnitMovement(dt);
      return;
    }

    this.elapsed += dt;
    if (this.gasCooldown > 0) this.gasCooldown = Math.max(0, this.gasCooldown - dt);
    if (this.callToArmsCooldown > 0) this.callToArmsCooldown = Math.max(0, this.callToArmsCooldown - dt);
    if (this.airstrikeCooldown > 0) this.airstrikeCooldown = Math.max(0, this.airstrikeCooldown - dt);

    this.rebuildSpatialHash();
    this.stepHazards(dt);
    this.stepAgents(dt);
    this.stepUnitMovement(dt);
    this.stepUnits(dt);
    this.stepShells(dt);
    this.stepAirstrikes(dt);
    this.recountAgents();
    this.checkLevelEnd();
  }

  private stepPrepCivilians(dt: number) {
    const maxR = this.city.activeRadius * 0.96;
    for (let i = 0; i < this.agentCount; i++) {
      if (this.agentState[i] !== STATE_CIVILIAN) continue;
      if (Math.random() < 0.04) this.agentAngle[i] += (Math.random() - 0.5) * 1.5;
      const nx = this.agentX[i] + Math.cos(this.agentAngle[i]) * 5.5 * dt;
      const nz = this.agentZ[i] + Math.sin(this.agentAngle[i]) * 5.5 * dt;
      if (nx * nx + nz * nz < maxR * maxR && this.grid.isWalkableForCivilian(nx, nz)) {
        this.agentX[i] = nx;
        this.agentZ[i] = nz;
      } else {
        this.agentAngle[i] += Math.PI * 0.75;
      }
    }
  }

  private shKey(cx: number, cz: number): number {
    return ((cx + 512) << 12) | (cz + 512);
  }

  private rebuildSpatialHash() {
    this.shCells.clear();
    for (let i = 0; i < this.agentCount; i++) {
      const st = this.agentState[i];
      if (st !== STATE_CIVILIAN && st !== STATE_ZOMBIE) continue;
      const key = this.shKey(Math.floor(this.agentX[i] / this.shSize), Math.floor(this.agentZ[i] / this.shSize));
      let arr = this.shCells.get(key);
      if (!arr) {
        arr = [];
        this.shCells.set(key, arr);
      }
      arr.push(i);
    }
  }

  private queryNearby(x: number, z: number, radius: number, cb: (idx: number, dSq: number) => void) {
    const rC = Math.ceil(radius / this.shSize);
    const c0 = Math.floor(x / this.shSize);
    const z0 = Math.floor(z / this.shSize);
    const rSq = radius * radius;
    for (let dz = -rC; dz <= rC; dz++) {
      for (let dx = -rC; dx <= rC; dx++) {
        const arr = this.shCells.get(this.shKey(c0 + dx, z0 + dz));
        if (!arr) continue;
        for (let k = 0; k < arr.length; k++) {
          const idx = arr[k];
          const ddx = this.agentX[idx] - x;
          const ddz = this.agentZ[idx] - z;
          const dSq = ddx * ddx + ddz * ddz;
          if (dSq <= rSq) cb(idx, dSq);
        }
      }
    }
  }

  private stepHazards(dt: number) {
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const h = this.hazards[i];
      h.timeLeft -= dt;
      this.queryNearby(h.x, h.z, h.radius, (idx) => {
        if (this.agentState[idx] !== STATE_ZOMBIE) return;
        if (h.kind === 'gas') {
          this.agentStun[idx] = Math.max(this.agentStun[idx], 0.45);
        } else {
          this.agentHp[idx] -= 56 * dt;
          if (this.agentHp[idx] <= 0) {
            this.agentState[idx] = STATE_DEAD;
            this.budget += 2;
          }
        }
      });
      if (h.timeLeft <= 0) this.hazards.splice(i, 1);
    }
  }

  private stepAgents(dt: number) {
    const maxR = this.city.activeRadius * 0.98;
    const maxRSq = maxR * maxR;
    let wallBroken = false;

    for (let i = 0; i < this.agentCount; i++) {
      const st = this.agentState[i];
      if (st !== STATE_CIVILIAN && st !== STATE_ZOMBIE) continue;

      const x = this.agentX[i];
      const z = this.agentZ[i];

      if (st === STATE_ZOMBIE) {
        if (this.agentStun[i] > 0) {
          this.agentStun[i] -= dt;
          continue;
        }
        const isSwimmer = this.agentSwimmer[i] === 1;

        let bestCiv = -1;
        let bestDSq = 44 * 44;
        this.queryNearby(x, z, 44, (other, dSq) => {
          if (this.agentState[other] === STATE_CIVILIAN && dSq < bestDSq) {
            bestDSq = dSq;
            bestCiv = other;
          }
        });

        if (bestCiv >= 0 && bestDSq < 18) {
          this.agentState[bestCiv] = STATE_ZOMBIE;
          this.agentHp[bestCiv] = LEVEL_CONFIGS[this.level - 1].zombieHp * 35;
          continue;
        }

        let dx = Math.cos(this.agentAngle[i]);
        let dz = Math.sin(this.agentAngle[i]);
        if (bestCiv >= 0) {
          const d = Math.sqrt(bestDSq) + 0.01;
          dx = (this.agentX[bestCiv] - x) / d;
          dz = (this.agentZ[bestCiv] - z) / d;
        } else if (Math.random() < 0.03) {
          this.agentAngle[i] += (Math.random() - 0.5) * 1.6;
        }

        const speed = isSwimmer && this.grid.isWaterAt(x, z) ? 13 : 19;
        const nx = x + dx * speed * dt;
        const nz = z + dz * speed * dt;
        if (nx * nx + nz * nz < maxRSq && this.grid.isWalkableForZombie(nx, nz, isSwimmer)) {
          this.agentX[i] = nx;
          this.agentZ[i] = nz;
        } else if (this.grid.isWalkableForZombie(nx, z, isSwimmer)) {
          this.agentX[i] = nx;
        } else if (this.grid.isWalkableForZombie(x, nz, isSwimmer)) {
          this.agentZ[i] = nz;
        } else {
          const cell = this.grid.getCell(nx, nz);
          if (cell === CELL_WALL || cell === CELL_GATE_CLOSED) {
            const c = this.grid.toCol(nx);
            const r = this.grid.toRow(nz);
            const cIdx = r * this.grid.cols + c;
            if (cell === CELL_WALL) {
              const wid = this.grid.wallOwner[cIdx];
              const w = this.walls.find((ww) => ww.id === wid);
              if (w) {
                w.hp -= 12 * dt;
                if (w.hp <= 0) wallBroken = true;
              }
            } else {
              const gid = this.grid.gateOwner[cIdx];
              const g = this.gates.find((gg) => gg.id === gid);
              if (g) {
                g.hp -= 14 * dt;
                if (g.hp <= 0) wallBroken = true;
              }
            }
          }
          this.agentAngle[i] += Math.PI * 0.65;
        }
      } else {
        // CIVILIAN: check Turquoise Safe Building evacuation!
        let saved = false;
        for (const sb of this.safeBuildings) {
          if (x >= sb.minX - 10 && x <= sb.maxX + 10 && z >= sb.minZ - 10 && z <= sb.maxZ + 10) {
            this.agentState[i] = STATE_SAVED;
            this.civiliansSafe++;
            this.budget += 1;
            saved = true;
            break;
          }
        }
        if (saved) continue;

        let dirX = 0;
        let dirZ = 0;
        let speedBoost = 1.0;

        // 1. Directional EVAC CORRIDOR sprint!
        let inCorridor = false;
        for (const cor of this.corridors) {
          if (pointNearSegment(x, z, cor.x1, cor.z1, cor.x2, cor.z2) < cor.width) {
            dirX = cor.dirX;
            dirZ = cor.dirZ;
            speedBoost = 1.55;
            inCorridor = true;
            break;
          }
        }

        // 2. HOLD zone pull
        if (!inCorridor) {
          let inHold = false;
          for (const hz of this.holdZones) {
            const d = Math.hypot(hz.x - x, hz.z - z);
            if (d < hz.outerRadius) {
              inHold = true;
              if (d > hz.innerRadius * 0.7) {
                dirX = (hz.x - x) / (d + 0.01);
                dirZ = (hz.z - z) / (d + 0.01);
              }
              break;
            }
          }
          if (!inHold) {
            const flow = this.grid.sampleFlow(x, z);
            dirX = flow.fx;
            dirZ = flow.fz;
            if (dirX === 0 && dirZ === 0) {
              if (Math.random() < 0.04) this.agentAngle[i] += (Math.random() - 0.5) * 1.4;
              dirX = Math.cos(this.agentAngle[i]) * 0.5;
              dirZ = Math.sin(this.agentAngle[i]) * 0.5;
            }
          }
        }

        // Flee nearby zombies
        let threatX = 0;
        let threatZ = 0;
        this.queryNearby(x, z, 26, (other, dSq) => {
          if (this.agentState[other] === STATE_ZOMBIE && dSq > 0.1) {
            const d = Math.sqrt(dSq);
            threatX += (x - this.agentX[other]) / d;
            threatZ += (z - this.agentZ[other]) / d;
          }
        });
        dirX += threatX * 1.35;
        dirZ += threatZ * 1.35;

        const len = Math.hypot(dirX, dirZ);
        if (len > 0.01) {
          const sp = (threatX !== 0 || threatZ !== 0 ? 17 : 13.5) * speedBoost;
          const nx = x + (dirX / len) * sp * dt;
          const nz = z + (dirZ / len) * sp * dt;
          if (nx * nx + nz * nz < maxRSq && this.grid.isWalkableForCivilian(nx, nz)) {
            this.agentX[i] = nx;
            this.agentZ[i] = nz;
          } else if (this.grid.isWalkableForCivilian(nx, z)) {
            this.agentX[i] = nx;
          } else if (this.grid.isWalkableForCivilian(x, nz)) {
            this.agentZ[i] = nz;
          }
        }
      }
    }

    if (wallBroken) {
      this.walls = this.walls.filter((w) => w.hp > 0);
      this.gates = this.gates.filter((g) => g.hp > 0);
      this.grid.rebuildDynamic(this.walls, this.gates, this.safeBuildings, this.holdZones, this.broadcasts);
      this.onMapEntitiesChanged?.();
      this.onToast?.('PERIMETR PROLOMEN!', 'danger');
    }
  }

  private stepUnitMovement(dt: number) {
    for (const u of this.units) {
      if (u.moveSpeed <= 0) continue;

      // APC auto-returns to nearest Safe Building when out of ammo!
      if (u.kind === 'apc' && u.ammo <= 0 && !u.isReturningToReload && this.safeBuildings.length > 0) {
        let bestSb = this.safeBuildings[0];
        let bestD = Infinity;
        for (const sb of this.safeBuildings) {
          const d = Math.hypot(sb.center.x - u.x, sb.center.z - u.z);
          if (d < bestD) {
            bestD = d;
            bestSb = sb;
          }
        }
        const spot = this.grid.findNearestStreet(bestSb.center.x, bestSb.center.z, 55);
        if (spot) {
          u.targetX = spot.x;
          u.targetZ = spot.z;
          u.isReturningToReload = true;
          this.onToast?.('APC se vrací do Safe zóny přebít munici!', 'info');
        }
      }

      if (u.targetX !== null && u.targetZ !== null) {
        const dx = u.targetX - u.x;
        const dz = u.targetZ - u.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 6) {
          u.targetX = null;
          u.targetZ = null;
          if (u.isReturningToReload) {
            u.ammo = u.maxAmmo;
            u.reloadTimer = 0;
            u.isReturningToReload = false;
            this.onToast?.('APC přebito a připraveno k boji!', 'success');
          }
        } else {
          const step = Math.min(dist, u.moveSpeed * dt);
          const nx = u.x + (dx / dist) * step;
          const nz = u.z + (dz / dist) * step;
          if (this.grid.isWalkableForCivilian(nx, nz)) {
            u.x = nx;
            u.z = nz;
            u.angle = Math.atan2(dx, dz);
          } else {
            u.targetX = null;
            u.targetZ = null;
          }
        }
      }
    }
  }

  private stepUnits(dt: number) {
    for (const u of this.units) {
      // Handle ammo reload timer
      if (u.reloadTimer > 0) {
        u.reloadTimer -= dt;
        if (u.reloadTimer <= 0) {
          u.reloadTimer = 0;
          u.ammo = u.maxAmmo;
        }
        continue;
      }

      if (u.ammo <= 0) {
        if (u.kind === 'apc') continue; // APC drives back to safe zone
        if (u.reloadsLeft === -1 || u.reloadsLeft > 0) {
          if (u.reloadsLeft > 0) u.reloadsLeft--;
          u.reloadTimer = u.reloadDuration;
        }
        continue;
      }

      if (u.cooldown > 0) {
        u.cooldown -= dt;
        continue;
      }

      let bestZ = -1;
      let bestDSq = u.range * u.range;
      this.queryNearby(u.x, u.z, u.range, (idx, dSq) => {
        if (this.agentState[idx] !== STATE_ZOMBIE) return;
        if ((u.kind === 'mortar' || u.kind === 'fire_mortar' || u.kind === 'howitzer') && dSq < 28 * 28) return;
        if (dSq < bestDSq) {
          bestDSq = dSq;
          bestZ = idx;
        }
      });

      if (bestZ < 0) continue;
      const tx = this.agentX[bestZ];
      const tz = this.agentZ[bestZ];

      if ((u.kind === 'turret' || u.kind === 'apc' || u.kind === 'militia') && !this.grid.hasLineOfSight(u.x, u.z, tx, tz)) {
        u.cooldown = 0.15;
        continue;
      }

      u.angle = Math.atan2(tx - u.x, tz - u.z);
      u.cooldown = 1 / u.fireRate;
      u.ammo = Math.max(0, u.ammo - 1);

      if (
        u.kind === 'mortar' ||
        u.kind === 'fire_mortar' ||
        u.kind === 'howitzer' ||
        u.kind === 'battleship' ||
        u.kind === 'tank'
      ) {
        const dist = Math.sqrt(bestDSq);
        this.shells.push({
          id: this.nextId++,
          startX: u.x,
          startY: u.y + 4,
          startZ: u.z,
          targetX: tx + (Math.random() - 0.5) * (u.kind === 'tank' ? 3 : 8),
          targetZ: tz + (Math.random() - 0.5) * (u.kind === 'tank' ? 3 : 8),
          progress: 0,
          duration: u.kind === 'tank' ? 0.28 : Math.max(0.6, Math.min(1.6, dist / 150)),
          damage: u.damage,
          splashRadius: u.splashRadius,
          kind: u.kind,
          ownerUnitId: u.id,
        });
        this.sound.playShot('sniper');
      } else {
        this.agentHp[bestZ] -= u.damage;
        if (this.agentHp[bestZ] <= 0) {
          this.agentState[bestZ] = STATE_DEAD;
          u.kills++;
          this.budget += 2;
        }
        this.tracers.push({
          x1: u.x,
          y1: u.y + 3,
          z1: u.z,
          x2: tx,
          y2: 1.5,
          z2: tz,
          color: u.kind === 'garrison' ? 0x38bdf8 : u.kind === 'militia' ? 0x34d399 : 0xfacc15,
          life: 0.09,
          maxLife: 0.09,
        });
        this.sound.playShot(u.kind === 'turret' || u.kind === 'apc' ? 'turret' : 'rifle');
      }
    }
  }

  private stepShells(dt: number) {
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.progress += dt / s.duration;
      if (s.progress >= 1) {
        const owner = this.units.find((u) => u.id === s.ownerUnitId);
        this.applyExplosion(
          s.targetX,
          s.targetZ,
          s.splashRadius,
          s.damage,
          s.kind === 'howitzer' || s.kind === 'battleship',
          owner
        );
        if (s.kind === 'fire_mortar') {
          this.hazards.push({
            id: this.nextId++,
            kind: 'fire',
            x: s.targetX,
            z: s.targetZ,
            radius: s.splashRadius * 0.9,
            timeLeft: 7,
            maxTime: 7,
          });
        }
        this.shells.splice(i, 1);
      }
    }
  }

  private stepAirstrikes(dt: number) {
    for (let i = this.airstrikes.length - 1; i >= 0; i--) {
      const run = this.airstrikes[i];
      run.progress += dt / run.duration;
      if (run.progress >= 0.28 && run.bombsDropped < run.totalBombs) {
        const exp = Math.min(run.totalBombs, Math.floor(((run.progress - 0.28) / 0.44) * run.totalBombs) + 1);
        while (run.bombsDropped < exp) {
          const frac = 0.28 + (run.bombsDropped / (run.totalBombs - 1)) * 0.44;
          const bx = run.startX + (run.endX - run.startX) * frac;
          const bz = run.startZ + (run.endZ - run.startZ) * frac;
          this.applyExplosion(bx, bz, 40, 230, true);
          run.bombsDropped++;
        }
      }
      if (run.progress >= 1) this.airstrikes.splice(i, 1);
    }
  }

  private applyExplosion(x: number, z: number, radius: number, damage: number, heavy: boolean, owner?: Unit) {
    this.explosions.push({
      x,
      y: 2,
      z,
      radius,
      life: heavy ? 0.55 : 0.38,
      maxLife: heavy ? 0.55 : 0.38,
      color: heavy ? 0xff4422 : 0xff9922,
    });
    this.sound.playExplosion(heavy);
    this.queryNearby(x, z, radius, (idx) => {
      const st = this.agentState[idx];
      if (st === STATE_ZOMBIE) {
        this.agentHp[idx] -= damage;
        if (this.agentHp[idx] <= 0) {
          this.agentState[idx] = STATE_DEAD;
          if (owner) owner.kills++;
          this.budget += 2;
        }
      } else if (st === STATE_CIVILIAN && Math.random() < 0.3) {
        this.agentState[idx] = STATE_DEAD;
      }
    });
  }

  private recountAgents() {
    let civ = 0;
    let zom = 0;
    for (let i = 0; i < this.agentCount; i++) {
      const st = this.agentState[i];
      if (st === STATE_CIVILIAN) civ++;
      else if (st === STATE_ZOMBIE) zom++;
    }
    this.civiliansAlive = civ;
    this.zombiesAlive = zom;
  }

  private checkLevelEnd() {
    if (this.elapsed < 2) return;
    const cfg = LEVEL_CONFIGS[this.level - 1];
    const safePct = this.civiliansStart > 0 ? Math.round((this.civiliansSafe / this.civiliansStart) * 100) : 0;

    if (this.zombiesAlive === 0 || (this.civiliansAlive === 0 && safePct >= cfg.needSafePct)) {
      this.civiliansSafe += this.civiliansAlive;
      this.skillPoints += 1;
      this.totalSkillPointsEarned += 1;
      this.phase = 'level_complete';
      this.onLevelEnded?.(true);
    } else if (this.civiliansAlive === 0 && safePct < cfg.needSafePct) {
      this.phase = 'defeat';
      this.onLevelEnded?.(false);
    }
  }

  private updateFX(dt: number) {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      this.tracers[i].life -= dt;
      if (this.tracers[i].life <= 0) this.tracers.splice(i, 1);
    }
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      this.explosions[i].life -= dt;
      if (this.explosions[i].life <= 0) this.explosions.splice(i, 1);
    }
  }

  public getHudSnapshot(): HudSnapshot {
    const cfg = LEVEL_CONFIGS[this.level - 1];
    const safePct = this.civiliansStart > 0 ? Math.round((this.civiliansSafe / this.civiliansStart) * 100) : 0;
    const leftPct =
      this.civiliansStart > 0
        ? Math.round(((this.civiliansAlive + this.civiliansSafe) / this.civiliansStart) * 100)
        : 0;

    const kinds: Array<{ kind: UnitKind; label: string }> = [
      { kind: 'garrison', label: 'Garrison' },
      { kind: 'turret', label: 'Věž' },
      { kind: 'mortar', label: 'Minomet' },
      { kind: 'fire_mortar', label: 'Záp. min.' },
      { kind: 'howitzer', label: 'Houfnice' },
      { kind: 'battleship', label: 'Říční loď' },
      { kind: 'apc', label: 'APC / Tank' },
    ];
    const killStats: KillStatsRow[] = kinds.map(({ kind, label }) => {
      let units = 0;
      let kills = 0;
      for (const u of this.units) {
        if (u.kind === kind || (kind === 'apc' && u.kind === 'tank')) {
          units++;
          kills += u.kills;
        }
      }
      return { kind, label, units, kills };
    });

    const garrisonCount = this.units.filter((u) => u.kind === 'garrison').length;
    const covPct = Math.min(28, Math.round(garrisonCount * 2.2 + this.walls.length * 1.1));

    return {
      phase: this.phase,
      cityName: this.city.name,
      level: this.level,
      maxLevel: this.maxLevel,
      budget: this.budget,
      skillPoints: this.skillPoints,
      totalSkillPointsEarned: this.totalSkillPointsEarned,
      unlockedTools: this.unlockedTools,
      upgrades: this.upgrades,
      civiliansStart: this.civiliansStart,
      civiliansAlive: this.civiliansAlive,
      civiliansSafe: this.civiliansSafe,
      civiliansSafePct: safePct,
      civiliansLeftPct: leftPct,
      needSafePct: cfg.needSafePct,
      zonesSecured: Math.min(cfg.zones, this.safeBuildings.length + Math.floor(garrisonCount / 2)),
      zonesTotal: cfg.zones,
      coveragePct: covPct,
      maxCoveragePct: 28,
      zombiesAlive: this.zombiesAlive,
      zombieHealth: cfg.zombieHp,
      elapsed: this.elapsed,
      speed: this.speed,
      gasCooldown: this.gasCooldown,
      callToArmsCooldown: this.callToArmsCooldown,
      airstrikeCooldown: this.airstrikeCooldown,
      selectedUnit: this.units.find((u) => u.id === this.selectedUnitId) ?? null,
      killStats,
    };
  }
}

function pointNearSegment(px: number, pz: number, x1: number, z1: number, x2: number, z2: number): number {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) return Math.hypot(px - x1, pz - z1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (pz - z1) * dz) / lenSq));
  return Math.hypot(px - (x1 + t * dx), pz - (z1 + t * dz));
}
