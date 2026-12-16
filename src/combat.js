// Weapons, hit detection, explosions, grenades and pickups.
import * as THREE from 'three';
import { WATER_LEVEL } from './config.js';
import { clamp, rand } from './util.js';

export const WEAPONS = {
  fist:    { name: 'Fists',          melee: true, dmg: 14, rate: 0.45, range: 1.8, icon: '👊' },
  pistol:  { name: 'P9 Pistol',      dmg: 30, rate: 0.2,  mag: 12, spread: 0.008, auto: false, npcRate: 0.9,  npcDmg: 6,  price: 400,  ammoPrice: 60,  ammoPack: 36,  icon: '🔫' },
  smg:     { name: 'Viper SMG',      dmg: 17, rate: 0.075, mag: 30, spread: 0.028, auto: true,  npcRate: 0.32, npcDmg: 4,  price: 1500, ammoPrice: 120, ammoPack: 120, icon: '🔫' },
  shotgun: { name: 'Pump Shotgun',   dmg: 15, pellets: 9, rate: 0.85, mag: 6, spread: 0.075, auto: false, npcRate: 1.5, npcDmg: 14, price: 2000, ammoPrice: 100, ammoPack: 24, icon: '🔫' },
  rifle:   { name: 'Carbine Rifle',  dmg: 34, rate: 0.11, mag: 30, spread: 0.012, auto: true,  npcRate: 0.45, npcDmg: 8,  price: 3800, ammoPrice: 180, ammoPack: 120, icon: '🔫' },
};
export const WEAPON_ORDER = ['fist', 'pistol', 'smg', 'shotgun', 'rifle'];

const PED_SPHERES = [[1.62, 0.14, 3.0], [1.28, 0.26, 1.0], [0.92, 0.22, 0.9], [0.5, 0.2, 0.6]];

const _v = new THREE.Vector3(), _o = new THREE.Vector3(), _d = new THREE.Vector3(), _n = new THREE.Vector3();

function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
  const lx = ox - cx, ly = oy - cy, lz = oz - cz;
  const b = lx * dx + ly * dy + lz * dz;
  const c = lx * lx + ly * ly + lz * lz - r * r;
  const h = b * b - c;
  if (h < 0) return -1;
  const t = -b - Math.sqrt(h);
  return t;
}

export class Combat {
  constructor(game) {
    this.game = game;
    this.grenades = [];
    this.grenadeGeo = new THREE.SphereGeometry(0.1, 8, 6);
    this.grenadeMat = new THREE.MeshStandardMaterial({ color: '#3d4a2a', roughness: 0.6 });
  }

  // Returns closest hit along a (normalised) ray.
  raycast(o, d, maxDist, opts = {}) {
    const g = this.game;
    let best = { t: maxDist, kind: 'none' };
    const minT = opts.minT || 0;
    // world boxes
    const wh = g.world.grid.raycast(o.x, o.y, o.z, d.x, d.y, d.z, maxDist);
    if (wh && wh.t < best.t && wh.t >= minT) best = { t: wh.t, kind: 'world', normal: new THREE.Vector3(wh.nx, wh.ny, wh.nz) };
    // ground / water (march)
    if (d.y < -0.001) {
      let t = Math.max(minT, 0), step = 2;
      for (let k = 0; k < 200 && t < best.t; k++, t += step) {
        const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
        const gy = Math.max(g.world.getGround(x, z), WATER_LEVEL);
        if (y <= gy) {
          // refine
          let a = t - step, b = t;
          for (let i = 0; i < 6; i++) { const m = (a + b) / 2; const yy = o.y + d.y * m, xx = o.x + d.x * m, zz = o.z + d.z * m; if (yy <= Math.max(g.world.getGround(xx, zz), WATER_LEVEL)) b = m; else a = m; }
          const hx = o.x + d.x * b, hz = o.z + d.z * b;
          const water = g.world.getGround(hx, hz) < WATER_LEVEL;
          if (b < best.t) best = { t: b, kind: water ? 'water' : 'ground', normal: new THREE.Vector3(0, 1, 0) };
          break;
        }
      }
    }
    // peds
    if (!opts.noPeds) for (const p of g.peds.list) {
      if (p === opts.ignore) continue;
      if (p.dead && !opts.hitDead) continue;
      const s = p.h.o.scale;
      for (const [hy, r, mult] of PED_SPHERES) {
        const t = raySphere(o.x, o.y, o.z, d.x, d.y, d.z, p.pos.x, p.pos.y + hy * s, p.pos.z, r);
        if (t >= minT && t < best.t) best = { t, kind: 'ped', ped: p, mult, normal: d.clone().negate() };
      }
    }
    // player (for NPC rays)
    if (opts.player && !g.player.vehicle && !g.player.dead) {
      const P = g.player.pos;
      for (const [hy, r, mult] of PED_SPHERES) {
        const t = raySphere(o.x, o.y, o.z, d.x, d.y, d.z, P.x, P.y + hy, P.z, r + 0.05);
        if (t >= minT && t < best.t) best = { t, kind: 'player', mult, normal: d.clone().negate() };
      }
    }
    // vehicles (OBB)
    for (const v of g.vehicles) {
      if (v === opts.ignoreVehicle) continue;
      const dx = o.x - v.pos.x, dy = o.y - v.pos.y, dz = o.z - v.pos.z;
      const s = Math.sin(v.heading), c = Math.cos(v.heading);
      const lox = dx * c - dz * s, loz = dx * s + dz * c;
      const ldx = d.x * c - d.z * s, ldz = d.x * s + d.z * c;
      const box = { minX: -v.def.W / 2, maxX: v.def.W / 2, minY: 0.25, maxY: v.def.roof, minZ: -v.def.L / 2, maxZ: v.def.L / 2 };
      const r = rayBoxLocal(lox, dy, loz, ldx, d.y, ldz, box);
      if (r !== null && r >= minT && r < best.t) best = { t: r, kind: 'vehicle', vehicle: v, normal: d.clone().negate() };
    }
    // helicopter
    const heli = g.police.heli;
    if (heli && !heli.dead) {
      const t = raySphere(o.x, o.y, o.z, d.x, d.y, d.z, heli.pos.x, heli.pos.y, heli.pos.z, 2.6);
      if (t >= minT && t < best.t) best = { t, kind: 'heli', heli, normal: d.clone().negate() };
    }
    best.point = new THREE.Vector3(o.x + d.x * best.t, o.y + d.y * best.t, o.z + d.z * best.t);
    return best;
  }

  // Player shooting along the camera ray.
  playerShoot(weaponKey, muzzle) {
    const g = this.game, W = WEAPONS[weaponKey];
    const cam = g.camera;
    const o = cam.position.clone();
    const fwd = new THREE.Vector3(); cam.getWorldDirection(fwd);
    const P = g.player;
    const minT = Math.max(0, o.distanceTo(P.vehicle ? P.vehicle.pos : P.pos) - 0.5);
    const pellets = W.pellets || 1;
    const moving = P.vehicle ? 1.8 : (P.speed > 3 ? 1.6 : 1);
    for (let k = 0; k < pellets; k++) {
      const d = fwd.clone();
      const sp = W.spread * moving;
      d.x += (Math.random() - 0.5) * sp * 2; d.y += (Math.random() - 0.5) * sp * 2; d.z += (Math.random() - 0.5) * sp * 2;
      d.normalize();
      const hit = this.raycast(o, d, 220, { minT, ignoreVehicle: P.vehicle });
      if (k < 3) g.effects.tracer(muzzle, hit.point);
      this.applyHit(hit, W.dmg, true, d);
    }
    g.effects.muzzle(muzzle, fwd);
    g.audio && g.audio.gunshot(weaponKey, muzzle, true);
    g.peds.alertAll(muzzle, 50, 1.5);
    g.police.crime('shots', P.pos);
    P.lastShotT = g.time;
  }

  applyHit(hit, dmg, byPlayer, dir) {
    const g = this.game;
    switch (hit.kind) {
      case 'ped': {
        const p = hit.ped;
        const wasDead = p.dead;
        p.takeDamage(dmg * hit.mult, g.player.pos, byPlayer, dir);
        g.effects.impact(hit.point, hit.normal, 'flesh');
        if (!wasDead && p.dead && hit.mult >= 3 && byPlayer) g.hud && g.hud.hitmarker(true);
        else if (byPlayer) g.hud && g.hud.hitmarker(false);
        if (byPlayer && p.kind === 'cop') g.police.crime('assaultCop', p.pos);
        break;
      }
      case 'vehicle':
        hit.vehicle.damage(dmg * 2.2, byPlayer);
        g.effects.impact(hit.point, hit.normal, 'metal');
        if (byPlayer && hit.vehicle.police) g.police.crime('shootCop', hit.vehicle.pos);
        if (hit.vehicle.ai && hit.vehicle.ai.mode === 'traffic') hit.vehicle.ai.panicT = 10;
        break;
      case 'heli':
        hit.heli.damage(dmg, byPlayer);
        g.effects.impact(hit.point, hit.normal, 'metal');
        break;
      case 'water':
        g.effects.impact(hit.point, hit.normal, 'water');
        break;
      case 'world': case 'ground':
        g.effects.impact(hit.point, hit.normal, 'world');
        break;
    }
  }

  // NPC (cop / gang) shooting at the player.
  npcShoot(ped, tgt, dist) {
    const g = this.game, W = g.weapons ? null : null; void W;
    const Wd = WEAPONS[ped.weapon || 'pistol'];
    const muzzle = ped.h.muzzleWorld(new THREE.Vector3());
    const P = g.player;
    let acc = clamp(0.75 - dist / 70, 0.12, 0.7);
    if (P.vehicle) acc *= 0.55; else if (P.speed > 4) acc *= 0.6;
    if (P.crouch) acc *= 0.7;
    acc *= g.police.accuracyMul || 1;
    const aim = new THREE.Vector3(tgt.x, tgt.y + (P.vehicle ? 0.9 : 1.2), tgt.z);
    const hitIt = Math.random() < acc;
    if (!hitIt) { aim.x += rand(-1.5, 1.5); aim.y += rand(-0.6, 1.2); aim.z += rand(-1.5, 1.5); }
    const d = aim.clone().sub(muzzle).normalize();
    const hit = this.raycast(muzzle, d, 120, { ignore: ped, player: true, noPeds: false });
    g.effects.tracer(muzzle, hit.point);
    g.effects.muzzle(muzzle, d);
    g.audio && g.audio.gunshot(ped.weapon || 'pistol', muzzle, false);
    const pellets = Wd.pellets ? 3 : 1;
    if (hit.kind === 'player') P.damage(Wd.npcDmg * pellets * (hit.mult > 2 ? 1.5 : 1), muzzle);
    else if (hit.kind === 'vehicle' && hit.vehicle === P.vehicle) { hit.vehicle.damage(Wd.npcDmg * 3, false); if (Math.random() < 0.25) P.damage(Wd.npcDmg * 0.6, muzzle); g.effects.impact(hit.point, hit.normal, 'metal'); }
    else this.applyHit(hit, Wd.npcDmg * 2, false, d);
  }

  melee(attacker) {
    const g = this.game, P = g.player;
    const f = new THREE.Vector3(Math.sin(P.heading), 0, Math.cos(P.heading));
    let best = null, bd = 2.0;
    for (const p of g.peds.list) {
      if (p.dead) continue;
      const dx = p.pos.x - P.pos.x, dz = p.pos.z - P.pos.z, d = Math.hypot(dx, dz);
      if (d < bd && (dx * f.x + dz * f.z) / (d || 1) > 0.4) { best = p; bd = d; }
    }
    if (best) {
      best.takeDamage(WEAPONS.fist.dmg * rand(0.8, 1.3), P.pos, true, f);
      best.knock = { vx: f.x * 3, vz: f.z * 3 };
      g.audio && g.audio.punch(best.pos);
      g.effects.impact(best.pos.clone().setY(best.pos.y + 1.4), f.clone().negate(), 'flesh');
      if (best.kind === 'cop') g.police.crime('assaultCop', best.pos);
      else g.police.crime('assault', best.pos);
      return true;
    }
    return false;
  }

  explosion(pos, radius, by, sourceVehicle) {
    const g = this.game;
    g.effects.explosion(pos, radius / 9);
    g.audio && g.audio.explosion(pos);
    const P = g.player;
    const pd = pos.distanceTo(P.vehicle ? P.vehicle.pos : P.pos);
    g.effects.shake = Math.max(g.effects.shake, clamp(1.2 - pd / 60, 0, 1));
    if (pd < radius) {
      const k = 1 - pd / radius;
      P.damage(110 * k, pos);
      if (!P.vehicle && k > 0.2) P.knockback(pos, 8 * k);
    }
    for (const p of g.peds.list) {
      const d = pos.distanceTo(p.pos);
      if (d < radius) {
        const k = 1 - d / radius;
        const dir = p.pos.clone().sub(pos).setY(0).normalize();
        if (!p.dead) p.takeDamage(240 * k, pos, by === 'player', dir);
        p.knock = { vx: dir.x * 12 * k, vz: dir.z * 12 * k }; p.vy = 6 * k; p.airborne = true; p.pos.y += 0.2;
      }
    }
    for (const v of g.vehicles) {
      if (v === sourceVehicle) continue;
      const d = pos.distanceTo(v.pos);
      if (d < radius * 1.3) {
        const k = 1 - d / (radius * 1.3);
        v.damage(900 * k, by === 'player');
        const dx = v.pos.x - pos.x, dz = v.pos.z - pos.z, l = Math.hypot(dx, dz) || 1;
        v.vx += (dx / l) * 14 * k; v.vz += (dz / l) * 14 * k; v.vy += 7 * k; v.grounded = false;
        v.yawRate += (Math.random() - 0.5) * 3 * k;
      }
    }
    const heli = g.police.heli;
    if (heli && !heli.dead && pos.distanceTo(heli.pos) < radius) heli.damage(500, by === 'player');
    g.peds.alertAll(pos, 80, 2);
    if (by === 'player') g.police.crime('explosion', pos);
  }

  throwGrenade(from, dir) {
    const m = new THREE.Mesh(this.grenadeGeo, this.grenadeMat);
    m.castShadow = true;
    this.game.scene.add(m);
    const vel = dir.clone().multiplyScalar(17); vel.y += 5;
    this.grenades.push({ pos: from.clone(), vel, t: 2.6, m });
  }

  update(dt) {
    const g = this.game;
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const gr = this.grenades[i];
      gr.t -= dt;
      gr.vel.y -= 18 * dt;
      gr.pos.addScaledVector(gr.vel, dt);
      const gy = g.world.getGround(gr.pos.x, gr.pos.z);
      if (gr.pos.y < gy + 0.1) { gr.pos.y = gy + 0.1; gr.vel.y *= -0.35; gr.vel.x *= 0.6; gr.vel.z *= 0.6; }
      const hit = g.world.grid.resolveCircle(gr.pos, 0.1, gr.pos.y, 0.2);
      if (hit) { const vn = gr.vel.x * hit.nx + gr.vel.z * hit.nz; gr.vel.x -= 1.6 * vn * hit.nx; gr.vel.z -= 1.6 * vn * hit.nz; }
      gr.m.position.copy(gr.pos);
      gr.m.rotation.x += dt * 10;
      if (gr.t <= 0) {
        g.scene.remove(gr.m);
        this.grenades.splice(i, 1);
        this.explosion(gr.pos, 9, 'player');
      }
    }
  }
}

function rayBoxLocal(ox, oy, oz, dx, dy, dz, b) {
  let tmin = -Infinity, tmax = Infinity;
  const ax = [[ox, dx, b.minX, b.maxX], [oy, dy, b.minY, b.maxY], [oz, dz, b.minZ, b.maxZ]];
  for (const [o, d, lo, hi] of ax) {
    if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) return null; continue; }
    let t1 = (lo - o) / d, t2 = (hi - o) / d;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
  }
  if (tmax < tmin || tmax < 0) return null;
  return Math.max(0, tmin);
}

// ---------------------------------------------------------------------------------------
const PICKUP_STYLE = {
  cash:   { color: '#36d26b', geo: () => new THREE.BoxGeometry(0.35, 0.12, 0.2) },
  health: { color: '#ff3b3b', geo: () => { const g = new THREE.BoxGeometry(0.5, 0.16, 0.16); const g2 = new THREE.BoxGeometry(0.16, 0.5, 0.16); return mergeTwo(g, g2); } },
  armor:  { color: '#3b8bff', geo: () => new THREE.CylinderGeometry(0.28, 0.2, 0.42, 6) },
  weapon: { color: '#ffb347', geo: () => new THREE.BoxGeometry(0.12, 0.18, 0.6) },
  grenade:{ color: '#7d9a3a', geo: () => new THREE.SphereGeometry(0.16, 8, 6) },
};

function mergeTwo(a, b) {
  const g = new THREE.BufferGeometry();
  const pa = a.toNonIndexed(), pb = b.toNonIndexed();
  const pos = new Float32Array([...pa.attributes.position.array, ...pb.attributes.position.array]);
  const nor = new Float32Array([...pa.attributes.normal.array, ...pb.attributes.normal.array]);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return g;
}

export class Pickups {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.geos = {};
    this.mats = {};
    for (const k in PICKUP_STYLE) {
      this.geos[k] = PICKUP_STYLE[k].geo();
      const c = new THREE.Color(PICKUP_STYLE[k].color);
      this.mats[k] = new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.9, roughness: 0.4 });
    }
    this.ringGeo = new THREE.RingGeometry(0.45, 0.6, 24); this.ringGeo.rotateX(-Math.PI / 2);
  }

  add(type, x, z, opts = {}) {
    const g = this.game;
    const y = g.world.getGround(x, z);
    const grp = new THREE.Group();
    const m = new THREE.Mesh(this.geos[type], this.mats[type]);
    m.position.y = 0.8;
    grp.add(m);
    const ring = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color: this.mats[type].color.clone().multiplyScalar(2), transparent: true, opacity: 0.6, depthWrite: false }));
    ring.position.y = 0.05; grp.add(ring);
    grp.position.set(x, y, z);
    g.scene.add(grp);
    const p = { type, x, z, y, grp, m, respawn: opts.respawn || 0, hiddenT: 0, amount: opts.amount || 0, weapon: opts.weapon, life: opts.life || 0 };
    this.list.push(p);
    return p;
  }

  spawnCash(x, z, amount) { this.add('cash', x, z, { amount, life: 40 }); }
  spawnWeapon(x, z, weapon) { this.add('weapon', x, z, { weapon, amount: Math.floor((WEAPONS[weapon]?.mag || 12) * 1.5), life: 40 }); }

  placeStatic() {
    const W = this.game.world;
    const pl = W.places;
    const add = (type, x, z, o = {}) => this.add(type, x, z, { respawn: 60, ...o });
    add('health', pl.hospital.x + 3, pl.hospital.z);
    add('armor', pl.police.x + 4, pl.police.z);
    add('health', pl.safehouse.x - 4, pl.safehouse.z);
    add('weapon', W.blocks[1][8].cx, W.blocks[1][8].z0 + 3, { weapon: 'smg', amount: 60 });
    add('weapon', 470 + 220, 20, { weapon: 'shotgun', amount: 12 });
    add('weapon', 470 + 18, 470, { weapon: 'rifle', amount: 60 });
    add('grenade', W.blocks[5][8].cx, W.blocks[5][8].cz, { amount: 4 });
    add('grenade', W.blocks[0][8].cx, W.blocks[0][8].cz, { amount: 4 });
    add('health', W.blocks[1][4].cx, W.blocks[1][4].cz);
    add('health', W.blocks[7][2].cx + 10, W.blocks[7][2].cz);
    add('armor', W.blocks[2][1].cx, W.blocks[2][1].cz);
    add('weapon', W.blocks[4][4].cx + 14, W.blocks[4][4].cz + 14, { weapon: 'pistol', amount: 24 });
  }

  update(dt) {
    const g = this.game, P = g.player;
    const t = g.time;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      if (p.hiddenT > 0) { p.hiddenT -= dt; if (p.hiddenT <= 0) p.grp.visible = true; else continue; }
      p.m.rotation.y = t * 2;
      p.m.position.y = 0.8 + Math.sin(t * 3 + p.x) * 0.1;
      if (p.life) { p.life -= dt; if (p.life <= 0) { g.scene.remove(p.grp); this.list.splice(i, 1); continue; } }
      if (P.dead) continue;
      const pos = P.vehicle ? P.vehicle.pos : P.pos;
      const r = P.vehicle ? 3 : 1.3;
      if ((pos.x - p.x) ** 2 + (pos.z - p.z) ** 2 < r * r && Math.abs(pos.y - p.y) < 2.5) {
        if (P.vehicle && p.type !== 'cash') continue;
        if (!P.collect(p)) continue;
        g.audio && g.audio.pickup();
        if (p.respawn) { p.grp.visible = false; p.hiddenT = p.respawn; }
        else { g.scene.remove(p.grp); this.list.splice(i, 1); }
      }
    }
  }
}
