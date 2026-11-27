import { AreaData, BuildingData, RoadData, Vec2, VectorCityMap } from '../types';

const OVERPASS_ENDPOINTS = [
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.osm.ch/api/interpreter',
];

const DB_NAME = 'containment_vector_cities_v2';
const STORE_NAME = 'cities';

interface CompactCityJson {
  name: string;
  worldSize: number;
  buildings: Array<{ id: string; p: [number, number][]; h: number; holes?: [number, number][][] }>;
  roads: Array<{ p: [number, number][]; w: number; br?: number }>;
  parks: Array<{ p: [number, number][]; holes?: [number, number][][] }>;
  water: Array<{ p: [number, number][]; holes?: [number, number][][] }>;
}

interface OsmNode {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
}
interface OsmWay {
  type: 'way';
  id: number;
  nodes: number[];
  tags?: Record<string, string>;
}
interface OsmRel {
  type: 'relation';
  id: number;
  members?: Array<{ type: string; ref: number; role: string }>;
  tags?: Record<string, string>;
}

function latLonToLocal(lat: number, lon: number, oLat: number, oLon: number): Vec2 {
  const mLat = 111320;
  const mLon = 111320 * Math.cos((oLat * Math.PI) / 180);
  return { x: (lon - oLon) * mLon, z: -(lat - oLat) * mLat };
}

function polygonArea(pts: Vec2[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    a += (pts[j].x + pts[i].x) * (pts[j].z - pts[i].z);
  }
  return Math.abs(a * 0.5);
}

function computeBuildingMeta(id: string, pts: Vec2[], height: number, holes?: Vec2[][]): BuildingData {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, sx = 0, sz = 0;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
    sx += p.x;
    sz += p.z;
  }
  let area = Math.max(40, polygonArea(pts));
  if (holes) {
    for (const h of holes) area = Math.max(40, area - polygonArea(h));
  }
  const garrisonCost = Math.max(20, Math.min(120, Math.round(22 + Math.sqrt(area) * 1.35)));
  return {
    id,
    points: pts,
    holes: holes && holes.length ? holes : undefined,
    height,
    area,
    garrisonCost,
    center: { x: sx / pts.length, z: sz / pts.length },
    minX,
    maxX,
    minZ,
    maxZ,
    role: 'normal',
    garrisonUnitId: null,
  };
}

function inflateCompactCity(raw: CompactCityJson, activeRadius: number): VectorCityMap {
  const toPts = (arr: [number, number][]): Vec2[] => arr.map(([x, z]) => ({ x, z }));
  const buildings: BuildingData[] = [];
  for (const b of raw.buildings) {
    const pts = toPts(b.p);
    if (pts.length < 3) continue;
    const holes = b.holes ? b.holes.map(toPts).filter((h) => h.length >= 3) : undefined;
    buildings.push(computeBuildingMeta(b.id, pts, b.h, holes));
  }
  const roads: RoadData[] = raw.roads.map((r) => ({
    points: toPts(r.p),
    width: r.w,
    isBridge: r.br === 1,
  }));
  const parks: AreaData[] = raw.parks.map((p) => ({
    points: toPts(p.p),
    holes: p.holes ? p.holes.map(toPts) : undefined,
  }));
  const water: AreaData[] = raw.water.map((w) => ({
    points: toPts(w.p),
    holes: w.holes ? w.holes.map(toPts) : undefined,
  }));

  return {
    name: raw.name,
    worldSize: raw.worldSize,
    activeRadius,
    isProcedural: false,
    buildings,
    roads,
    parks,
    water,
  };
}

async function openCityDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return null;
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) {
          req.result.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function getCachedCity(key: string): Promise<VectorCityMap | null> {
  const db = await openCityDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as VectorCityMap) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function setCachedCity(key: string, city: VectorCityMap) {
  const db = await openCityDb();
  if (!db) return;
  try {
    db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).put(city, key);
  } catch {
    // ignore quota
  }
}

export async function geocodeCity(query: string): Promise<{ name: string; lat: number; lon: number } | null> {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    clearTimeout(t);
    if (!res.ok) return null;
    const data = (await res.json()) as Array<{ display_name: string; lat: string; lon: string }>;
    if (!data?.length) return null;
    return {
      name: data[0].display_name.split(',')[0].toUpperCase(),
      lat: parseFloat(data[0].lat),
      lon: parseFloat(data[0].lon),
    };
  } catch {
    return null;
  }
}

export async function loadVectorCity(
  name: string,
  lat: number,
  lon: number,
  activeRadius: number,
  bundledMap?: string,
  onStatus?: (msg: string) => void
): Promise<VectorCityMap> {
  // 1. Instant bundled real OSM vector city (e.g. ./maps/prague.json — 0.2s, 100% real Prague!)
  if (bundledMap) {
    try {
      onStatus?.(`Načítám autentická vektorová data: ${name}...`);
      const res = await fetch(bundledMap);
      if (res.ok) {
        const raw = (await res.json()) as CompactCityJson;
        if (raw.buildings && raw.buildings.length > 100) {
          return inflateCompactCity(raw, activeRadius);
        }
      }
    } catch {
      // fall through to live Overpass
    }
  }

  // 2. IndexedDB cache for previously fetched cities
  const cacheKey = `${name}_${lat.toFixed(3)}_${lon.toFixed(3)}`;
  const cached = await getCachedCity(cacheKey);
  if (cached && cached.buildings.length > 60) {
    cached.activeRadius = activeRadius;
    return cached;
  }

  // 3. Live Overpass API with multipolygon courtyards & islands
  const radiusMeters = 850;
  const dLat = radiusMeters / 111320;
  const dLon = radiusMeters / (111320 * Math.cos((lat * Math.PI) / 180));
  const s = (lat - dLat).toFixed(5);
  const w = (lon - dLon).toFixed(5);
  const n = (lat + dLat).toFixed(5);
  const e = (lon + dLon).toFixed(5);

  const query = `
[out:json][timeout:16];
(
  way["building"](${s},${w},${n},${e});
  relation["building"](${s},${w},${n},${e});
  way["highway"~"^(primary|secondary|tertiary|residential|unclassified|pedestrian|living_street|trunk)$"](${s},${w},${n},${e});
  way["leisure"~"^(park|garden)$"](${s},${w},${n},${e});
  way["landuse"~"^(grass|meadow|forest|recreation_ground)$"](${s},${w},${n},${e});
  way["natural"="water"](${s},${w},${n},${e});
  relation["natural"="water"](${s},${w},${n},${e});
  way["waterway"="riverbank"](${s},${w},${n},${e});
);
out body;
>;
out skel qt;`.trim();

  for (let i = 0; i < OVERPASS_ENDPOINTS.length; i++) {
    try {
      onStatus?.(`Stahuji reálná OSM data (${i + 1}/${OVERPASS_ENDPOINTS.length})...`);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 14000);
      const res = await fetch(OVERPASS_ENDPOINTS[i], {
        method: 'POST',
        body: `data=${encodeURIComponent(query)}`,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      onStatus?.('Zpracovávám reálné bloky, vnitrobloky a mosty...');
      const json = (await res.json()) as { elements?: Array<OsmNode | OsmWay | OsmRel> };
      if (!json.elements?.length) continue;

      const parsed = parseOsmVectorCity(name, lat, lon, activeRadius, json.elements);
      if (parsed.buildings.length >= 60) {
        setCachedCity(cacheKey, parsed);
        return parsed;
      }
    } catch {
      // try next mirror
    }
  }

  onStatus?.('Generuji organické evropské město (offline záloha)...');
  return generateOrganicEuropeanCity(name, activeRadius);
}

function stitchRings(wayNodeLists: number[][], nodeMap: Map<number, Vec2>): Vec2[][] {
  const segs = wayNodeLists
    .map((nds) => nds.map((id) => nodeMap.get(id)).filter((p): p is Vec2 => !!p))
    .filter((pts) => pts.length >= 2);
  const rings: Vec2[][] = [];
  const used = new Array(segs.length).fill(false);
  const same = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z) < 0.9;

  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    let ring = [...segs[i]];
    let changed = true;
    while (changed && !same(ring[0], ring[ring.length - 1])) {
      changed = false;
      for (let j = 0; j < segs.length; j++) {
        if (used[j]) continue;
        const s = segs[j];
        if (same(ring[ring.length - 1], s[0])) {
          ring.push(...s.slice(1));
          used[j] = true;
          changed = true;
        } else if (same(ring[ring.length - 1], s[s.length - 1])) {
          ring.push(...s.slice(0, -1).reverse());
          used[j] = true;
          changed = true;
        } else if (same(ring[0], s[s.length - 1])) {
          ring = [...s.slice(0, -1), ...ring];
          used[j] = true;
          changed = true;
        } else if (same(ring[0], s[0])) {
          ring = [...s.slice(1).reverse(), ...ring];
          used[j] = true;
          changed = true;
        }
      }
    }
    if (ring.length >= 4 && same(ring[0], ring[ring.length - 1])) ring.pop();
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

function parseOsmVectorCity(
  name: string,
  oLat: number,
  oLon: number,
  activeRadius: number,
  elements: Array<OsmNode | OsmWay | OsmRel>
): VectorCityMap {
  const worldSize = 1750;
  const half = worldSize / 2;
  const nodes = new Map<number, Vec2>();
  const wayMap = new Map<number, OsmWay>();
  const ways: OsmWay[] = [];
  const rels: OsmRel[] = [];

  for (const el of elements) {
    if (el.type === 'node') nodes.set(el.id, latLonToLocal(el.lat, el.lon, oLat, oLon));
    else if (el.type === 'way') {
      wayMap.set(el.id, el);
      ways.push(el);
    } else if (el.type === 'relation') rels.push(el);
  }

  const buildings: BuildingData[] = [];
  const roads: RoadData[] = [];
  const parks: AreaData[] = [];
  const water: AreaData[] = [];
  const relUsedWays = new Set<number>();

  const estH = (tags: Record<string, string>, seed: number) => {
    if (tags.height) {
      const h = parseFloat(tags.height);
      if (!Number.isNaN(h) && h > 3) return Math.min(58, h);
    }
    if (tags['building:levels']) {
      const lv = parseFloat(tags['building:levels']);
      if (!Number.isNaN(lv) && lv > 0) return Math.min(55, lv * 3.5 + 3);
    }
    return 12 + (seed % 6) * 2.5;
  };

  for (const rel of rels) {
    const tags = rel.tags || {};
    const isBld = Boolean(tags.building);
    const isWater = tags.natural === 'water' || tags.waterway === 'riverbank';
    if (!isBld && !isWater) continue;

    const outersW: number[][] = [];
    const innersW: number[][] = [];
    for (const m of rel.members || []) {
      if (m.type !== 'way') continue;
      const w = wayMap.get(m.ref);
      if (!w) continue;
      if (m.role === 'inner') innersW.push(w.nodes);
      else outersW.push(w.nodes);
      relUsedWays.add(w.id);
    }
    const outers = stitchRings(outersW, nodes);
    const inners = stitchRings(innersW, nodes);

    for (const outer of outers) {
      if (isBld) {
        const b = computeBuildingMeta(`rb_${rel.id}_${buildings.length}`, outer, estH(tags, rel.id), inners);
        if (b.maxX >= -half && b.minX <= half && b.maxZ >= -half && b.minZ <= half) buildings.push(b);
      } else {
        water.push({ points: outer, holes: inners.length ? inners : undefined });
      }
    }
  }

  for (const way of ways) {
    if (relUsedWays.has(way.id)) continue;
    const tags = way.tags;
    if (!tags || way.nodes.length < 2) continue;
    const pts = way.nodes.map((id) => nodes.get(id)).filter((p): p is Vec2 => !!p);
    if (pts.length < 2) continue;

    if (tags.building && pts.length >= 3) {
      if (pts.length > 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].z - pts[pts.length - 1].z) < 0.4) {
        pts.pop();
      }
      if (pts.length < 3) continue;
      const b = computeBuildingMeta(`b_${way.id}`, pts, estH(tags, way.id));
      if (b.maxX < -half || b.minX > half || b.maxZ < -half || b.minZ > half) continue;
      if (b.maxX - b.minX > 220 || b.maxZ - b.minZ > 220) continue;
      buildings.push(b);
    } else if (tags.highway) {
      const w =
        tags.highway === 'primary' || tags.highway === 'trunk'
          ? 14
          : tags.highway === 'secondary'
          ? 11
          : tags.highway === 'tertiary'
          ? 9
          : 7;
      roads.push({ points: pts, width: w, isBridge: tags.bridge === 'yes' });
    } else if ((tags.natural === 'water' || tags.waterway === 'riverbank') && pts.length >= 3) {
      water.push({ points: pts });
    } else if ((tags.leisure || tags.landuse) && pts.length >= 3) {
      parks.push({ points: pts });
    }
  }

  return {
    name,
    worldSize,
    activeRadius,
    isProcedural: false,
    buildings,
    roads,
    parks,
    water,
  };
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Organic European city fallback (curved river with islands, radial boulevards,
 * and irregular courtyard blocks — never a rigid chessboard!).
 */
export function generateOrganicEuropeanCity(name: string, activeRadius: number): VectorCityMap {
  let seed = 7919;
  for (let i = 0; i < name.length; i++) seed = (seed * 31 + name.charCodeAt(i)) >>> 0;
  const rand = mulberry32(seed);

  const worldSize = 1750;
  const half = worldSize / 2;
  const buildings: BuildingData[] = [];
  const roads: RoadData[] = [];
  const parks: AreaData[] = [];
  const water: AreaData[] = [];

  // Sweeping S-curve river like Vltava with an island hole
  const riverX = (z: number) => -140 + Math.sin(z * 0.0032) * 145 + Math.cos(z * 0.0018) * 55;
  const riverHalf = 56;
  const leftB: Vec2[] = [];
  const rightB: Vec2[] = [];
  for (let z = -half - 30; z <= half + 30; z += 35) {
    const cx = riverX(z);
    leftB.push({ x: cx - riverHalf, z });
    rightB.unshift({ x: cx + riverHalf, z });
  }
  const island: Vec2[] = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    island.push({ x: riverX(180) + Math.cos(a) * 20, z: 180 + Math.sin(a) * 65 });
  }
  water.push({ points: [...leftB, ...rightB], holes: [island] });

  // Radial ring roads + curved bridges
  const ringRadii = [115, 225, 345, 480, 620, 760];
  for (const rad of ringRadii) {
    const pts: Vec2[] = [];
    for (let i = 0; i <= 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const wobble = 1 + Math.sin(a * 3 + rad * 0.01) * 0.08;
      pts.push({ x: Math.cos(a) * rad * wobble, z: Math.sin(a) * rad * wobble });
    }
    roads.push({ points: pts, width: rad < 360 ? 11 : 9, isBridge: true });
  }

  const spokes = 14;
  for (let s = 0; s < spokes; s++) {
    const baseA = (s / spokes) * Math.PI * 2 + (rand() - 0.5) * 0.14;
    const pts: Vec2[] = [];
    for (let r = 45; r <= half; r += 65) {
      const a = baseA + Math.sin(r * 0.004) * 0.09;
      pts.push({ x: Math.cos(a) * r, z: Math.sin(a) * r });
    }
    roads.push({ points: pts, width: s % 2 === 0 ? 12 : 8, isBridge: true });
  }

  // Irregular trapezoidal courtyard blocks between concentric rings & spokes
  let bIdx = 0;
  for (let ri = 0; ri < ringRadii.length - 1; ri++) {
    const r0 = ringRadii[ri] + 10;
    const r1 = ringRadii[ri + 1] - 10;
    const sectors = Math.floor((2 * Math.PI * ((r0 + r1) / 2)) / 78);
    for (let si = 0; si < sectors; si++) {
      const a0 = (si / sectors) * Math.PI * 2 + 0.025;
      const a1 = ((si + 1) / sectors) * Math.PI * 2 - 0.025;
      const midA = (a0 + a1) / 2;
      const midR = (r0 + r1) / 2;
      const cx = Math.cos(midA) * midR;
      const cz = Math.sin(midA) * midR;

      if (Math.abs(cx - riverX(cz)) < riverHalf + 26) continue;

      const pts: Vec2[] = [
        { x: Math.cos(a0) * r0, z: Math.sin(a0) * r0 },
        { x: Math.cos(a1) * r0, z: Math.sin(a1) * r0 },
        { x: Math.cos(a1) * r1, z: Math.sin(a1) * r1 },
        { x: Math.cos(a0) * r1, z: Math.sin(a0) * r1 },
      ];

      if (rand() < 0.14) {
        parks.push({ points: pts });
        continue;
      }

      // Inner courtyard hole for authentic European block look!
      const ir0 = r0 + (r1 - r0) * 0.28;
      const ir1 = r1 - (r1 - r0) * 0.28;
      const ia0 = a0 + (a1 - a0) * 0.24;
      const ia1 = a1 - (a1 - a0) * 0.24;
      const hole: Vec2[] = [
        { x: Math.cos(ia0) * ir0, z: Math.sin(ia0) * ir0 },
        { x: Math.cos(ia1) * ir0, z: Math.sin(ia1) * ir0 },
        { x: Math.cos(ia1) * ir1, z: Math.sin(ia1) * ir1 },
        { x: Math.cos(ia0) * ir1, z: Math.sin(ia0) * ir1 },
      ];

      const h = midR < 320 ? 15 + rand() * 14 : 10 + rand() * 10;
      buildings.push(computeBuildingMeta(`org_${bIdx++}`, pts, h, rand() < 0.72 ? [hole] : undefined));
    }
  }

  return {
    name,
    worldSize,
    activeRadius,
    isProcedural: true,
    buildings,
    roads,
    parks,
    water,
  };
}
