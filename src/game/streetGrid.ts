import {
  BroadcastTower,
  BuildingData,
  GateStructure,
  HoldZone,
  Vec2,
  VectorCityMap,
  WallSegment,
} from '../types';

export const CELL_WALKABLE = 0;
export const CELL_BUILDING = 1;
export const CELL_WATER = 2;
export const CELL_WALL = 3;
export const CELL_GATE_OPEN = 4;
export const CELL_GATE_CLOSED = 5;

export class StreetGrid {
  public readonly worldSize: number;
  public readonly halfSize: number;
  public readonly cellSize = 4;
  public readonly cols: number;
  public readonly rows: number;

  private baseCells: Uint8Array;
  private dynCells: Uint8Array;
  public wallOwner: Int32Array;
  public gateOwner: Int32Array;

  private safeDist: Int32Array;
  private flowX: Int8Array;
  private flowZ: Int8Array;
  private queue: Int32Array;
  public hasFlow = false;

  private buildings: BuildingData[];

  constructor(city: VectorCityMap) {
    this.worldSize = city.worldSize;
    this.halfSize = city.worldSize / 2;
    this.cols = Math.ceil(this.worldSize / this.cellSize);
    this.rows = Math.ceil(this.worldSize / this.cellSize);
    this.buildings = city.buildings;

    const total = this.cols * this.rows;
    this.baseCells = new Uint8Array(total);
    this.dynCells = new Uint8Array(total);
    this.wallOwner = new Int32Array(total).fill(-1);
    this.gateOwner = new Int32Array(total).fill(-1);

    this.safeDist = new Int32Array(total);
    this.flowX = new Int8Array(total);
    this.flowZ = new Int8Array(total);
    this.queue = new Int32Array(total);

    this.rasterizeBase(city);
    this.dynCells.set(this.baseCells);
  }

  private rasterizeBase(city: VectorCityMap) {
    // 1. Water (respecting river island holes!)
    for (const w of city.water) {
      this.rasterizePoly(w.points, CELL_WATER, w.holes);
    }
    // 2. Bridges carve walkable crossings over water!
    for (const r of city.roads) {
      if (!r.isBridge) continue;
      for (let i = 0; i < r.points.length - 1; i++) {
        this.rasterizeSegment(
          r.points[i].x,
          r.points[i].z,
          r.points[i + 1].x,
          r.points[i + 1].z,
          r.width * 0.65,
          CELL_WALKABLE
        );
      }
    }
    // 3. 3D Buildings (respecting courtyard holes!)
    for (const b of city.buildings) {
      this.rasterizePoly(b.points, CELL_BUILDING, b.holes);
    }
  }

  private rasterizePoly(pts: Vec2[], val: number, holes?: Vec2[][]) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const c0 = Math.max(0, this.toCol(minX));
    const c1 = Math.min(this.cols - 1, this.toCol(maxX));
    const r0 = Math.max(0, this.toRow(minZ));
    const r1 = Math.min(this.rows - 1, this.toRow(maxZ));

    for (let r = r0; r <= r1; r++) {
      const wz = this.rowToWorld(r);
      for (let c = c0; c <= c1; c++) {
        const wx = this.colToWorld(c);
        if (!pointInPoly(wx, wz, pts)) continue;
        if (holes && holes.some((h) => pointInPoly(wx, wz, h))) continue;
        this.baseCells[r * this.cols + c] = val;
      }
    }
  }

  private rasterizeSegment(x1: number, z1: number, x2: number, z2: number, radius: number, val: number) {
    const dist = Math.hypot(x2 - x1, z2 - z1);
    const steps = Math.max(2, Math.ceil(dist / 2.5));
    const radCells = Math.max(1, Math.ceil(radius / this.cellSize));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const cc = this.toCol(x1 + (x2 - x1) * t);
      const cr = this.toRow(z1 + (z2 - z1) * t);
      for (let dr = -radCells; dr <= radCells; dr++) {
        for (let dc = -radCells; dc <= radCells; dc++) {
          const c = cc + dc;
          const r = cr + dr;
          if (c >= 0 && c < this.cols && r >= 0 && r < this.rows) {
            this.baseCells[r * this.cols + c] = val;
          }
        }
      }
    }
  }

  public toCol(x: number): number {
    return Math.floor((x + this.halfSize) / this.cellSize);
  }

  public toRow(z: number): number {
    return Math.floor((z + this.halfSize) / this.cellSize);
  }

  public colToWorld(c: number): number {
    return (c + 0.5) * this.cellSize - this.halfSize;
  }

  public rowToWorld(r: number): number {
    return (r + 0.5) * this.cellSize - this.halfSize;
  }

  public getCell(x: number, z: number): number {
    const c = this.toCol(x);
    const r = this.toRow(z);
    if (c < 0 || c >= this.cols || r < 0 || r >= this.rows) return CELL_BUILDING;
    return this.dynCells[r * this.cols + c];
  }

  public isWaterAt(x: number, z: number): boolean {
    const c = this.toCol(x);
    const r = this.toRow(z);
    if (c < 0 || c >= this.cols || r < 0 || r >= this.rows) return false;
    return this.baseCells[r * this.cols + c] === CELL_WATER;
  }

  public isWalkableForCivilian(x: number, z: number): boolean {
    const cell = this.getCell(x, z);
    return cell === CELL_WALKABLE || cell === CELL_GATE_OPEN;
  }

  public isWalkableForZombie(x: number, z: number, isSwimmer = false): boolean {
    const cell = this.getCell(x, z);
    if (isSwimmer && cell === CELL_WATER) return true;
    return cell === CELL_WALKABLE || cell === CELL_GATE_OPEN;
  }

  public getBuildingAt(x: number, z: number): BuildingData | null {
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      if (!pointInPoly(x, z, b.points)) continue;
      if (b.holes && b.holes.some((h) => pointInPoly(x, z, h))) continue;
      return b;
    }
    return null;
  }

  public hasLineOfSight(x1: number, z1: number, x2: number, z2: number): boolean {
    const dist = Math.hypot(x2 - x1, z2 - z1);
    const steps = Math.max(2, Math.ceil(dist / 6));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const c = this.toCol(x1 + (x2 - x1) * t);
      const r = this.toRow(z1 + (z2 - z1) * t);
      if (c < 0 || c >= this.cols || r < 0 || r >= this.rows) return false;
      if (this.baseCells[r * this.cols + c] === CELL_BUILDING) return false;
    }
    return true;
  }

  public rebuildDynamic(
    walls: WallSegment[],
    gates: GateStructure[],
    safeBuildings: BuildingData[],
    holdZones: HoldZone[],
    broadcasts: BroadcastTower[]
  ) {
    this.dynCells.set(this.baseCells);
    this.wallOwner.fill(-1);
    this.gateOwner.fill(-1);

    for (const w of walls) {
      if (w.hp <= 0) continue;
      const dist = Math.hypot(w.x2 - w.x1, w.z2 - w.z1);
      const steps = Math.max(2, Math.ceil(dist / 2.2));
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const c = this.toCol(w.x1 + (w.x2 - w.x1) * t);
        const r = this.toRow(w.z1 + (w.z2 - w.z1) * t);
        if (c < 0 || c >= this.cols || r < 0 || r >= this.rows) continue;
        const idx = r * this.cols + c;
        if (this.baseCells[idx] === CELL_WALKABLE) {
          this.dynCells[idx] = CELL_WALL;
          this.wallOwner[idx] = w.id;
        }
      }
    }

    for (const g of gates) {
      if (g.hp <= 0) continue;
      const cc = this.toCol(g.x);
      const cr = this.toRow(g.z);
      const rad = Math.max(1, Math.ceil(g.radius / this.cellSize));
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          const c = cc + dc;
          const r = cr + dr;
          if (c < 0 || c >= this.cols || r < 0 || r >= this.rows) continue;
          if (dc * dc + dr * dr > rad * rad) continue;
          const idx = r * this.cols + c;
          if (this.baseCells[idx] === CELL_WALKABLE) {
            this.dynCells[idx] = g.isOpen ? CELL_GATE_OPEN : CELL_GATE_CLOSED;
            this.gateOwner[idx] = g.id;
            this.wallOwner[idx] = -1;
          }
        }
      }
    }

    this.computeSafeFlow(safeBuildings, holdZones, broadcasts);
  }

  private computeSafeFlow(safeBuildings: BuildingData[], holdZones: HoldZone[], broadcasts: BroadcastTower[]) {
    this.safeDist.fill(-1);
    this.flowX.fill(0);
    this.flowZ.fill(0);

    let head = 0;
    let tail = 0;

    const seedArea = (c0: number, c1: number, r0: number, r1: number) => {
      for (let r = Math.max(0, r0); r <= Math.min(this.rows - 1, r1); r++) {
        for (let c = Math.max(0, c0); c <= Math.min(this.cols - 1, c1); c++) {
          const idx = r * this.cols + c;
          if (this.dynCells[idx] === CELL_WALKABLE && this.safeDist[idx] === -1) {
            this.safeDist[idx] = 0;
            this.queue[tail++] = idx;
          }
        }
      }
    };

    for (const b of safeBuildings) {
      seedArea(this.toCol(b.minX) - 2, this.toCol(b.maxX) + 2, this.toRow(b.minZ) - 2, this.toRow(b.maxZ) + 2);
    }
    for (const hz of holdZones) {
      const cc = this.toCol(hz.x);
      const cr = this.toRow(hz.z);
      seedArea(cc - 2, cc + 2, cr - 2, cr + 2);
    }
    for (const bc of broadcasts) {
      const cc = this.toCol(bc.x);
      const cr = this.toRow(bc.z);
      seedArea(cc - 2, cc + 2, cr - 2, cr + 2);
    }

    this.hasFlow = tail > 0;
    if (!this.hasFlow) return;

    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];

    while (head < tail) {
      const cur = this.queue[head++];
      const cr = Math.floor(cur / this.cols);
      const cc = cur - cr * this.cols;
      const nd = this.safeDist[cur] + 1;
      for (let d = 0; d < 4; d++) {
        const nc = cc + dirs[d][0];
        const nr = cr + dirs[d][1];
        if (nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows) continue;
        const nIdx = nr * this.cols + nc;
        if (this.safeDist[nIdx] !== -1) continue;
        const cell = this.dynCells[nIdx];
        if (cell !== CELL_WALKABLE && cell !== CELL_GATE_OPEN) continue;
        this.safeDist[nIdx] = nd;
        this.queue[tail++] = nIdx;
      }
    }

    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const idx = r * this.cols + c;
        const d0 = this.safeDist[idx];
        if (d0 <= 0) continue;
        let bestD = d0;
        let bx = 0;
        let bz = 0;
        for (let d = 0; d < 4; d++) {
          const nc = c + dirs[d][0];
          const nr = r + dirs[d][1];
          if (nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows) continue;
          const nd = this.safeDist[nr * this.cols + nc];
          if (nd >= 0 && nd < bestD) {
            bestD = nd;
            bx = dirs[d][0];
            bz = dirs[d][1];
          }
        }
        this.flowX[idx] = bx;
        this.flowZ[idx] = bz;
      }
    }
  }

  public sampleFlow(x: number, z: number): { fx: number; fz: number } {
    if (!this.hasFlow) return { fx: 0, fz: 0 };
    const c = this.toCol(x);
    const r = this.toRow(z);
    if (c < 0 || c >= this.cols || r < 0 || r >= this.rows) return { fx: 0, fz: 0 };
    const idx = r * this.cols + c;
    return { fx: this.flowX[idx], fz: this.flowZ[idx] };
  }

  public findRandomStreetInCircle(radius: number, attempts = 60): Vec2 | null {
    for (let i = 0; i < attempts; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * radius;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (this.getCell(x, z) === CELL_WALKABLE) return { x, z };
    }
    return null;
  }

  public findNearestStreet(x: number, z: number, maxRad = 45): Vec2 | null {
    if (this.getCell(x, z) === CELL_WALKABLE) return { x, z };
    for (let r = 4; r <= maxRad; r += 4) {
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        const tx = x + Math.cos(ang) * r;
        const tz = z + Math.sin(ang) * r;
        if (this.getCell(tx, tz) === CELL_WALKABLE) return { x: tx, z: tz };
      }
    }
    return null;
  }
}

export function pointInPoly(x: number, z: number, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, zi = poly[i].z;
    const xj = poly[j].x, zj = poly[j].z;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi) {
      inside = !inside;
    }
  }
  return inside;
}
