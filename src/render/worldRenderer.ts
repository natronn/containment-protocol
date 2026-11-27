import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GameEngine, MAX_AGENTS, STATE_CIVILIAN, STATE_ZOMBIE } from '../game/gameEngine';
import { BuildingData, TOOL_SPECS, ToolId, Vec2, VectorCityMap } from '../types';

export type VisionMode = 'standard' | 'thermal' | 'density';

export interface BuildingPriceTag {
  id: string;
  cost: number;
  screenX: number;
  screenY: number;
  isHovered: boolean;
  canAfford: boolean;
}

export class WorldRenderer {
  private container: HTMLElement;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private hemiLight: THREE.HemisphereLight;
  private sunLight: THREE.DirectionalLight;

  private mapGroup = new THREE.Group();
  private buildingsGroup = new THREE.Group();
  private buildingMeshes = new Map<string, THREE.Mesh>();
  private groundMesh: THREE.Mesh | null = null;
  private parkMeshes: THREE.Mesh[] = [];
  private waterMeshes: THREE.Mesh[] = [];
  private roadMeshes: THREE.Mesh[] = [];
  private fogRingMesh: THREE.Mesh | null = null;

  private entitiesGroup = new THREE.Group();
  private unitMeshes = new Map<number, THREE.Group>();
  private hazardsGroup = new THREE.Group();
  private fxGroup = new THREE.Group();
  private ghostGroup = new THREE.Group();

  public visionMode: VisionMode = 'thermal';

  // Standard (ZAR) Materials
  private matNormalRoof = new THREE.MeshLambertMaterial({ color: 0x918778 });
  private matNormalWall = new THREE.MeshLambertMaterial({ color: 0x564f47 });
  private matFogRoof = new THREE.MeshLambertMaterial({ color: 0x2c2f36 });
  private matFogWall = new THREE.MeshLambertMaterial({ color: 0x1b1d22 });
  private matGarrisonRoof = new THREE.MeshLambertMaterial({ color: 0x3b82f6 });
  private matGarrisonWall = new THREE.MeshLambertMaterial({ color: 0x1d4ed8 });
  private matSafeRoof = new THREE.MeshLambertMaterial({ color: 0x2dd4bf });
  private matSafeWall = new THREE.MeshLambertMaterial({ color: 0x0d9488 });
  private matObjRoof = new THREE.MeshLambertMaterial({ color: 0xe879f9 });
  private matObjWall = new THREE.MeshLambertMaterial({ color: 0xa21caf });

  // Thermal Vision (Orbital Dispatch) Materials
  private matThermRoof = new THREE.MeshLambertMaterial({ color: 0x131c35 });
  private matThermWall = new THREE.MeshLambertMaterial({ color: 0x090e1d });
  private matThermFogRoof = new THREE.MeshLambertMaterial({ color: 0x080c18 });
  private matThermFogWall = new THREE.MeshLambertMaterial({ color: 0x040710 });
  private matThermGarrison = new THREE.MeshLambertMaterial({ color: 0x2563eb });
  private matThermSafe = new THREE.MeshLambertMaterial({ color: 0x0e7490 });
  private matThermObj = new THREE.MeshLambertMaterial({ color: 0x86198f });

  // Glowing GPU Dot-Crowd
  private crowdPoints: THREE.Points;
  private crowdMat: THREE.PointsMaterial;
  private glowSpriteTex: THREE.CanvasTexture;
  private crowdPos = new Float32Array(MAX_AGENTS * 3);
  private crowdCol = new Float32Array(MAX_AGENTS * 3);

  // Dynamic FX
  private tracerLines: THREE.LineSegments;
  private tracerPos: Float32Array;
  private tracerCol: Float32Array;
  private readonly maxTracers = 200;
  private explosionMeshes: THREE.Mesh[] = [];
  private shellMeshes: THREE.Mesh[] = [];
  private hazardMeshes: THREE.Mesh[] = [];
  private bomberGroups = new Map<number, THREE.Group>();

  // Selection range ring
  private selectedRing: THREE.LineLoop;

  // Ghost & Drag previews (Wall / Corridor)
  private ghostRing: THREE.LineLoop;
  private ghostDisc: THREE.Mesh;
  private ghostRingMat: THREE.LineBasicMaterial;
  private ghostDiscMat: THREE.MeshBasicMaterial;
  private dragLinePreview: THREE.Mesh;
  public dragStart: Vec2 | null = null;

  // Camera & Input
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private projVec = new THREE.Vector3();

  private camTarget = new THREE.Vector3(0, 0, 0);
  public camDistance = 540;
  public camYaw = 0.22;
  private camPitch = 0.98;
  private keys = new Set<string>();
  private isPanning = false;
  private panMoved = false;
  private lastMouse = { x: 0, y: 0 };
  private worldHalf = 850;
  private currentCity: VectorCityMap | null = null;

  public hoverWorld: Vec2 | null = null;
  public hoverScreen: { x: number; y: number } = { x: 0, y: 0 };
  public activeTool: ToolId = 'none';

  public onWorldClick?: (x: number, z: number) => void;
  public onDragComplete?: (tool: ToolId, x1: number, z1: number, x2: number, z2: number) => void;
  public onRightClickWorld?: (x: number, z: number) => void;
  public onRightClickCancel?: () => void;

  private time = 0;

  constructor(container: HTMLElement) {
    this.container = container;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x050912);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(44, w / h, 4, 4500);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    // Post-processing UnrealBloomPass for glowing Thermal Vision!
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.72, 0.45, 0.35);
    this.composer.addPass(this.bloomPass);

    this.hemiLight = new THREE.HemisphereLight(0x8bb8ff, 0x0b1224, 0.85);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xdbeafe, 0.95);
    this.sunLight.position.set(280, 520, 220);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 60;
    this.sunLight.shadow.camera.far = 1700;
    const d = 750;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);

    this.scene.add(this.mapGroup);
    this.scene.add(this.buildingsGroup);
    this.scene.add(this.hazardsGroup);
    this.scene.add(this.entitiesGroup);
    this.scene.add(this.fxGroup);
    this.scene.add(this.ghostGroup);

    this.glowSpriteTex = this.createGlowTexture();
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(this.crowdPos, 3));
    pGeo.setAttribute('color', new THREE.BufferAttribute(this.crowdCol, 3));
    this.crowdMat = new THREE.PointsMaterial({
      size: 8.2,
      map: this.glowSpriteTex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
      vertexColors: true,
    });
    this.crowdPoints = new THREE.Points(pGeo, this.crowdMat);
    this.crowdPoints.frustumCulled = false;
    this.scene.add(this.crowdPoints);

    // Tracers
    this.tracerPos = new Float32Array(this.maxTracers * 6);
    this.tracerCol = new Float32Array(this.maxTracers * 6);
    const tGeo = new THREE.BufferGeometry();
    tGeo.setAttribute('position', new THREE.BufferAttribute(this.tracerPos, 3));
    tGeo.setAttribute('color', new THREE.BufferAttribute(this.tracerCol, 3));
    this.tracerLines = new THREE.LineSegments(
      tGeo,
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95 })
    );
    this.tracerLines.frustumCulled = false;
    this.fxGroup.add(this.tracerLines);

    const ringPts: THREE.Vector3[] = [];
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      ringPts.push(new THREE.Vector3(Math.cos(a), 1.0, Math.sin(a)));
    }
    this.selectedRing = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(ringPts),
      new THREE.LineBasicMaterial({ color: 0x67e8f9 })
    );
    this.selectedRing.visible = false;
    this.fxGroup.add(this.selectedRing);

    this.ghostRingMat = new THREE.LineBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.95 });
    this.ghostRing = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(ringPts), this.ghostRingMat);
    this.ghostDiscMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.ghostDisc = new THREE.Mesh(new THREE.CircleGeometry(1, 48), this.ghostDiscMat);
    this.ghostDisc.rotation.x = -Math.PI / 2;
    this.ghostDisc.position.y = 0.7;
    this.ghostGroup.add(this.ghostRing, this.ghostDisc);
    this.ghostGroup.visible = false;

    this.dragLinePreview = new THREE.Mesh(
      new THREE.BoxGeometry(1, 3.2, 2.6),
      new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.85 })
    );
    this.dragLinePreview.visible = false;
    this.fxGroup.add(this.dragLinePreview);

    this.updateCameraTransform();
    this.bindEvents();
  }

  private createGlowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.32, 'rgba(255,255,255,0.85)');
    g.addColorStop(0.65, 'rgba(255,255,255,0.2)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }

  public setVisionMode(mode: VisionMode) {
    this.visionMode = mode;
    this.applyVisionPalette();
    if (this.currentCity) this.syncBuildingColors(this.currentCity);
  }

  private applyVisionPalette() {
    const isThermal = this.visionMode === 'thermal';
    const isDensity = this.visionMode === 'density';

    this.bloomPass.strength = isThermal ? 0.75 : isDensity ? 0.5 : 0.0;

    if (isThermal) {
      this.scene.background = new THREE.Color(0x050912);
      this.hemiLight.color.setHex(0x6c9bff);
      this.hemiLight.groundColor.setHex(0x070c1a);
      this.hemiLight.intensity = 0.88;
      this.sunLight.color.setHex(0xc7dcff);
      this.sunLight.intensity = 0.7;

      this.crowdMat.map = this.glowSpriteTex;
      this.crowdMat.size = 8.4;
      this.crowdMat.blending = THREE.AdditiveBlending;
      this.crowdMat.needsUpdate = true;

      if (this.groundMesh) (this.groundMesh.material as THREE.MeshLambertMaterial).color.setHex(0x050912);
      this.parkMeshes.forEach((m) => (m.material as THREE.MeshLambertMaterial).color.setHex(0x0a1628));
      this.waterMeshes.forEach((m) => (m.material as THREE.MeshLambertMaterial).color.setHex(0x091d36));
      this.roadMeshes.forEach((m) => (m.material as THREE.MeshLambertMaterial).color.setHex(0x0c1324));
    } else if (isDensity) {
      this.scene.background = new THREE.Color(0x090d16);
      this.hemiLight.color.setHex(0x94a3b8);
      this.hemiLight.groundColor.setHex(0x0f172a);
      this.hemiLight.intensity = 0.75;
      this.sunLight.intensity = 0.65;

      this.crowdMat.map = this.glowSpriteTex;
      this.crowdMat.size = 9.5;
      this.crowdMat.blending = THREE.AdditiveBlending;
      this.crowdMat.needsUpdate = true;

      if (this.groundMesh) (this.groundMesh.material as THREE.MeshLambertMaterial).color.setHex(0x090d16);
      this.parkMeshes.forEach((m) => (m.material as THREE.MeshLambertMaterial).color.setHex(0x0f1d2e));
      this.waterMeshes.forEach((m) => (m.material as THREE.MeshLambertMaterial).color.setHex(0x0c2440));
      this.roadMeshes.forEach((m) => (m.material as THREE.MeshLambertMaterial).color.setHex(0x111a2c));
    } else {
      this.scene.background = new THREE.Color(0x14161b);
      this.hemiLight.color.setHex(0xf1efe9);
      this.hemiLight.groundColor.setHex(0x262930);
      this.hemiLight.intensity = 0.72;
      this.sunLight.color.setHex(0xfff5e4);
      this.sunLight.intensity = 1.05;

      this.crowdMat.map = null;
      this.crowdMat.size = 4.4;
      this.crowdMat.blending = THREE.NormalBlending;
      this.crowdMat.needsUpdate = true;

      if (this.groundMesh) (this.groundMesh.material as THREE.MeshLambertMaterial).color.setHex(0x1a1d24);
      this.parkMeshes.forEach((m) => (m.material as THREE.MeshLambertMaterial).color.setHex(0x2e6b3e));
      this.waterMeshes.forEach((m) => (m.material as THREE.MeshLambertMaterial).color.setHex(0x297ab8));
      this.roadMeshes.forEach((m) => (m.material as THREE.MeshLambertMaterial).color.setHex(0x242832));
    }
  }

  public loadVectorCity(city: VectorCityMap) {
    this.currentCity = city;
    this.clearGroup(this.mapGroup);
    this.clearGroup(this.buildingsGroup);
    this.buildingMeshes.clear();
    this.parkMeshes = [];
    this.waterMeshes = [];
    this.roadMeshes = [];
    this.worldHalf = city.worldSize / 2;
    this.camTarget.set(0, 0, 0);
    this.camDistance = Math.min(820, city.activeRadius * 1.55);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(city.worldSize + 500, city.worldSize + 500),
      new THREE.MeshLambertMaterial({ color: 0x050912 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.groundMesh = ground;
    this.mapGroup.add(ground);

    const grid = new THREE.GridHelper(city.worldSize, 32, 0x1e3a5f, 0x0f1f38);
    grid.position.y = 0.08;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.22;
    this.mapGroup.add(grid);

    const parkMat = new THREE.MeshLambertMaterial({ color: 0x0a1628 });
    for (const park of city.parks) {
      const m = this.flatPoly(park.points, 0.12, parkMat, park.holes);
      if (m) {
        this.parkMeshes.push(m);
        this.mapGroup.add(m);
      }
    }

    const waterMat = new THREE.MeshLambertMaterial({ color: 0x091d36 });
    for (const w of city.water) {
      const m = this.flatPoly(w.points, 0.18, waterMat, w.holes);
      if (m) {
        this.waterMeshes.push(m);
        this.mapGroup.add(m);
      }
    }

    const roadMat = new THREE.MeshLambertMaterial({ color: 0x0c1324 });
    const bridgeMat = new THREE.MeshLambertMaterial({ color: 0x14223b });
    for (const r of city.roads) {
      const mat = r.isBridge ? bridgeMat : roadMat;
      const y = r.isBridge ? 0.36 : 0.22;
      for (let i = 0; i < r.points.length - 1; i++) {
        const p1 = r.points[i];
        const p2 = r.points[i + 1];
        const dx = p2.x - p1.x;
        const dz = p2.z - p1.z;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const seg = new THREE.Mesh(new THREE.PlaneGeometry(r.width, len + r.width * 0.4), mat);
        seg.rotation.x = -Math.PI / 2;
        seg.rotation.z = -Math.atan2(dx, dz);
        seg.position.set((p1.x + p2.x) / 2, y, (p1.z + p2.z) / 2);
        seg.receiveShadow = true;
        if (!r.isBridge) this.roadMeshes.push(seg);
        this.mapGroup.add(seg);
      }
    }

    const fogGeo = new THREE.RingGeometry(city.activeRadius, city.worldSize * 1.2, 72);
    const fogMat = new THREE.MeshBasicMaterial({
      color: 0x03060c,
      transparent: true,
      opacity: 0.66,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.fogRingMesh = new THREE.Mesh(fogGeo, fogMat);
    this.fogRingMesh.rotation.x = -Math.PI / 2;
    this.fogRingMesh.position.y = 0.65;
    this.mapGroup.add(this.fogRingMesh);

    // Extruded 3D Buildings WITH inner courtyard holes!
    for (const b of city.buildings) {
      if (b.points.length < 3) continue;
      const shape = new THREE.Shape();
      shape.moveTo(b.points[0].x, -b.points[0].z);
      for (let i = 1; i < b.points.length; i++) shape.lineTo(b.points[i].x, -b.points[i].z);
      shape.closePath();

      if (b.holes) {
        for (const h of b.holes) {
          if (h.length < 3) continue;
          const path = new THREE.Path();
          path.moveTo(h[0].x, -h[0].z);
          for (let i = 1; i < h.length; i++) path.lineTo(h[i].x, -h[i].z);
          path.closePath();
          shape.holes.push(path);
        }
      }

      const geo = new THREE.ExtrudeGeometry(shape, { depth: b.height, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, this.getBuildingMaterials(b, city.activeRadius));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.buildingsGroup.add(mesh);
      this.buildingMeshes.set(b.id, mesh);
    }

    this.applyVisionPalette();
  }

  private getBuildingMaterials(b: BuildingData, activeRadius: number): THREE.Material[] {
    const out = Math.hypot(b.center.x, b.center.z) > activeRadius;
    if (this.visionMode === 'thermal' || this.visionMode === 'density') {
      if (b.role === 'garrison') return [this.matThermGarrison, this.matThermWall];
      if (b.role === 'safe') return [this.matThermSafe, this.matThermWall];
      if (b.role === 'objective' || b.role === 'outbreak') return [this.matThermObj, this.matThermWall];
      if (out) return [this.matThermFogRoof, this.matThermFogWall];
      return [this.matThermRoof, this.matThermWall];
    }
    if (b.role === 'garrison') return [this.matGarrisonRoof, this.matGarrisonWall];
    if (b.role === 'safe') return [this.matSafeRoof, this.matSafeWall];
    if (b.role === 'objective' || b.role === 'outbreak') return [this.matObjRoof, this.matObjWall];
    if (out) return [this.matFogRoof, this.matFogWall];
    return [this.matNormalRoof, this.matNormalWall];
  }

  public syncBuildingColors(city: VectorCityMap) {
    for (const b of city.buildings) {
      const m = this.buildingMeshes.get(b.id);
      if (m) m.material = this.getBuildingMaterials(b, city.activeRadius);
    }
  }

  public syncMapEntities(engine: GameEngine) {
    this.clearGroup(this.entitiesGroup);
    this.unitMeshes.clear();

    // 1. Outbreak threat circles
    for (const oz of engine.outbreakZones) {
      const disc = new THREE.Mesh(
        new THREE.CircleGeometry(oz.radius, 36),
        new THREE.MeshBasicMaterial({
          color: 0xff2a5f,
          transparent: true,
          opacity: this.visionMode === 'thermal' ? 0.14 : 0.26,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(oz.x, 0.52, oz.z);
      this.entitiesGroup.add(disc);
    }

    // 2. Thin Cyan Evac Rings around Safe Buildings
    for (const sb of engine.safeBuildings) {
      const rad = Math.max(46, Math.sqrt(sb.area) * 1.15 + 32);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(rad - 1.2, rad, 48),
        new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(sb.center.x, 0.56, sb.center.z);
      this.entitiesGroup.add(ring);
    }

    // 3. Directional EVAC CORRIDORS (glowing green-cyan lane with directional chevrons!)
    for (const cor of engine.corridors) {
      const grp = new THREE.Group();
      grp.position.set((cor.x1 + cor.x2) / 2, 0.57, (cor.z1 + cor.z2) / 2);
      grp.rotation.y = -Math.atan2(cor.z2 - cor.z1, cor.x2 - cor.x1);
      const lane = new THREE.Mesh(
        new THREE.PlaneGeometry(cor.length, cor.width),
        new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false })
      );
      lane.rotation.x = -Math.PI / 2;
      grp.add(lane);

      // Directional arrow chevrons
      const count = Math.max(2, Math.floor(cor.length / 26));
      for (let i = 0; i < count; i++) {
        const xOff = -cor.length / 2 + ((i + 0.5) / count) * cor.length;
        const chev = new THREE.Mesh(
          new THREE.ConeGeometry(5, 9, 3),
          new THREE.MeshBasicMaterial({ color: 0x6ee7b7, transparent: true, opacity: 0.85 })
        );
        chev.rotation.z = -Math.PI / 2;
        chev.position.set(xOff, 0.6, 0);
        grp.add(chev);
      }
      this.entitiesGroup.add(grp);
    }

    // 4. Broadcast Towers (wide pulsing cyan rings)
    for (const bc of engine.broadcasts) {
      const grp = new THREE.Group();
      grp.position.set(bc.x, 0, bc.z);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 2.0, 18, 6), new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
      mast.position.y = 9;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(bc.radius - 1.5, bc.radius, 56),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.58;
      grp.add(mast, ring);
      this.entitiesGroup.add(grp);
    }

    // 5. Glowing Cyan Perimeter Walls
    for (const w of engine.walls) {
      const dx = w.x2 - w.x1;
      const dz = w.z2 - w.z1;
      const len = Math.hypot(dx, dz);
      const grp = new THREE.Group();
      grp.position.set((w.x1 + w.x2) / 2, 0, (w.z1 + w.z2) / 2);
      grp.rotation.y = -Math.atan2(dz, dx);

      const core = new THREE.Mesh(new THREE.BoxGeometry(len, 3.0, 1.4), new THREE.MeshBasicMaterial({ color: 0x7dd3fc }));
      core.position.y = 1.6;
      const glow = new THREE.Mesh(
        new THREE.PlaneGeometry(len + 4, 14),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false })
      );
      glow.rotation.x = -Math.PI / 2;
      glow.position.y = 0.58;
      grp.add(core, glow);
      this.entitiesGroup.add(grp);
    }

    // 6. Yellow Interactive Gates
    for (const g of engine.gates) {
      const col = g.isOpen ? 0xfacc15 : 0xef4444;
      const grp = new THREE.Group();
      grp.position.set(g.x, 0, g.z);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(16, 4.2, 4.2), new THREE.MeshBasicMaterial({ color: col }));
      bar.position.y = 2.2;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(g.radius - 1.2, g.radius, 24),
        new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.6;
      grp.add(bar, ring);
      this.entitiesGroup.add(grp);
    }

    // 7. HOLD Zones
    for (const hz of engine.holdZones) {
      const outer = new THREE.Mesh(
        new THREE.RingGeometry(hz.outerRadius - 1.4, hz.outerRadius, 48),
        new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.8, side: THREE.DoubleSide })
      );
      outer.rotation.x = -Math.PI / 2;
      outer.position.set(hz.x, 0.58, hz.z);
      const inner = new THREE.Mesh(
        new THREE.CircleGeometry(hz.innerRadius, 36),
        new THREE.MeshBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.22, side: THREE.DoubleSide })
      );
      inner.rotation.x = -Math.PI / 2;
      inner.position.set(hz.x, 0.59, hz.z);
      this.entitiesGroup.add(outer, inner);
    }

    // 8. Placed Units (Turret, Mortar, Fire Mortar, Howitzer, APC, Tank, River Battleship, Militia)
    for (const u of engine.units) {
      if (u.kind === 'garrison') continue;
      const grp = new THREE.Group();
      grp.position.set(u.x, 0, u.z);

      if (u.kind === 'battleship') {
        const hull = new THREE.Mesh(new THREE.BoxGeometry(8, 3.2, 24), new THREE.MeshLambertMaterial({ color: 0xf59e0b }));
        hull.position.y = 1.8;
        const deck = new THREE.Mesh(new THREE.BoxGeometry(5, 2.5, 10), new THREE.MeshLambertMaterial({ color: 0xfef3c7 }));
        deck.position.y = 4.2;
        grp.add(hull, deck);
      } else if (u.kind === 'tank' || u.kind === 'apc') {
        const col = u.kind === 'tank' ? 0x60a5fa : 0x34d399;
        const hull = new THREE.Mesh(new THREE.BoxGeometry(5.5, 2.8, 8.5), new THREE.MeshLambertMaterial({ color: col }));
        hull.position.y = 1.6;
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 7, 6), new THREE.MeshBasicMaterial({ color: 0xf8fafc }));
        barrel.rotation.x = Math.PI / 2;
        barrel.position.set(0, 3.0, 3.8);
        grp.add(hull, barrel);
      } else if (u.kind === 'militia') {
        const body = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.6, 4.2, 8), new THREE.MeshBasicMaterial({ color: 0x34d399 }));
        body.position.y = 2.1;
        grp.add(body);
      } else {
        const col =
          u.kind === 'turret' ? 0xfacc15 : u.kind === 'mortar' ? 0x38bdf8 : u.kind === 'fire_mortar' ? 0xf97316 : 0xc084fc;
        const base = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 4.4, 2.5, 10), new THREE.MeshLambertMaterial({ color: col }));
        base.position.y = 1.3;
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.8, 6.5, 6), new THREE.MeshLambertMaterial({ color: 0xe2e8f0 }));
        barrel.rotation.x = u.kind === 'turret' ? Math.PI / 2 : Math.PI / 4;
        barrel.position.set(0, 3.2, 2.2);
        grp.add(base, barrel);
      }
      this.entitiesGroup.add(grp);
      this.unitMeshes.set(u.id, grp);
    }
  }

  public getNearbyBuildingPriceTags(engine: GameEngine): BuildingPriceTag[] {
    if (this.activeTool !== 'garrison' || !this.hoverWorld) return [];
    const hx = this.hoverWorld.x;
    const hz = this.hoverWorld.z;
    const hoveredB = engine.grid.getBuildingAt(hx, hz);

    const w = this.renderer.domElement.clientWidth;
    const h = this.renderer.domElement.clientHeight;
    const tags: BuildingPriceTag[] = [];

    for (const b of engine.city.buildings) {
      if (b.role === 'garrison') continue;
      if (Math.hypot(b.center.x, b.center.z) > engine.city.activeRadius) continue;
      if (Math.hypot(b.center.x - hx, b.center.z - hz) > 105) continue;

      this.projVec.set(b.center.x, b.height + 2, b.center.z).project(this.camera);
      if (this.projVec.z > 1) continue;
      tags.push({
        id: b.id,
        cost: b.garrisonCost,
        screenX: (this.projVec.x * 0.5 + 0.5) * w,
        screenY: (-this.projVec.y * 0.5 + 0.5) * h,
        isHovered: hoveredB?.id === b.id,
        canAfford: engine.budget >= b.garrisonCost,
      });
      if (tags.length >= 14) break;
    }
    return tags;
  }

  public render(engine: GameEngine, dt: number) {
    this.time += dt;
    this.updateCamera(dt);

    // Sync moving units (APC, Tank, Militia)
    for (const u of engine.units) {
      const m = this.unitMeshes.get(u.id);
      if (m) {
        m.position.set(u.x, u.y, u.z);
        m.rotation.y = u.angle;
      }
    }

    // Selected unit range ring
    const sel = engine.units.find((u) => u.id === engine.selectedUnitId);
    if (sel) {
      this.selectedRing.visible = true;
      this.selectedRing.position.set(sel.x, 1.0, sel.z);
      this.selectedRing.scale.set(sel.range, 1, sel.range);
    } else {
      this.selectedRing.visible = false;
    }

    // Update GPU Dot-Crowd
    const isThermal = this.visionMode === 'thermal';
    const isDensity = this.visionMode === 'density';

    let pCount = 0;
    for (let i = 0; i < engine.agentCount; i++) {
      const st = engine.agentState[i];
      if (st !== STATE_CIVILIAN && st !== STATE_ZOMBIE) continue;
      const idx3 = pCount * 3;
      this.crowdPos[idx3] = engine.agentX[i];
      this.crowdPos[idx3 + 1] = 2.4;
      this.crowdPos[idx3 + 2] = engine.agentZ[i];

      if (isThermal) {
        if (st === STATE_CIVILIAN) {
          this.crowdCol[idx3] = 1.0;
          this.crowdCol[idx3 + 1] = 0.88;
          this.crowdCol[idx3 + 2] = 0.52;
        } else if (engine.agentStun[i] > 0) {
          this.crowdCol[idx3] = 0.35;
          this.crowdCol[idx3 + 1] = 1.0;
          this.crowdCol[idx3 + 2] = 0.85;
        } else if (engine.agentSwimmer[i] === 1) {
          // Swimmers glow vivid magenta-purple
          this.crowdCol[idx3] = 0.92;
          this.crowdCol[idx3 + 1] = 0.25;
          this.crowdCol[idx3 + 2] = 1.0;
        } else {
          this.crowdCol[idx3] = 1.0;
          this.crowdCol[idx3 + 1] = 0.16;
          this.crowdCol[idx3 + 2] = 0.38;
        }
      } else if (isDensity) {
        if (st === STATE_CIVILIAN) {
          this.crowdCol[idx3] = 0.2;
          this.crowdCol[idx3 + 1] = 0.82;
          this.crowdCol[idx3 + 2] = 1.0;
        } else {
          this.crowdCol[idx3] = 1.0;
          this.crowdCol[idx3 + 1] = 0.25;
          this.crowdCol[idx3 + 2] = 0.18;
        }
      } else {
        if (st === STATE_CIVILIAN) {
          this.crowdCol[idx3] = 0.96;
          this.crowdCol[idx3 + 1] = 0.97;
          this.crowdCol[idx3 + 2] = 0.99;
        } else if (engine.agentStun[i] > 0) {
          this.crowdCol[idx3] = 0.98;
          this.crowdCol[idx3 + 1] = 0.85;
          this.crowdCol[idx3 + 2] = 0.15;
        } else {
          this.crowdCol[idx3] = 0.25;
          this.crowdCol[idx3 + 1] = 1.0;
          this.crowdCol[idx3 + 2] = 0.45;
        }
      }
      pCount++;
    }
    this.crowdPoints.geometry.setDrawRange(0, pCount);
    this.crowdPoints.geometry.attributes.position.needsUpdate = true;
    this.crowdPoints.geometry.attributes.color.needsUpdate = true;

    // Tracers
    const tCount = Math.min(engine.tracers.length, this.maxTracers);
    const tmpC = new THREE.Color();
    for (let i = 0; i < tCount; i++) {
      const tr = engine.tracers[i];
      const b = i * 6;
      this.tracerPos[b] = tr.x1;
      this.tracerPos[b + 1] = tr.y1;
      this.tracerPos[b + 2] = tr.z1;
      this.tracerPos[b + 3] = tr.x2;
      this.tracerPos[b + 4] = tr.y2;
      this.tracerPos[b + 5] = tr.z2;
      tmpC.setHex(tr.color);
      this.tracerCol[b] = tmpC.r;
      this.tracerCol[b + 1] = tmpC.g;
      this.tracerCol[b + 2] = tmpC.b;
      this.tracerCol[b + 3] = tmpC.r;
      this.tracerCol[b + 4] = tmpC.g;
      this.tracerCol[b + 5] = tmpC.b;
    }
    this.tracerLines.geometry.setDrawRange(0, tCount * 2);
    this.tracerLines.geometry.attributes.position.needsUpdate = true;
    this.tracerLines.geometry.attributes.color.needsUpdate = true;

    this.updateGhost(engine);
    this.syncHazards(engine);
    this.syncExplosions(engine);
    this.syncShells(engine);
    this.syncBombers(engine);

    if (this.bloomPass.strength > 0.01) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private updateGhost(engine: GameEngine) {
    if ((this.activeTool === 'wall' || this.activeTool === 'corridor') && this.dragStart && this.hoverWorld) {
      const dx = this.hoverWorld.x - this.dragStart.x;
      const dz = this.hoverWorld.z - this.dragStart.z;
      const len = Math.max(4, Math.hypot(dx, dz));
      this.dragLinePreview.visible = true;
      this.dragLinePreview.position.set(
        (this.dragStart.x + this.hoverWorld.x) / 2,
        2,
        (this.dragStart.z + this.hoverWorld.z) / 2
      );
      this.dragLinePreview.rotation.y = -Math.atan2(dz, dx);
      this.dragLinePreview.scale.set(len, 1, this.activeTool === 'corridor' ? 9 : 1);
      (this.dragLinePreview.material as THREE.MeshBasicMaterial).color.setHex(
        this.activeTool === 'corridor' ? 0x34d399 : 0x67e8f9
      );
      this.ghostGroup.visible = false;
      return;
    }
    this.dragLinePreview.visible = false;

    if (this.activeTool === 'none' || !this.hoverWorld) {
      this.ghostGroup.visible = false;
      return;
    }

    const spec = TOOL_SPECS[this.activeTool];
    let cx = this.hoverWorld.x;
    let cz = this.hoverWorld.z;
    let rad = spec.range ?? spec.radius ?? 24;

    if (this.activeTool === 'garrison') {
      const b = engine.grid.getBuildingAt(cx, cz);
      if (b) {
        cx = b.center.x;
        cz = b.center.z;
        rad = Math.min(160, (78 + Math.sqrt(b.area) * 0.9) * (1 + engine.upgrades.garrisonRange * 0.15));
      }
    }

    const col =
      this.activeTool === 'gas_bomb'
        ? 0xfacc15
        : this.activeTool === 'airstrike'
        ? 0xff2a5f
        : this.activeTool === 'call_to_arms'
        ? 0x34d399
        : 0x67e8f9;
    this.ghostRingMat.color.setHex(col);
    this.ghostDiscMat.color.setHex(col);
    this.ghostGroup.visible = true;
    this.ghostGroup.position.set(cx, 0, cz);
    this.ghostRing.scale.set(rad, 1, rad);
    this.ghostDisc.scale.set(rad, 1, rad);
  }

  private syncHazards(engine: GameEngine) {
    while (this.hazardMeshes.length < engine.hazards.length) {
      const m = new THREE.Mesh(
        new THREE.CircleGeometry(1, 36),
        new THREE.MeshBasicMaterial({ color: 0x38f2ff, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })
      );
      m.rotation.x = -Math.PI / 2;
      this.hazardsGroup.add(m);
      this.hazardMeshes.push(m);
    }
    for (let i = 0; i < this.hazardMeshes.length; i++) {
      const m = this.hazardMeshes[i];
      if (i < engine.hazards.length) {
        const hz = engine.hazards[i];
        m.visible = true;
        m.position.set(hz.x, 0.62, hz.z);
        const pulse = 1 + Math.sin(this.time * 6 + hz.id) * 0.05;
        m.scale.set(hz.radius * pulse, hz.radius * pulse, 1);
        const mat = m.material as THREE.MeshBasicMaterial;
        mat.color.setHex(hz.kind === 'gas' ? 0x38f2ff : 0xff5522);
        mat.opacity = Math.min(0.42, (hz.timeLeft / hz.maxTime) * 0.55);
      } else {
        m.visible = false;
      }
    }
  }

  private syncExplosions(engine: GameEngine) {
    while (this.explosionMeshes.length < engine.explosions.length) {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(1, 12, 10),
        new THREE.MeshBasicMaterial({ color: 0xff7722, transparent: true, opacity: 0.78 })
      );
      this.fxGroup.add(m);
      this.explosionMeshes.push(m);
    }
    for (let i = 0; i < this.explosionMeshes.length; i++) {
      const m = this.explosionMeshes[i];
      if (i < engine.explosions.length) {
        const ex = engine.explosions[i];
        const t = 1 - ex.life / ex.maxLife;
        const r = Math.max(2, ex.radius * (0.25 + t * 0.85));
        m.visible = true;
        m.position.set(ex.x, ex.y, ex.z);
        m.scale.set(r, r * 0.6, r);
        const mat = m.material as THREE.MeshBasicMaterial;
        mat.color.setHex(ex.color);
        mat.opacity = Math.max(0, (1 - t) * 0.82);
      } else {
        m.visible = false;
      }
    }
  }

  private syncShells(engine: GameEngine) {
    while (this.shellMeshes.length < engine.shells.length) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1.5, 8, 8), new THREE.MeshBasicMaterial({ color: 0xfef08a }));
      this.fxGroup.add(m);
      this.shellMeshes.push(m);
    }
    for (let i = 0; i < this.shellMeshes.length; i++) {
      const m = this.shellMeshes[i];
      if (i < engine.shells.length) {
        const s = engine.shells[i];
        const p = s.progress;
        m.visible = true;
        m.position.set(
          s.startX + (s.targetX - s.startX) * p,
          s.startY * (1 - p) + (s.kind === 'tank' ? 8 : 75) * 4 * p * (1 - p),
          s.startZ + (s.targetZ - s.startZ) * p
        );
      } else {
        m.visible = false;
      }
    }
  }

  private syncBombers(engine: GameEngine) {
    const active = new Set(engine.airstrikes.map((a) => a.id));
    for (const [id, grp] of this.bomberGroups) {
      if (!active.has(id)) {
        this.fxGroup.remove(grp);
        this.bomberGroups.delete(id);
      }
    }
    for (const a of engine.airstrikes) {
      let grp = this.bomberGroups.get(a.id);
      if (!grp) {
        grp = new THREE.Group();
        const body = new THREE.Mesh(new THREE.BoxGeometry(3, 2, 13), new THREE.MeshLambertMaterial({ color: 0x94a3b8 }));
        const wing = new THREE.Mesh(new THREE.BoxGeometry(18, 0.5, 4), new THREE.MeshLambertMaterial({ color: 0x64748b }));
        grp.add(body, wing);
        this.fxGroup.add(grp);
        this.bomberGroups.set(a.id, grp);
      }
      grp.position.set(a.startX + (a.endX - a.startX) * a.progress, 85, a.startZ + (a.endZ - a.startZ) * a.progress);
      grp.rotation.y = Math.atan2(a.endX - a.startX, a.endZ - a.startZ);
    }
  }

  private flatPoly(pts: Vec2[], y: number, mat: THREE.Material, holes?: Vec2[][]): THREE.Mesh | null {
    if (pts.length < 3) return null;
    const shape = new THREE.Shape();
    shape.moveTo(pts[0].x, -pts[0].z);
    for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i].x, -pts[i].z);
    shape.closePath();
    if (holes) {
      for (const h of holes) {
        if (h.length < 3) continue;
        const path = new THREE.Path();
        path.moveTo(h[0].x, -h[0].z);
        for (let i = 1; i < h.length; i++) path.lineTo(h[i].x, -h[i].z);
        path.closePath();
        shape.holes.push(path);
      }
    }
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = y;
    mesh.receiveShadow = true;
    return mesh;
  }

  private bindEvents() {
    window.addEventListener('resize', () => {
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      this.composer.setSize(w, h);
    });
    window.addEventListener('keydown', (e) => {
      if (document.activeElement?.tagName !== 'INPUT') this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));

    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', (e) => {
      const hit = this.raycastGround(e.clientX, e.clientY);
      if (e.button === 2 || e.button === 1) {
        if (e.button === 2 && this.activeTool !== 'none') {
          this.dragStart = null;
          this.onRightClickCancel?.();
        }
        this.isPanning = true;
        this.panMoved = false;
        this.lastMouse = { x: e.clientX, y: e.clientY };
        return;
      }
      if (e.button === 0 && hit) {
        if (this.activeTool === 'wall' || this.activeTool === 'corridor') {
          this.dragStart = { x: hit.x, z: hit.z };
          return;
        }
        if (this.activeTool !== 'none') {
          this.onWorldClick?.(hit.x, hit.z);
          return;
        }
        this.isPanning = true;
        this.panMoved = false;
        this.lastMouse = { x: e.clientX, y: e.clientY };
      }
    });

    window.addEventListener('pointermove', (e) => {
      this.hoverScreen = { x: e.clientX, y: e.clientY };
      if (this.isPanning) {
        const dx = e.clientX - this.lastMouse.x;
        const dy = e.clientY - this.lastMouse.y;
        if (Math.hypot(dx, dy) > 3) this.panMoved = true;
        this.lastMouse = { x: e.clientX, y: e.clientY };
        const sc = this.camDistance * 0.0014;
        const c = Math.cos(this.camYaw), s = Math.sin(this.camYaw);
        this.camTarget.x -= (dx * c + dy * s) * sc;
        this.camTarget.z -= (-dx * s + dy * c) * sc;
        this.camTarget.x = Math.max(-this.worldHalf, Math.min(this.worldHalf, this.camTarget.x));
        this.camTarget.z = Math.max(-this.worldHalf, Math.min(this.worldHalf, this.camTarget.z));
      }
      this.hoverWorld = this.raycastGround(e.clientX, e.clientY);
    });

    window.addEventListener('pointerup', (e) => {
      const hit = this.raycastGround(e.clientX, e.clientY);
      if (e.button === 0 && (this.activeTool === 'wall' || this.activeTool === 'corridor') && this.dragStart && hit) {
        this.onDragComplete?.(this.activeTool, this.dragStart.x, this.dragStart.z, hit.x, hit.z);
        this.dragStart = null;
        return;
      }
      if (this.isPanning && !this.panMoved && hit) {
        if (e.button === 0 && this.activeTool === 'none') this.onWorldClick?.(hit.x, hit.z);
        else if (e.button === 2 && this.activeTool === 'none') this.onRightClickWorld?.(hit.x, hit.z);
      }
      this.isPanning = false;
    });

    dom.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.camDistance = Math.max(95, Math.min(1450, this.camDistance * (e.deltaY > 0 ? 1.13 : 0.88)));
      },
      { passive: false }
    );
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private raycastGround(clientX: number, clientY: number): Vec2 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const pt = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.groundPlane, pt) ? { x: pt.x, z: pt.z } : null;
  }

  private updateCamera(dt: number) {
    const sp = this.camDistance * 0.9 * dt;
    let f = 0, r = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) f += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) f -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) r += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) r -= 1;
    if (this.keys.has('KeyZ')) this.camYaw -= 1.3 * dt;
    if (this.keys.has('KeyC')) this.camYaw += 1.3 * dt;

    if (f !== 0 || r !== 0) {
      const s = Math.sin(this.camYaw), c = Math.cos(this.camYaw);
      this.camTarget.x += (r * c - f * s) * sp;
      this.camTarget.z += (-r * s - f * c) * sp;
      this.camTarget.x = Math.max(-this.worldHalf, Math.min(this.worldHalf, this.camTarget.x));
      this.camTarget.z = Math.max(-this.worldHalf, Math.min(this.worldHalf, this.camTarget.z));
    }
    this.updateCameraTransform();
  }

  private updateCameraTransform() {
    const horiz = Math.cos(this.camPitch) * this.camDistance;
    const vert = Math.sin(this.camPitch) * this.camDistance;
    this.camera.position.set(
      this.camTarget.x + Math.sin(this.camYaw) * horiz,
      vert,
      this.camTarget.z + Math.cos(this.camYaw) * horiz
    );
    this.camera.lookAt(this.camTarget);
  }

  private clearGroup(g: THREE.Group) {
    while (g.children.length > 0) g.remove(g.children[0]);
  }
}
