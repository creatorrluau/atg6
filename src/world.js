// Procedural city of Port Solano: districts, buildings, roads, beach, pier, props.
import * as THREE from 'three';
import { N, ROAD, BLOCK, CELL, HALF, SIDEWALK, CURB, WATER_LEVEL, ISLAND, PIER, roadPos, DISTRICT_NAMES } from './config.js';
import { mulberry32, clamp, pick } from './util.js';
import { GeoBuilder, col } from './geo.js';
import { CollisionGrid } from './collision.js';
import * as T from './textures.js';

const TOWER_TINTS = ['#ffffff', '#dfe9f0', '#e8efe6', '#f0e6d8', '#d8dde6', '#c9d6e3', '#e9e0ee'];
const PASTELS = ['#f7c6d0', '#a8e6e2', '#fde2b0', '#c7e9b4', '#d9c8f0', '#ffd1b3', '#f5f0e1', '#b9e3f5', '#ffe8a3', '#ffffff', '#f3d9e8'];
const WAREHOUSE = ['#d0d0cc', '#c4cbd3', '#d9d2c3', '#b8c2b8'];
const CONTAINERS = ['#b0413e', '#2f6690', '#3a7d44', '#d17a22', '#6b4f9e', '#8a8a8a', '#c2b13a'];
const NEON = [
  ['CORAL MOTEL', '#ff4fa3'], ['LUNA BAR', '#5ef2ff'], ['PALMERA', '#7dff6b'], ['SUNSET GRILL', '#ffb347'],
  ['CLUB MAREA', '#c76bff'], ['PELICAN INN', '#ff6b6b'], ['BAHIA HOTEL', '#4fd1ff'], ['24/7 MART', '#fffb7d'],
  ['TACOS EL REY', '#ff9a3d'], ['FLAMINGO', '#ff5fc8'], ['CAFE SOL', '#ffd24f'], ['DISCO NOVA', '#6bffd8'],
];

export class World {
  constructor(scene) {
    this.scene = scene;
    this.grid = new CollisionGrid(24);
    this.blocks = [];
    this.buildings = [];
    this.places = {};
    this.ramps = [];
    this.animated = [];
    this.nightMats = [];   // {mat, base, night}
    this.signs = [];
    this.rng = mulberry32(1337);
    this.lightTime = 0;
  }

  // ---------------- queries ----------------
  blockIndexAt(x, z) {
    const lx = x + HALF, lz = z + HALF;
    if (lx < -ROAD / 2 || lz < -ROAD / 2 || lx > N * CELL + ROAD / 2 || lz > N * CELL + ROAD / 2) return null;
    const mx = ((lx % CELL) + CELL) % CELL, mz = ((lz % CELL) + CELL) % CELL;
    const onX = mx < ROAD / 2 || mx > CELL - ROAD / 2, onZ = mz < ROAD / 2 || mz > CELL - ROAD / 2;
    if (onX || onZ) return { road: true, onX, onZ };
    return { road: false, bi: Math.floor(lx / CELL), bj: Math.floor(lz / CELL) };
  }

  inCity(x, z) {
    return Math.abs(x) <= HALF + ROAD / 2 && Math.abs(z) <= HALF + ROAD / 2;
  }

  islandHeight(x, z) {
    const L0 = -ISLAND - 30, L1 = ISLAND, Z0 = -ISLAND - 30, Z1 = ISLAND + 30;
    const ex = x < L0 ? L0 - x : x > L1 ? x - L1 : 0;
    const ez = z < Z0 ? Z0 - z : z > Z1 ? z - Z1 : 0;
    if (ex === 0 && ez === 0) return 0;
    const d = Math.hypot(ex, ez);
    return -Math.min(9, d * 0.035);
  }

  getGround(x, z) {
    // pier
    if (x >= PIER.x0 && x <= PIER.x1 && z >= PIER.z0 && z <= PIER.z1) {
      if (x < PIER.rampEnd) return Math.max(this.islandHeight(x, z), ((x - PIER.x0) / (PIER.rampEnd - PIER.x0)) * PIER.y);
      return PIER.y;
    }
    const p = PIER.plat;
    if (x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1) return PIER.y;
    let h;
    if (this.inCity(x, z)) {
      const b = this.blockIndexAt(x, z);
      h = b && !b.road ? CURB : 0;
    } else h = this.islandHeight(x, z);
    for (const r of this.ramps) {
      const dx = x - r.x, dz = z - r.z;
      const f = dx * r.fx + dz * r.fz, s = dx * r.fz - dz * r.fx;
      if (f >= 0 && f <= r.len && Math.abs(s) <= r.w / 2) h = Math.max(h, (f / r.len) * r.h + r.base);
    }
    return h;
  }

  isWater(x, z) { return this.getGround(x, z) < WATER_LEVEL - 0.15; }

  district(x, z) {
    if (x >= PIER.x0 + 10 && Math.abs(z) < 40 && x < PIER.x1 + 10) return DISTRICT_NAMES.pier;
    if (!this.inCity(x, z)) return this.islandHeight(x, z) < WATER_LEVEL ? DISTRICT_NAMES.sea : (x > 0 ? DISTRICT_NAMES.beach : DISTRICT_NAMES.shore);
    const bi = clamp(Math.floor((x + HALF) / CELL), 0, N - 1), bj = clamp(Math.floor((z + HALF) / CELL), 0, N - 1);
    const b = this.blocks[bi][bj];
    return DISTRICT_NAMES[b.district];
  }

  nodePos(i, j) { return { x: roadPos(i), z: roadPos(j) }; }
  nearestNode(x, z) {
    return { i: clamp(Math.round((x + HALF) / CELL), 0, N), j: clamp(Math.round((z + HALF) / CELL), 0, N) };
  }

  sidewalkPoint(bi, bj, side, along = 0, inset = 2) {
    const b = this.blocks[bi][bj];
    switch (side) {
      case 'n': return { x: b.cx + along, z: b.z0 + inset, h: Math.PI };
      case 's': return { x: b.cx + along, z: b.z1 - inset, h: 0 };
      case 'w': return { x: b.x0 + inset, z: b.cz + along, h: -Math.PI / 2 };
      default: return { x: b.x1 - inset, z: b.cz + along, h: Math.PI / 2 };
    }
  }

  lightState(i, j, axisNS, t) {
    const cyc = 22, off = ((i * 7 + j * 3) % 5) * 4.4;
    const p = (((t + off) % cyc) + cyc) % cyc;
    if (axisNS) return p < 9 ? 'g' : p < 11 ? 'y' : 'r';
    return p < 11 ? 'r' : p < 20 ? 'g' : p < 22 ? 'y' : 'r';
  }

  addBox(minX, maxX, minZ, maxZ, minY, maxY, kind = 'building') {
    return this.grid.add({ minX, maxX, minZ, maxZ, minY, maxY, kind });
  }

  // ---------------- generation ----------------
  build(maxAniso = 8) {
    this.maxAniso = maxAniso;
    this.planBlocks();
    this.buildTerrain();
    this.buildRoads();
    this.buildBlocksAndBuildings();
    this.buildPier();
    this.buildBeach();
    this.buildProps();
    this.buildWater();
  }

  planBlocks() {
    const parks = new Set(['1,4', '7,2', '5,8', '2,1', '0,8']);
    for (let bi = 0; bi < N; bi++) {
      this.blocks.push([]);
      for (let bj = 0; bj < N; bj++) {
        const x0 = roadPos(bi) + ROAD / 2, x1 = roadPos(bi + 1) - ROAD / 2;
        const z0 = roadPos(bj) + ROAD / 2, z1 = roadPos(bj + 1) - ROAD / 2;
        const dx = Math.abs(bi - 4.5), dz = Math.abs(bj - 4.5);
        let type, district;
        if (bi === 4 && bj === 4) { type = 'plaza'; district = 'plaza'; }
        else if (parks.has(bi + ',' + bj)) { type = 'park'; district = 'park'; }
        else if (bi === 9) { type = 'beach'; district = 'beach'; }
        else if (dx <= 1.5 && dz <= 1.5) { type = 'downtown'; district = 'downtown'; }
        else if (bi <= 2 && bj >= 7) { type = 'industrial'; district = 'industrial'; }
        else if (bi <= 3) { type = 'deco'; district = 'deco'; }
        else { type = 'res'; district = bj < 5 ? 'resN' : 'resS'; }
        this.blocks[bi].push({ bi, bj, x0, x1, z0, z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, type, district });
      }
    }
    // Special places
    const sp = (name, bi, bj, side, extra = {}) => {
      const p = this.sidewalkPoint(bi, bj, side);
      this.places[name] = { ...p, bi, bj, side, ...extra };
      this.blocks[bi][bj].special = name;
    };
    sp('safehouse', 7, 6, 's');
    sp('hospital', 2, 5, 'e');
    sp('police', 6, 2, 's');
    sp('gunshop', 3, 7, 'n');
    sp('paint', 8, 3, 'w');
    sp('garage', 8, 8, 'e');
    sp('store', 9, 7, 'w');
    sp('vic', 1, 2, 's');
    // drive-in marker for paint shop sits on the road lane next to the curb
    const b = this.blocks[8][3];
    this.places.paint.x = b.x0 - 5.5; this.places.paint.z = b.cz;
    this.places.rosa = { x: this.blocks[4][4].cx, z: this.blocks[4][4].z1 - 6 };
  }

  buildTerrain() {
    const size = 2600, seg = 260;
    const g = new THREE.PlaneGeometry(size, size, seg, seg);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const grass = col('#5e8a3a'), grass2 = col('#7a9a48'), sand = col('#e0cc9c'), wet = col('#b9a57a'), deep = col('#5f8c85');
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      let h = this.islandHeight(x, z);
      if (this.inCity(x, z)) h -= 0.08;
      pos.setY(i, h);
      const n = Math.sin(x * 0.05) * Math.cos(z * 0.043) * 0.5 + 0.5;
      if (h < WATER_LEVEL - 0.4) tmp.copy(wet).lerp(deep, clamp((WATER_LEVEL - 0.4 - h) / 5, 0, 1));
      else if (h < -0.02 || x > HALF + ROAD / 2 + 0.5) tmp.copy(sand).lerp(wet, clamp((-h - 0.6) / 0.8, 0, 1));
      else tmp.copy(grass).lerp(grass2, n);
      colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.computeVertexNormals();
    const detail = T.groundDetailTexture();
    detail.repeat.set(size / 7, size / 7);
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, map: detail, roughness: 0.95 });
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    this.scene.add(mesh);
  }

  buildRoads() {
    const seg = new GeoBuilder(), inter = new GeoBuilder();
    const white = col('#ffffff');
    const y = 0.02;
    for (let j = 0; j <= N; j++) {
      const zc = roadPos(j), z0 = zc - ROAD / 2, z1 = zc + ROAD / 2;
      for (let i = 0; i < N; i++) {
        const x0 = roadPos(i) + ROAD / 2, x1 = roadPos(i + 1) - ROAD / 2;
        // u across (z), v along (x)
        seg.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [1, x0 / 16, 1, x1 / 16, 0, x1 / 16, 0, x0 / 16], white);
      }
    }
    for (let i = 0; i <= N; i++) {
      const xc = roadPos(i), x0 = xc - ROAD / 2, x1 = xc + ROAD / 2;
      for (let j = 0; j < N; j++) {
        const z0 = roadPos(j) + ROAD / 2, z1 = roadPos(j + 1) - ROAD / 2;
        seg.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, z1 / 16, 1, z1 / 16, 1, z0 / 16, 0, z0 / 16], white);
      }
    }
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
      const xc = roadPos(i), zc = roadPos(j);
      inter.quad([xc - 8, y, zc + 8], [xc + 8, y, zc + 8], [xc + 8, y, zc - 8], [xc - 8, y, zc - 8], [0, 1, 1, 1, 1, 0, 0, 0], white);
    }
    this.roadMat = new THREE.MeshStandardMaterial({ map: T.roadTexture(), roughness: 0.88, metalness: 0.0 });
    this.interMat = new THREE.MeshStandardMaterial({ map: T.intersectionTexture(), roughness: 0.88, metalness: 0.0 });
    const a = new THREE.Mesh(seg.build(), this.roadMat), b = new THREE.Mesh(inter.build(), this.interMat);
    a.receiveShadow = b.receiveShadow = true;
    this.scene.add(a, b);
  }

  buildBlocksAndBuildings() {
    const rng = this.rng;
    const B = {
      tower: new GeoBuilder(), deco: new GeoBuilder(), house: new GeoBuilder(), warehouse: new GeoBuilder(), roof: new GeoBuilder(),
      slab: new GeoBuilder(), lawn: new GeoBuilder(), plaza: new GeoBuilder(), yard: new GeoBuilder(),
    };
    this.B = B;
    this.treeSpots = [];
    this.palmSpots = [];
    const gray = col('#ffffff');
    for (let bi = 0; bi < N; bi++) for (let bj = 0; bj < N; bj++) {
      const b = this.blocks[bi][bj];
      // sidewalk slab
      B.slab.walls(b.x0, b.x1, b.z0, b.z1, -0.3, CURB, 6, 1, 0, 0, gray);
      B.slab.top(b.x0, b.x1, b.z0, b.z1, CURB, 6, gray);
      const ix0 = b.x0 + SIDEWALK, ix1 = b.x1 - SIDEWALK, iz0 = b.z0 + SIDEWALK, iz1 = b.z1 - SIDEWALK;
      const y = CURB + 0.006;
      if (b.type === 'park' || b.type === 'res') B.lawn.top(ix0, ix1, iz0, iz1, y, 8, gray);
      if (b.type === 'plaza') B.plaza.top(ix0, ix1, iz0, iz1, y, 10, gray);
      if (b.type === 'industrial') B.yard.top(ix0, ix1, iz0, iz1, y, 10, col('#8e8e8a'));
      this.genBlock(b, rng);
    }
    const ft = (style, seed) => { const t = T.facadeTextures(style, seed); return t; };
    const tw = ft('tower', 3), dc = ft('deco', 4), hs = ft('house', 5), wh = ft('warehouse', 6);
    const mk = (geo, tex, opts) => {
      const m = new THREE.MeshStandardMaterial({ vertexColors: true, map: tex.map, emissive: 0xffffff, emissiveMap: tex.emissive, emissiveIntensity: 0, ...opts });
      const mesh = new THREE.Mesh(geo.build(), m);
      mesh.castShadow = true; mesh.receiveShadow = true;
      this.scene.add(mesh);
      return m;
    };
    this.windowMats = [
      mk(B.tower, tw, { roughness: 0.22, metalness: 0.55 }),
      mk(B.deco, dc, { roughness: 0.8 }),
      mk(B.house, hs, { roughness: 0.85 }),
    ];
    const whm = new THREE.MeshStandardMaterial({ vertexColors: true, map: wh.map, roughness: 0.6, metalness: 0.3 });
    const whMesh = new THREE.Mesh(B.warehouse.build(), whm); whMesh.castShadow = whMesh.receiveShadow = true; this.scene.add(whMesh);
    const roofMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: T.concreteTexture(), roughness: 0.9 });
    const roofMesh = new THREE.Mesh(B.roof.build(), roofMat); roofMesh.castShadow = roofMesh.receiveShadow = true; this.scene.add(roofMesh);
    const slab = new THREE.Mesh(B.slab.build(), new THREE.MeshStandardMaterial({ map: T.sidewalkTexture(), roughness: 0.92 }));
    slab.receiveShadow = true; this.scene.add(slab);
    const lawn = new THREE.Mesh(B.lawn.build(), new THREE.MeshStandardMaterial({ map: T.grassTexture(), roughness: 1 }));
    lawn.receiveShadow = true; this.scene.add(lawn);
    const plaza = new THREE.Mesh(B.plaza.build(), new THREE.MeshStandardMaterial({ map: T.plazaTexture(), roughness: 0.8 }));
    plaza.receiveShadow = true; this.scene.add(plaza);
    const yard = new THREE.Mesh(B.yard.build(), new THREE.MeshStandardMaterial({ vertexColors: true, map: T.concreteTexture(), roughness: 0.95 }));
    yard.receiveShadow = true; this.scene.add(yard);
  }

  // Add a building into the merged geometry + collision.
  addBuilding(o) {
    const { x0, x1, z0, z1, h, style } = o;
    const rng = this.rng;
    const color = col(o.color || '#ffffff');
    const base = CURB;
    const uv = { tower: [25.6, 28.8], deco: [30, 27.2], house: [22, 22], warehouse: [16, 10] }[style];
    const uOff = Math.floor(rng() * 8) / 8, vOff = Math.floor(rng() * 8) / 8;
    const target = this.B[style];
    let tiers = [{ x0, x1, z0, z1, y0: base, y1: base + h }];
    if (style === 'tower' && h > 60) {
      const t1 = base + h * (0.5 + rng() * 0.25);
      const ins = 3 + rng() * 4;
      tiers = [{ x0, x1, z0, z1, y0: base, y1: t1 }, { x0: x0 + ins, x1: x1 - ins, z0: z0 + ins, z1: z1 - ins, y0: t1, y1: base + h }];
      if (h > 110 && (x1 - x0) > 26) {
        const t2 = t1 + (base + h - t1) * 0.7, i2 = ins + 3 + rng() * 3;
        tiers[1].y1 = t2;
        tiers.push({ x0: x0 + i2, x1: x1 - i2, z0: z0 + i2, z1: z1 - i2, y0: t2, y1: base + h + 6 });
      }
    }
    const roofCol = col(o.roofColor || '#9a9893');
    for (const t of tiers) {
      target.walls(t.x0, t.x1, t.z0, t.z1, t.y0, t.y1, uv[0], uv[1], uOff, vOff, color, base);
      if (style === 'house' && o.pitched) {
        this.B.roof.pitched(t.x0 - 0.4, t.x1 + 0.4, t.z0 - 0.4, t.z1 + 0.4, t.y1, Math.min(t.x1 - t.x0, t.z1 - t.z0) * 0.32, col('#b5583a'));
        this.B.roof.top(t.x0 - 0.4, t.x1 + 0.4, t.z0 - 0.4, t.z1 + 0.4, t.y1, 4, col('#7a4030'));
      } else {
        this.B.roof.top(t.x0, t.x1, t.z0, t.z1, t.y1, 8, roofCol);
      }
      this.addBox(t.x0, t.x1, t.z0, t.z1, t.y0 - 1, t.y1 + (o.pitched ? 3 : 0));
    }
    const top = tiers[tiers.length - 1];
    // decorative trims
    if (style === 'deco' || (style === 'house' && !o.pitched)) {
      const tc = col('#f8f6f0');
      this.B.roof.box(top.x0 - 0.15, top.x1 + 0.15, top.z0 - 0.15, top.z1 + 0.15, top.y1 - 0.9, top.y1 + 0.6, 4, tc);
      if (style === 'deco' && h > 14 && rng() < 0.6) {
        // vertical art-deco fin on the longest facade
        const cx = (top.x0 + top.x1) / 2;
        this.B.roof.box(cx - 0.7, cx + 0.7, top.z1 - 0.2, top.z1 + 0.9, base + 3, top.y1 + 3.5, 4, o.accent ? col(o.accent) : tc);
      }
      if (style === 'deco') {
        // ground-floor awning band
        this.B.roof.box(top.x0 - 0.8, top.x1 + 0.8, top.z0 - 0.8, top.z1 + 0.8, base + 3.4, base + 3.7, 4, col(o.accent || pick(PASTELS)));
      }
    }
    if (style === 'tower' || style === 'deco') {
      // rooftop machinery
      const n = 1 + Math.floor(rng() * 3);
      for (let i = 0; i < n; i++) {
        const w = 2 + rng() * 4, d = 2 + rng() * 4;
        const cx = top.x0 + 2 + rng() * Math.max(0.1, top.x1 - top.x0 - 4 - w), cz = top.z0 + 2 + rng() * Math.max(0.1, top.z1 - top.z0 - 4 - d);
        this.B.roof.box(cx, cx + w, cz, cz + d, top.y1, top.y1 + 1.5 + rng() * 2.5, 4, col('#bdbcb8'));
      }
      if (style === 'tower' && h > 90 && rng() < 0.6) {
        const cx = (top.x0 + top.x1) / 2, cz = (top.z0 + top.z1) / 2;
        this.B.roof.box(cx - 0.4, cx + 0.4, cz - 0.4, cz + 0.4, top.y1, top.y1 + 14 + rng() * 10, 4, col('#d0d0d0'));
        this.antennas = this.antennas || [];
        this.antennas.push(new THREE.Vector3(cx, top.y1 + 25, cz));
      }
    }
    const rec = { x0, x1, z0, z1, h: top.y1, style, color: o.color, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2 };
    this.buildings.push(rec);
    return rec;
  }

  genBlock(b, rng) {
    const ix0 = b.x0 + SIDEWALK + 1, ix1 = b.x1 - SIDEWALK - 1, iz0 = b.z0 + SIDEWALK + 1, iz1 = b.z1 - SIDEWALK - 1;
    const W = ix1 - ix0;
    const special = b.special;
    if (special) return this.genSpecial(b, special, rng);

    const sidewalkPalms = (step = 16) => {
      for (const side of ['n', 's', 'e', 'w']) for (let a = -28; a <= 28; a += step) {
        const p = this.sidewalkPoint(b.bi, b.bj, side, a + (rng() - 0.5) * 3, 1.3);
        this.palmSpots.push([p.x, p.z]);
      }
    };

    if (b.type === 'downtown') {
      const centrality = 1.6 - Math.max(Math.abs(b.bi - 4.5), Math.abs(b.bj - 4.5)) * 0.35;
      const split = rng();
      const lots = split < 0.3 ? [[ix0, ix1, iz0, iz1]] : split < 0.65 ? [[ix0, ix0 + W / 2 - 2, iz0, iz1], [ix0 + W / 2 + 2, ix1, iz0, iz1]]
        : [[ix0, ix0 + W / 2 - 2, iz0, iz0 + W / 2 - 2], [ix0 + W / 2 + 2, ix1, iz0, iz0 + W / 2 - 2], [ix0, ix0 + W / 2 - 2, iz0 + W / 2 + 2, iz1], [ix0 + W / 2 + 2, ix1, iz0 + W / 2 + 2, iz1]];
      for (const [a0, a1, c0, c1] of lots) {
        const s = 1 + rng() * 3;
        const h = (35 + rng() * 120) * centrality * (lots.length === 4 ? 0.75 : 1);
        this.addBuilding({ x0: a0 + s, x1: a1 - s, z0: c0 + s, z1: c1 - s, h, style: rng() < 0.82 ? 'tower' : 'deco', color: rng() < 0.82 ? pick(TOWER_TINTS) : pick(PASTELS) });
      }
      for (const side of ['n', 's', 'e', 'w']) for (let a = -24; a <= 24; a += 24) {
        const p = this.sidewalkPoint(b.bi, b.bj, side, a, 1.3);
        this.treeSpots.push([p.x, p.z, 0.8]);
      }
    } else if (b.type === 'deco' || b.type === 'beach') {
      const nx = b.type === 'beach' ? 1 : (rng() < 0.5 ? 2 : 3), nz = b.type === 'beach' ? (rng() < 0.5 ? 2 : 3) : 2;
      const lw = W / nx, ld = W / nz;
      for (let a = 0; a < nx; a++) for (let c = 0; c < nz; c++) {
        const g = 1.5;
        const h = b.type === 'beach' ? 12 + rng() * 34 : 7 + rng() * 18;
        const bx0 = ix0 + a * lw + g, bx1 = ix0 + (a + 1) * lw - g, bz0 = iz0 + c * ld + g, bz1 = iz0 + (c + 1) * ld - g;
        const rec = this.addBuilding({ x0: bx0, x1: bx1, z0: bz0, z1: bz1, h, style: 'deco', color: pick(PASTELS), accent: pick(PASTELS) });
        if (rng() < 0.55) this.addNeonSign(rec, b, rng);
      }
      sidewalkPalms(b.type === 'beach' ? 12 : 20);
    } else if (b.type === 'res') {
      const n = 3, lw = W / n;
      for (let a = 0; a < n; a++) for (let c = 0; c < n; c++) {
        const lx0 = ix0 + a * lw, lz0 = iz0 + c * lw;
        if (rng() < 0.18) {
          this.treeSpots.push([lx0 + lw / 2, lz0 + lw / 2, 1 + rng() * 0.5]);
          continue;
        }
        if (rng() < 0.2) {
          this.addBuilding({ x0: lx0 + 1.5, x1: lx0 + lw - 1.5, z0: lz0 + 1.5, z1: lz0 + lw - 1.5, h: 9 + rng() * 8, style: 'deco', color: pick(PASTELS), accent: pick(PASTELS) });
        } else {
          const w = 9 + rng() * 6, d = 9 + rng() * 6;
          const ox = lx0 + (lw - w) / 2 + (rng() - 0.5) * 2, oz = lz0 + (lw - d) / 2 + (rng() - 0.5) * 2;
          this.addBuilding({ x0: ox, x1: ox + w, z0: oz, z1: oz + d, h: rng() < 0.6 ? 3.6 : 6.8, style: 'house', color: pick(PASTELS), pitched: rng() < 0.65 });
          if (rng() < 0.7) this.palmSpots.push([lx0 + (rng() < 0.5 ? 1.5 : lw - 1.5), lz0 + (rng() < 0.5 ? 1.5 : lw - 1.5)]);
        }
      }
      sidewalkPalms(22);
    } else if (b.type === 'industrial') {
      const horizontal = rng() < 0.5;
      if (horizontal) {
        this.addBuilding({ x0: ix0 + 2, x1: ix1 - 2, z0: iz0 + 2, z1: iz0 + 26, h: 9 + rng() * 4, style: 'warehouse', color: pick(WAREHOUSE) });
        this.addContainers(ix0 + 4, ix1 - 4, iz0 + 34, iz1 - 4, rng);
      } else {
        this.addBuilding({ x0: ix0 + 2, x1: ix0 + 28, z0: iz0 + 2, z1: iz1 - 2, h: 9 + rng() * 4, style: 'warehouse', color: pick(WAREHOUSE) });
        this.addContainers(ix0 + 36, ix1 - 4, iz0 + 4, iz1 - 4, rng);
      }
    } else if (b.type === 'park') {
      for (let k = 0; k < 26; k++) {
        const x = ix0 + 3 + rng() * (W - 6), z = iz0 + 3 + rng() * (W - 6);
        if (rng() < 0.45) this.palmSpots.push([x, z]); else this.treeSpots.push([x, z, 0.9 + rng() * 0.8]);
      }
    } else if (b.type === 'plaza') {
      this.fountainAt = { x: b.cx, z: b.cz };
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        this.palmSpots.push([b.cx + Math.cos(ang) * 22, b.cz + Math.sin(ang) * 22]);
      }
    }
  }

  genSpecial(b, name, rng) {
    const ix0 = b.x0 + SIDEWALK + 1, ix1 = b.x1 - SIDEWALK - 1, iz0 = b.z0 + SIDEWALK + 1, iz1 = b.z1 - SIDEWALK - 1;
    const sign = (rec, text, color, side, y) => this.addSign(rec, text, color, side, y);
    if (name === 'hospital') {
      const r = this.addBuilding({ x0: ix0 + 6, x1: ix1 - 10, z0: iz0 + 6, z1: iz1 - 6, h: 26, style: 'deco', color: '#f4f6f8', accent: '#d9e8f5' });
      sign(r, 'HOSPITAL', '#ff3b3b', 'e', 18);
      sign(r, '+', '#ff3b3b', 'e', 23);
    } else if (name === 'police') {
      const r = this.addBuilding({ x0: ix0 + 4, x1: ix1 - 4, z0: iz0 + 4, z1: iz1 - 18, h: 16, style: 'deco', color: '#c9d4e2', accent: '#22355a' });
      sign(r, 'SOLANO PD', '#5ea8ff', 's', 11);
      this.policeLot = { x: b.cx, z: iz1 - 8 };
    } else if (name === 'gunshop') {
      const r = this.addBuilding({ x0: ix0 + 18, x1: ix1 - 18, z0: iz0 + 1, z1: iz0 + 18, h: 7, style: 'deco', color: '#b9b2a6', accent: '#40362a' });
      sign(r, 'IRON PELICAN ARMS', '#ffb347', 'n', 5);
      this.addBuilding({ x0: ix0 + 2, x1: ix0 + 14, z0: iz0 + 24, z1: iz1 - 2, h: 14, style: 'deco', color: pick(PASTELS) });
      this.addBuilding({ x0: ix1 - 14, x1: ix1 - 2, z0: iz0 + 24, z1: iz1 - 2, h: 18, style: 'deco', color: pick(PASTELS) });
    } else if (name === 'paint') {
      const r = this.addBuilding({ x0: ix0 + 14, x1: ix1 - 6, z0: iz0 + 14, z1: iz1 - 14, h: 8, style: 'warehouse', color: '#d6c9e8' });
      sign(r, 'FRESH COAT', '#ff5fc8', 'w', 6);
    } else if (name === 'garage') {
      const r = this.addBuilding({ x0: ix0 + 6, x1: ix1 - 16, z0: iz0 + 10, z1: iz1 - 10, h: 9, style: 'warehouse', color: '#e8d7b0' });
      sign(r, "MARCO'S AUTO", '#5ef2ff', 'e', 7);
    } else if (name === 'store') {
      const r = this.addBuilding({ x0: ix0 + 2, x1: ix0 + 20, z0: iz0 + 14, z1: iz1 - 14, h: 6, style: 'deco', color: '#ffe8a3', accent: '#2a9df4' });
      sign(r, 'SEASIDE MART', '#fffb7d', 'w', 4.8);
      this.addBuilding({ x0: ix0 + 26, x1: ix1 - 2, z0: iz0 + 2, z1: iz1 - 2, h: 30, style: 'deco', color: pick(PASTELS) });
    } else if (name === 'safehouse') {
      for (let a = 0; a < 3; a++) {
        const w = 14, lw = (ix1 - ix0) / 3, ox = ix0 + a * lw + (lw - w) / 2;
        const rec = this.addBuilding({ x0: ox, x1: ox + w, z0: iz1 - 18, z1: iz1 - 4, h: a === 1 ? 6.8 : 3.6, style: 'house', color: a === 1 ? '#a8e6e2' : pick(PASTELS), pitched: a !== 1 });
        if (a === 1) this.addSign(rec, 'HOME', '#7dff6b', 's', 5);
      }
      for (let k = 0; k < 6; k++) this.treeSpots.push([ix0 + 6 + k * 10, iz0 + 10 + rng() * 20, 1.2]);
    } else if (name === 'vic') {
      const r = this.addBuilding({ x0: ix0 + 2, x1: ix1 - 2, z0: iz0 + 2, z1: iz1 - 22, h: 12, style: 'deco', color: '#d9c8f0', accent: '#7d3c98' });
      sign(r, 'CLUB MAREA', '#c76bff', 's', 8);
    }
    // palms around specials
    for (const side of ['n', 's', 'e', 'w']) for (let a = -24; a <= 24; a += 24) {
      const p = this.sidewalkPoint(b.bi, b.bj, side, a + 6, 1.3);
      this.palmSpots.push([p.x, p.z]);
    }
  }

  addContainers(x0, x1, z0, z1, rng) {
    const target = this.B.warehouse;
    for (let x = x0; x < x1 - 6; x += 3.2) {
      for (let z = z0; z < z1 - 12; z += 13) {
        if (rng() < 0.3) continue;
        const stack = 1 + Math.floor(rng() * 3);
        for (let s = 0; s < stack; s++) {
          const c = col(pick(CONTAINERS));
          const y0 = CURB + s * 2.6;
          target.walls(x, x + 2.5, z, z + 12, y0, y0 + 2.6, 4, 2.6, 0, 0, c, y0);
          this.B.roof.top(x, x + 2.5, z, z + 12, y0 + 2.6, 4, c);
        }
        this.addBox(x, x + 2.5, z, z + 12, 0, CURB + stack * 2.6, 'container');
      }
    }
  }

  addSign(rec, text, color, side, y) {
    const len = Math.min(text.length * 1.3 + 2, side === 'n' || side === 's' ? rec.x1 - rec.x0 - 1 : rec.z1 - rec.z0 - 1);
    const h = len / 4;
    const tex = T.signTexture(text, { color, bg: 'rgba(10,10,20,0.85)', border: true });
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: true });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(len, h), mat);
    const p = signPose(rec, side, y + CURB);
    mesh.position.set(p.x, p.y, p.z); mesh.rotation.y = p.ry;
    this.scene.add(mesh);
    this.signs.push({ mat, base: 1.2, night: 3.2 });
  }

  addNeonSign(rec, b, rng) {
    // pick the facade closest to a road
    const d = { n: rec.z0 - b.z0, s: b.z1 - rec.z1, w: rec.x0 - b.x0, e: b.x1 - rec.x1 };
    const side = Object.keys(d).reduce((a, k) => (d[k] < d[a] ? k : a), 'n');
    if (d[side] > 12) return;
    const [text, color] = NEON[Math.floor(rng() * NEON.length)];
    this._neonTex = this._neonTex || {};
    const tex = this._neonTex[text] || (this._neonTex[text] = T.signTexture(text, { color }));
    const wall = side === 'n' || side === 's' ? rec.x1 - rec.x0 : rec.z1 - rec.z0;
    const w = Math.min(wall * 0.8, 14), h = w / 4;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, color: 0xffffff });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    const y = Math.min(rec.h - h, 4.5 + rng() * 6);
    const p = signPose(rec, side, y);
    mesh.position.set(p.x, p.y, p.z); mesh.rotation.y = p.ry;
    this.scene.add(mesh);
    this.signs.push({ mat, base: 1.0, night: 3.5 });
  }

  buildPier() {
    const wood = new THREE.MeshStandardMaterial({ color: '#8a6a4a', map: T.groundDetailTexture(), roughness: 0.9 });
    wood.map = wood.map.clone(); wood.map.repeat.set(30, 2); wood.map.needsUpdate = true;
    const g = new GeoBuilder(), c = col('#ffffff');
    const y = PIER.y;
    // ramp
    g.quad([PIER.x0, 0.03, PIER.z1], [PIER.rampEnd, y, PIER.z1], [PIER.rampEnd, y, PIER.z0], [PIER.x0, 0.03, PIER.z0], [0, 0, 2, 0, 2, 1, 0, 1], c);
    g.box(PIER.rampEnd, PIER.x1, PIER.z0, PIER.z1, y - 0.5, y, 8, c);
    const p = PIER.plat;
    g.box(p.x0, p.x1, p.z0, p.z1, y - 0.5, y, 8, c);
    const deck = new THREE.Mesh(g.build(), wood);
    deck.receiveShadow = true; deck.castShadow = true;
    this.scene.add(deck);
    // pillars
    const pillars = [];
    for (let x = PIER.rampEnd + 4; x < PIER.x1; x += 9) pillars.push([x, PIER.z0 + 0.5], [x, PIER.z1 - 0.5]);
    for (let x = p.x0 + 4; x < p.x1; x += 12) for (let z = p.z0 + 2; z < p.z1; z += 12) pillars.push([x, z]);
    const pg = new THREE.CylinderGeometry(0.35, 0.35, 12, 8);
    const pm = new THREE.InstancedMesh(pg, new THREE.MeshStandardMaterial({ color: '#5a4636', roughness: 0.9 }), pillars.length);
    const m4 = new THREE.Matrix4();
    pillars.forEach(([x, z], i) => { m4.makeTranslation(x, y - 6.4, z); pm.setMatrixAt(i, m4); });
    this.scene.add(pm);
    // railings (visual + collision)
    const rail = new GeoBuilder(), rc = col('#f3efe6');
    const railRun = (x0, x1, z0, z1) => {
      rail.box(x0, x1, z0, z1, y, y + 1.1, 2, rc);
      this.addBox(x0, x1, z0, z1, y - 0.5, y + 1.1, 'rail');
    };
    railRun(PIER.rampEnd, p.x0, PIER.z0, PIER.z0 + 0.2);
    railRun(PIER.rampEnd, p.x0, PIER.z1 - 0.2, PIER.z1);
    railRun(p.x0, p.x1, p.z0, p.z0 + 0.2);
    railRun(p.x0, p.x1, p.z1 - 0.2, p.z1);
    railRun(p.x1 - 0.2, p.x1, p.z0, p.z1);
    railRun(p.x0, p.x0 + 0.2, p.z0, PIER.z0);
    railRun(p.x0, p.x0 + 0.2, PIER.z1, p.z1);
    const railMesh = new THREE.Mesh(rail.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }));
    railMesh.castShadow = true;
    this.scene.add(railMesh);

    // Ferris wheel
    const fw = new THREE.Group();
    const cx = (p.x0 + p.x1) / 2 + 10, cz = p.z0 + 12, R = 18, hubY = y + R + 3;
    const steel = new THREE.MeshStandardMaterial({ color: '#e8e8ee', metalness: 0.7, roughness: 0.35 });
    const legGeo = new THREE.CylinderGeometry(0.35, 0.5, hubY - y, 8);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(legGeo, steel);
      leg.position.set(cx + sx * 7, (hubY + y) / 2, cz + sz * 2.4);
      leg.rotation.z = sx * 0.36; leg.rotation.x = -sz * 0.05;
      leg.castShadow = true;
      this.scene.add(leg);
    }
    this.addBox(cx - 8, cx + 8, cz - 3, cz + 3, y, y + 4, 'prop');
    const wheel = new THREE.Group();
    wheel.position.set(cx, hubY, cz);
    const rimMat = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#ff4fa3', emissiveIntensity: 0, metalness: 0.5, roughness: 0.4 });
    this.ferrisRim = rimMat;
    for (const dz of [-1.5, 1.5]) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(R, 0.25, 6, 64), rimMat);
      rim.position.z = dz; wheel.add(rim);
    }
    const spokeGeo = new THREE.BoxGeometry(0.15, R * 2, 0.15);
    for (let k = 0; k < 8; k++) for (const dz of [-1.5, 1.5]) {
      const s = new THREE.Mesh(spokeGeo, steel); s.rotation.z = (k / 8) * Math.PI; s.position.z = dz; wheel.add(s);
    }
    const gondolas = [];
    const gcols = ['#ff4fa3', '#5ef2ff', '#ffd24f', '#7dff6b', '#c76bff', '#ff9a3d'];
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const gp = new THREE.Group();
      gp.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(2, 1.8, 2.2), new THREE.MeshStandardMaterial({ color: gcols[k % gcols.length], roughness: 0.5 }));
      cab.position.y = -1.4; gp.add(cab);
      wheel.add(gp); gondolas.push(gp);
    }
    this.scene.add(wheel);
    this.animated.push((dt) => {
      wheel.rotation.z += dt * 0.05;
      for (const gp of gondolas) gp.rotation.z = -wheel.rotation.z;
    });
    // booths
    const bc = ['#ff4fa3', '#5ef2ff', '#ffd24f'];
    for (let k = 0; k < 3; k++) {
      const booth = new THREE.Mesh(new THREE.BoxGeometry(5, 3, 4), new THREE.MeshStandardMaterial({ color: bc[k], roughness: 0.7 }));
      const bx = p.x0 + 10 + k * 9, bz = p.z1 - 6;
      booth.position.set(bx, y + 1.5, bz); booth.castShadow = true;
      this.scene.add(booth);
      this.addBox(bx - 2.5, bx + 2.5, bz - 2, bz + 2, y, y + 3, 'prop');
    }
    this.pierLights = [];
    for (let x = PIER.rampEnd + 10; x < p.x0; x += 20) this.pierLights.push([x, PIER.z0 + 0.4, 0], [x, PIER.z1 - 0.4, Math.PI]);

    // Lighthouse
    const lhx = ISLAND + 22, lhz = ISLAND + 8, base = this.islandHeight(lhx, lhz);
    const lh = new THREE.Group();
    const stripeTex = (() => {
      const cnv = document.createElement('canvas'); cnv.width = 16; cnv.height = 256;
      const ctx = cnv.getContext('2d');
      for (let i = 0; i < 8; i++) { ctx.fillStyle = i % 2 ? '#c8282d' : '#f5f5f0'; ctx.fillRect(0, i * 32, 16, 32); }
      const t = new THREE.CanvasTexture(cnv); t.colorSpace = THREE.SRGBColorSpace; return t;
    })();
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.4, 26, 20), new THREE.MeshStandardMaterial({ map: stripeTex, roughness: 0.6 }));
    tower.position.y = 13; tower.castShadow = true; lh.add(tower);
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, 2.4, 12), new THREE.MeshStandardMaterial({ color: '#fff5d0', emissive: '#fff1b0', emissiveIntensity: 0.2 }));
    lamp.position.y = 27.4; lh.add(lamp);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(2.4, 2.2, 12), new THREE.MeshStandardMaterial({ color: '#c8282d' }));
    cap.position.y = 29.7; lh.add(cap);
    const beamMat = new THREE.MeshBasicMaterial({ color: '#fff3c0', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const beamGeo = new THREE.ConeGeometry(6, 120, 16, 1, true); beamGeo.translate(0, -60, 0); beamGeo.rotateZ(Math.PI / 2);
    const beam = new THREE.Mesh(beamGeo, beamMat); beam.position.y = 27.4; lh.add(beam);
    lh.position.set(lhx, base, lhz);
    this.scene.add(lh);
    this.addBox(lhx - 3.4, lhx + 3.4, lhz - 3.4, lhz + 3.4, base - 1, base + 30, 'building');
    this.lighthouse = { lamp: lamp.material, beam: beamMat };
    this.animated.push((dt) => { beam.rotation.y += dt * 0.8; });
  }

  buildBeach() {
    const rng = this.rng;
    // palms along the coastal strip and the shore
    for (let z = -ISLAND + 10; z < ISLAND; z += 11 + rng() * 6) {
      if (Math.abs(z) < 12) continue;
      this.palmSpots.push([HALF + ROAD / 2 + 3 + rng() * 6, z]);
    }
    // palms on the west/north/south grass belt
    for (let k = 0; k < 160; k++) {
      const side = Math.floor(rng() * 3);
      let x, z;
      if (side === 0) { x = -ISLAND - 4 - rng() * 24; z = (rng() - 0.5) * 2 * (ISLAND + 20); }
      else if (side === 1) { z = -ISLAND - 4 - rng() * 24; x = (rng() - 0.5) * 2 * ISLAND; }
      else { z = ISLAND + 4 + rng() * 24; x = (rng() - 0.5) * 2 * ISLAND; }
      if (rng() < 0.6) this.palmSpots.push([x, z]); else this.treeSpots.push([x, z, 1 + rng() * 0.6]);
    }
    // beach umbrellas
    const ums = [];
    for (let z = -ISLAND + 20; z < ISLAND - 20; z += 9 + rng() * 14) {
      if (Math.abs(z) < 20) continue;
      const x = ISLAND - 2 + rng() * 16;
      ums.push([x, z, this.getGround(x, z)]);
    }
    const poleGeo = new THREE.CylinderGeometry(0.05, 0.05, 2.4, 6); poleGeo.translate(0, 1.2, 0);
    const canGeo = new THREE.ConeGeometry(1.6, 0.6, 10, 1, true); canGeo.translate(0, 2.4, 0);
    const poles = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ color: '#eeeeee' }), ums.length);
    const cans = new THREE.InstancedMesh(canGeo, new THREE.MeshStandardMaterial({ color: '#ffffff', side: THREE.DoubleSide, roughness: 0.7 }), ums.length);
    const ucols = ['#ff4f6d', '#2a9df4', '#ffd24f', '#18c29c', '#ff9a3d', '#ffffff'].map((h) => new THREE.Color(h));
    const m = new THREE.Matrix4();
    ums.forEach(([x, z, y], i) => { m.makeTranslation(x, y, z); poles.setMatrixAt(i, m); cans.setMatrixAt(i, m); cans.setColorAt(i, ucols[i % ucols.length]); });
    cans.castShadow = true;
    this.scene.add(poles, cans);
    // lifeguard towers
    const tcols = ['#ff7eb6', '#5ef2ff', '#ffd24f', '#7dff6b'];
    for (let k = 0; k < 4; k++) {
      const z = -330 + k * 220, x = ISLAND + 8, y = this.getGround(x, z);
      const grp = new THREE.Group();
      const hut = new THREE.Mesh(new THREE.BoxGeometry(3, 2.4, 3), new THREE.MeshStandardMaterial({ color: tcols[k], roughness: 0.6 }));
      hut.position.y = 3.4; hut.castShadow = true; grp.add(hut);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.6, 1.2, 4), new THREE.MeshStandardMaterial({ color: '#ffffff' }));
      roof.position.y = 5.2; roof.rotation.y = Math.PI / 4; grp.add(roof);
      const legs = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.2, 2.6), new THREE.MeshStandardMaterial({ color: '#e8e2d0', wireframe: true }));
      legs.position.y = 1.1; grp.add(legs);
      grp.position.set(x, y, z);
      this.scene.add(grp);
      this.addBox(x - 1.5, x + 1.5, z - 1.5, z + 1.5, y, y + 5, 'prop');
    }
    // boats anchored offshore
    this.boats = [];
    const hullMat = new THREE.MeshStandardMaterial({ color: '#f7f7f5', roughness: 0.3, metalness: 0.1 });
    const accMat = new THREE.MeshStandardMaterial({ color: '#1d2b3a', roughness: 0.2, metalness: 0.4 });
    for (let k = 0; k < 7; k++) {
      const grp = new THREE.Group();
      const L = 10 + rng() * 10;
      const hull = new THREE.Mesh(new THREE.BoxGeometry(L * 0.32, 1.6, L), hullMat);
      hull.position.y = 0.4; grp.add(hull);
      const bow = new THREE.Mesh(new THREE.ConeGeometry(L * 0.16, L * 0.35, 4), hullMat);
      bow.rotation.x = Math.PI / 2; bow.rotation.y = Math.PI / 4; bow.scale.set(1, 1, 0.6); bow.position.set(0, 0.4, L / 2 + L * 0.17); grp.add(bow);
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(L * 0.26, 1.4, L * 0.4), accMat);
      cabin.position.set(0, 1.8, -L * 0.05); grp.add(cabin);
      const x = ISLAND + 120 + rng() * 300, z = (rng() - 0.5) * 800;
      grp.position.set(x, WATER_LEVEL, z); grp.rotation.y = rng() * Math.PI * 2;
      this.scene.add(grp);
      this.boats.push({ grp, phase: rng() * 10 });
    }
    this.animated.push((dt, t) => {
      for (const b of this.boats) {
        b.grp.position.y = WATER_LEVEL + Math.sin(t * 0.8 + b.phase) * 0.15;
        b.grp.rotation.z = Math.sin(t * 0.6 + b.phase) * 0.04;
        b.grp.rotation.x = Math.sin(t * 0.5 + b.phase * 2) * 0.03;
      }
    });
    // stunt ramps
    const ramps = [
      { x: ISLAND + 2, z: -180, fx: 0, fz: 1, len: 14, w: 6, h: 3.2 },
      { x: this.blocks[7][2].cx - 20, z: this.blocks[7][2].cz, fx: 1, fz: 0, len: 12, w: 6, h: 2.8 },
      { x: this.blocks[1][4].cx, z: this.blocks[1][4].z1 - 5, fx: 0, fz: -1, len: 14, w: 6, h: 3.4 },
    ];
    const rampMat = new THREE.MeshStandardMaterial({ color: '#d9a920', roughness: 0.6, metalness: 0.3 });
    for (const r of ramps) {
      r.base = this.getGround(r.x, r.z);
      this.ramps.push(r);
      const shape = new THREE.Shape();
      shape.moveTo(0, 0); shape.lineTo(r.len, 0); shape.lineTo(r.len, r.h); shape.lineTo(0, 0);
      const geo = new THREE.ExtrudeGeometry(shape, { depth: r.w, bevelEnabled: false });
      geo.translate(0, 0, -r.w / 2);
      const mesh = new THREE.Mesh(geo, rampMat);
      mesh.position.set(r.x, r.base, r.z);
      mesh.rotation.y = Math.atan2(-r.fz, r.fx);
      mesh.castShadow = mesh.receiveShadow = true;
      this.scene.add(mesh);
    }
  }

  buildProps() {
    const rng = this.rng;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();

    // ---- palm trees ----
    const palms = this.palmSpots.filter(([x, z]) => !this.isWater(x, z));
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.28, 1, 7, 4); trunkGeo.translate(0, 0.5, 0);
    // bend the trunk
    const tp = trunkGeo.attributes.position;
    for (let i = 0; i < tp.count; i++) { const yy = tp.getY(i); tp.setX(i, tp.getX(i) + yy * yy * 0.6); }
    trunkGeo.computeVertexNormals();
    const crown = palmCrownGeometry();
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#8a7358', roughness: 0.95 });
    const leafMat = new THREE.MeshStandardMaterial({ color: '#4f8a2e', roughness: 0.8, side: THREE.DoubleSide, vertexColors: true });
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, palms.length);
    const crowns = new THREE.InstancedMesh(crown, leafMat, palms.length);
    palms.forEach(([x, z], i) => {
      const h = 7 + rng() * 6, y = this.getGround(x, z), rot = rng() * Math.PI * 2;
      q.setFromEuler(e.set(0, rot, 0)); s.set(1, h, 1); p.set(x, y, z);
      m4.compose(p, q, s); trunks.setMatrixAt(i, m4);
      const off = 0.6; // bend offset at top
      p.set(x + Math.cos(rot) * off, y + h, z - Math.sin(rot) * off);
      const sc = 0.9 + rng() * 0.35; s.set(sc, sc, sc);
      q.setFromEuler(e.set(0, rng() * 6.28, 0));
      m4.compose(p, q, s); crowns.setMatrixAt(i, m4);
      this.addBox(x - 0.35, x + 0.35, z - 0.35, z + 0.35, y - 1, y + h, 'tree');
    });
    trunks.castShadow = crowns.castShadow = true;
    this.scene.add(trunks, crowns);

    // ---- round trees ----
    const trees = this.treeSpots.filter(([x, z]) => !this.isWater(x, z));
    const tGeo = new THREE.CylinderGeometry(0.18, 0.26, 3, 6); tGeo.translate(0, 1.5, 0);
    const fGeo = new THREE.IcosahedronGeometry(2.4, 1); fGeo.translate(0, 4.6, 0);
    const fp = fGeo.attributes.position;
    for (let i = 0; i < fp.count; i++) { const k = 1 + (Math.sin(fp.getX(i) * 3.1) * Math.cos(fp.getZ(i) * 2.7)) * 0.12; fp.setXYZ(i, fp.getX(i) * k, 4.6 + (fp.getY(i) - 4.6) * k * 0.85, fp.getZ(i) * k); }
    fGeo.computeVertexNormals();
    const tTrunks = new THREE.InstancedMesh(tGeo, trunkMat, trees.length);
    const tFol = new THREE.InstancedMesh(fGeo, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85, flatShading: true }), trees.length);
    const greens = ['#3f7a34', '#4e8a3a', '#2f6b2f', '#5f9440', '#6b8f3a'].map((h) => new THREE.Color(h));
    trees.forEach(([x, z, sc], i) => {
      const y = this.getGround(x, z);
      q.setFromEuler(e.set(0, rng() * 6.28, 0)); s.set(sc, sc * (0.9 + rng() * 0.3), sc); p.set(x, y, z);
      m4.compose(p, q, s); tTrunks.setMatrixAt(i, m4); tFol.setMatrixAt(i, m4);
      tFol.setColorAt(i, greens[i % greens.length]);
      this.addBox(x - 0.3, x + 0.3, z - 0.3, z + 0.3, y - 1, y + 7 * sc, 'tree');
    });
    tTrunks.castShadow = tFol.castShadow = true;
    this.scene.add(tTrunks, tFol);

    // ---- street lights ----
    const lights = [];
    for (let bi = 0; bi < N; bi++) for (let bj = 0; bj < N; bj++) {
      for (const side of ['n', 's', 'e', 'w']) for (const a of [-22, 6]) {
        const sp = this.sidewalkPoint(bi, bj, side, a, 0.6);
        lights.push([sp.x, sp.z, sp.h]); // arm points toward the road
      }
    }
    for (let z = -ISLAND + 30; z < ISLAND - 10; z += 45) lights.push([HALF + ROAD / 2 + 0.8, z, -Math.PI / 2]);
    for (const [x, z, h] of this.pierLights) lights.push([x, z, h]);
    this.streetLights = lights;
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.13, 8, 6); poleGeo.translate(0, 4, 0);
    const armGeo = new THREE.BoxGeometry(0.1, 0.1, 2.4); armGeo.translate(0, 7.9, 1.1);
    const headGeo = new THREE.BoxGeometry(0.45, 0.14, 0.8); headGeo.translate(0, 7.82, 2.2);
    const poleMat = new THREE.MeshStandardMaterial({ color: '#3a3f44', metalness: 0.6, roughness: 0.5 });
    this.lampMat = new THREE.MeshStandardMaterial({ color: '#fff6dc', emissive: '#ffd9a0', emissiveIntensity: 0 });
    const poleI = new THREE.InstancedMesh(poleGeo, poleMat, lights.length);
    const armI = new THREE.InstancedMesh(armGeo, poleMat, lights.length);
    const headI = new THREE.InstancedMesh(headGeo, this.lampMat, lights.length);
    // ground light pools
    const poolGeo = new THREE.PlaneGeometry(14, 14); poolGeo.rotateX(-Math.PI / 2);
    this.poolMat = new THREE.MeshBasicMaterial({ map: T.glowTexture('rgba(255,210,150,0.55)', 'rgba(255,180,100,0)'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 });
    const poolI = new THREE.InstancedMesh(poolGeo, this.poolMat, lights.length);
    lights.forEach(([x, z, h], i) => {
      const y = this.getGround(x, z);
      q.setFromEuler(e.set(0, h, 0)); s.set(1, 1, 1); p.set(x, y, z);
      m4.compose(p, q, s); poleI.setMatrixAt(i, m4); armI.setMatrixAt(i, m4); headI.setMatrixAt(i, m4);
      p.set(x + Math.sin(h) * 2.6, 0.06 + (y > 1 ? y : 0.0), z + Math.cos(h) * 2.6);
      m4.compose(p, q, s); poolI.setMatrixAt(i, m4);
    });
    poleI.castShadow = true;
    poolI.renderOrder = 2;
    this.scene.add(poleI, armI, headI, poolI);

    // ---- traffic lights ----
    this.signalHeads = [];
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
      for (const [dx, dz] of dirs) {
        // approach exists if the node behind exists
        const pi = i - dx, pj = j - dz;
        if (pi < 0 || pi > N || pj < 0 || pj > N) continue;
        const rx = -dz, rz = dx; // right-hand vector
        const nx = roadPos(i), nz = roadPos(j);
        const px = nx + dx * (ROAD / 2 + 1) + rx * (ROAD / 2 + 1), pz = nz + dz * (ROAD / 2 + 1) + rz * (ROAD / 2 + 1);
        this.signalHeads.push({ i, j, ns: dz !== 0, px, pz, dx, dz, rx, rz, state: '' });
      }
    }
    const sh = this.signalHeads;
    const sPole = new THREE.CylinderGeometry(0.12, 0.15, 6.4, 6); sPole.translate(0, 3.2, 0);
    const sArm = new THREE.BoxGeometry(0.12, 0.12, 6.5); sArm.translate(0, 6.2, 3.25);
    const sBox = new THREE.BoxGeometry(0.45, 1.3, 0.35); sBox.translate(0, 5.5, 5.6);
    const lampGeo = new THREE.SphereGeometry(0.13, 8, 6);
    const darkMat = new THREE.MeshStandardMaterial({ color: '#1e2226', roughness: 0.6, metalness: 0.4 });
    const spI = new THREE.InstancedMesh(sPole, darkMat, sh.length);
    const saI = new THREE.InstancedMesh(sArm, darkMat, sh.length);
    const sbI = new THREE.InstancedMesh(sBox, darkMat, sh.length);
    const lampMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    this.sigLamps = [0, 1, 2].map(() => new THREE.InstancedMesh(lampGeo, lampMat, sh.length));
    const off = [0.4, 0, -0.4];
    sh.forEach((hd, k) => {
      // pole sits at corner, arm extends over road toward the left (−right)
      const yaw = Math.atan2(-hd.rx, -hd.rz);
      q.setFromEuler(e.set(0, yaw, 0)); s.set(1, 1, 1); p.set(hd.px, CURB, hd.pz);
      m4.compose(p, q, s); spI.setMatrixAt(k, m4); saI.setMatrixAt(k, m4); sbI.setMatrixAt(k, m4);
      // lamp positions: box centre is 5.6 along arm direction, facing −d (toward driver)
      const ax = -hd.rx, az = -hd.rz;
      for (let L = 0; L < 3; L++) {
        p.set(hd.px + ax * 5.6 - hd.dx * 0.2, CURB + 5.5 + off[L], hd.pz + az * 5.6 - hd.dz * 0.2);
        m4.compose(p, q, s); this.sigLamps[L].setMatrixAt(k, m4);
        this.sigLamps[L].setColorAt(k, new THREE.Color(0x111111));
      }
    });
    this.scene.add(spI, saI, sbI, ...this.sigLamps);

    // ---- billboards on downtown roofs ----
    const kinds = ['fizz', 'lumen', 'coco', 'savings', 'radio'];
    const tall = this.buildings.filter((b) => b.style === 'tower' && b.h > 40 && b.h < 110);
    for (let k = 0; k < Math.min(8, tall.length); k++) {
      const b = tall[Math.floor(rng() * tall.length)];
      const tex = T.billboardTexture(kinds[k % kinds.length]);
      const mat = new THREE.MeshStandardMaterial({ map: tex, emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.2, roughness: 0.6 });
      const bw = Math.min(16, b.x1 - b.x0 - 2), bh = bw / 2;
      const board = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), mat);
      board.position.set(b.cx, b.h + 3 + bh / 2, b.z1 - 1.5);
      this.scene.add(board);
      const back = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.3), darkMat);
      back.position.set(b.cx, b.h + 3 + bh / 2, b.z1 - 1.7); this.scene.add(back);
      this.signs.push({ mat, base: 0.15, night: 1.2, emissive: true });
    }

    // ---- fountain ----
    if (this.fountainAt) {
      const { x, z } = this.fountainAt;
      const stone = new THREE.MeshStandardMaterial({ color: '#d8cbb3', roughness: 0.8 });
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(9, 9.5, 1, 32), stone); bowl.position.set(x, CURB + 0.5, z);
      const water = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 8.5, 0.2, 32), new THREE.MeshStandardMaterial({ color: '#3aa6c8', roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.85 }));
      water.position.set(x, CURB + 0.9, z);
      const col1 = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.2, 4, 16), stone); col1.position.set(x, CURB + 2, z);
      const top = new THREE.Mesh(new THREE.CylinderGeometry(3, 2, 0.6, 24), stone); top.position.set(x, CURB + 4, z);
      bowl.receiveShadow = true; col1.castShadow = true;
      this.scene.add(bowl, water, col1, top);
      this.addBox(x - 9, x + 9, z - 9, z + 9, 0, CURB + 1, 'prop');
      this.fountain = { x, y: CURB + 4.3, z };
    }
  }

  buildWater() {
    this.waterNormal = T.waterNormalTexture();
    this.waterNormal.repeat.set(220, 220);
    const m = new THREE.MeshStandardMaterial({ color: '#1b6f8a', roughness: 0.06, metalness: 0.0, normalMap: this.waterNormal, normalScale: new THREE.Vector2(0.45, 0.45), transparent: true, opacity: 0.82 });
    this.waterMat = m;
    const water = new THREE.Mesh(new THREE.PlaneGeometry(7000, 7000), m);
    water.rotation.x = -Math.PI / 2;
    water.position.y = WATER_LEVEL;
    water.receiveShadow = true;
    water.renderOrder = 1;
    this.scene.add(water);
  }

  // ---------------- per-frame ----------------
  update(dt, t, night, wet) {
    for (const f of this.animated) f(dt, t);
    this.waterNormal.offset.x = (t * 0.004) % 1;
    this.waterNormal.offset.y = (t * 0.0025) % 1;
    for (const m of this.windowMats) m.emissiveIntensity = night * 0.75;
    this.lampMat.emissiveIntensity = night * 3;
    this.poolMat.opacity = night * 0.9;
    this.ferrisRim.emissiveIntensity = night * 2.5;
    this.lighthouse.lamp.emissiveIntensity = 0.2 + night * 4;
    this.lighthouse.beam.opacity = night * 0.12;
    for (const s of this.signs) {
      const k = s.base + (s.night - s.base) * night;
      if (s.emissive) s.mat.emissiveIntensity = k; else s.mat.color.setScalar(k);
    }
    this.roadMat.roughness = this.interMat.roughness = 0.88 - wet * 0.6;
    this.roadMat.metalness = this.interMat.metalness = wet * 0.25;
    // traffic signals
    this.lightTime += dt;
    const colors = { r: [new THREE.Color(6, 0.3, 0.2), new THREE.Color(0.12, 0.08, 0), new THREE.Color(0, 0.1, 0.05)],
      y: [new THREE.Color(0.15, 0.02, 0.02), new THREE.Color(6, 3.5, 0), new THREE.Color(0, 0.1, 0.05)],
      g: [new THREE.Color(0.15, 0.02, 0.02), new THREE.Color(0.12, 0.08, 0), new THREE.Color(0, 5, 1.6)] };
    let dirty = false;
    for (let k = 0; k < this.signalHeads.length; k++) {
      const hd = this.signalHeads[k];
      const st = this.lightState(hd.i, hd.j, hd.ns, this.lightTime);
      if (st !== hd.state) {
        hd.state = st; dirty = true;
        for (let L = 0; L < 3; L++) this.sigLamps[L].setColorAt(k, colors[st][L]);
      }
    }
    if (dirty) for (const l of this.sigLamps) l.instanceColor.needsUpdate = true;
  }
}

function signPose(rec, side, y) {
  const o = 0.25;
  switch (side) {
    case 'n': return { x: rec.cx, y, z: rec.z0 - o, ry: Math.PI };
    case 's': return { x: rec.cx, y, z: rec.z1 + o, ry: 0 };
    case 'w': return { x: rec.x0 - o, y, z: rec.cz, ry: -Math.PI / 2 };
    default: return { x: rec.x1 + o, y, z: rec.cz, ry: Math.PI / 2 };
  }
}

function palmCrownGeometry() {
  const pos = [], colr = [], idx = [];
  const fronds = 9, segs = 7;
  let n = 0;
  for (let f = 0; f < fronds; f++) {
    const a = (f / fronds) * Math.PI * 2 + (f % 2) * 0.2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const len = 3.6 + (f % 3) * 0.5, droop = 1.6 + (f % 2) * 0.6;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const r = t * len, y = 0.4 * t - droop * t * t;
      const w = Math.sin(Math.PI * Math.min(1, t * 1.15)) * 0.55 + 0.04;
      const px = ca * r, pz = sa * r;
      // left & right edge (perpendicular), with slight V fold
      pos.push(px - sa * w, y - w * 0.25, pz + ca * w, px + sa * w, y - w * 0.25, pz - ca * w);
      const g = 0.75 + t * 0.35;
      colr.push(0.35 * g, 0.62 * g, 0.22 * g, 0.3 * g, 0.55 * g, 0.2 * g);
      if (s > 0) { const b = n - 2; idx.push(b, b + 1, n, b + 1, n + 1, n); }
      n += 2;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
