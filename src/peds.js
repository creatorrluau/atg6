// Pedestrians, cops on foot and hostile gang members.
import * as THREE from 'three';
import { N, ISLAND, WATER_LEVEL, CURB } from './config.js';
import { Humanoid, SKINS } from './humanoid.js';
import { clamp, angleDiff, dampAngle, pick, rand } from './util.js';
import { WEAPONS } from './combat.js';

const tmpV = new THREE.Vector3();

export class Ped {
  constructor(game, x, z, opts = {}) {
    this.game = game;
    this.kind = opts.kind || 'civ';
    let look = {};
    if (this.kind === 'cop') look = { shirt: '#1d2b4a', pants: '#161c2c', hat: 'cap', hatColor: '#141b2e', sleeves: true, shoes: '#111' };
    if (this.kind === 'gang') look = { shirt: pick(['#0f8c8c', '#13a3a3', '#0b6e6e']), pants: '#1a1a1a', hat: Math.random() < 0.5 ? 'cap' : null, hatColor: '#0f8c8c', sleeves: false };
    if (opts.beach) { const skin = pick(SKINS); look = { skin, shirt: Math.random() < 0.4 ? skin : pick(['#ff7eb6', '#5ec8e5', '#ffd24f', '#ffffff']), pants: pick(['#2a9df4', '#ff4f6d', '#18c29c', '#ffd24f']), sleeves: false }; }
    this.h = new Humanoid({ ...look, ...(opts.look || {}) });
    game.scene.add(this.h.root);
    this.pos = new THREE.Vector3(x, game.world.getGround(x, z), z);
    this.heading = opts.heading ?? Math.random() * Math.PI * 2;
    this.health = opts.health || (this.kind === 'cop' ? 120 : this.kind === 'gang' ? 110 : 60);
    this.dead = false;
    this.state = opts.state || 'walk';
    this.speed = 0;
    this.walkSpeed = rand(1.2, 1.6);
    this.weapon = opts.weapon || null;
    if (this.weapon) this.h.setWeapon(this.weapon);
    this.fireT = rand(0.5, 1.5);
    this.vy = 0; this.knock = null;
    this.fleeT = 0; this.idleT = 0;
    this.threat = new THREE.Vector3();
    this.block = opts.block || null;
    this.corner = 0; this.cdir = Math.random() < 0.5 ? 1 : -1;
    this.beach = !!opts.beach;
    this.onRoad = false;
    this.target = null;
    this.deadT = 0;
    this.hostile = !!opts.hostile;
    this.tough = this.kind === 'civ' && Math.random() < 0.12;
    this.punchT = 0; this.punchAnim = 0;
    this.strafe = Math.random() < 0.5 ? 1 : -1; this.strafeT = 0;
    this.mission = opts.mission || null;
    this.blip = opts.blip || null;
    if (this.block) this.corner = Math.floor(Math.random() * 4);
    this.update(0);
  }

  cornerPos(b, k) {
    const B = this.game.world.blocks[b.bi][b.bj];
    const i = 2.4;
    switch (((k % 4) + 4) % 4) {
      case 0: return { x: B.x0 + i, z: B.z0 + i };
      case 1: return { x: B.x1 - i, z: B.z0 + i };
      case 2: return { x: B.x1 - i, z: B.z1 - i };
      default: return { x: B.x0 + i, z: B.z1 - i };
    }
  }

  pickWalkTarget() {
    if (this.beach) {
      this.target = { x: rand(ISLAND - 8, ISLAND + 18), z: clamp(this.pos.z + rand(-60, 60), -ISLAND + 10, ISLAND - 10) };
      this.onRoad = false;
      return;
    }
    if (!this.block) { this.target = { x: this.pos.x + rand(-20, 20), z: this.pos.z + rand(-20, 20) }; return; }
    // maybe cross the street at this corner
    if (this.onRoad) this.onRoad = false;
    else if (this.target && Math.random() < 0.22) {
      const k = this.corner;
      const opts = [];
      const { bi, bj } = this.block;
      // corner k: 0=NW,1=NE,2=SE,3=SW
      const horiz = { 0: [-1, 1], 1: [1, 0], 2: [1, 3], 3: [-1, 2] }[k];
      const vert = { 0: [-1, 3], 1: [-1, 2], 2: [1, 1], 3: [1, 0] }[k];
      if (bi + horiz[0] >= 0 && bi + horiz[0] < N) opts.push({ bi: bi + horiz[0], bj, c: horiz[1] });
      if (bj + vert[0] >= 0 && bj + vert[0] < N) opts.push({ bi, bj: bj + vert[0], c: vert[1] });
      if (opts.length) {
        const o = pick(opts);
        this.block = { bi: o.bi, bj: o.bj }; this.corner = o.c;
        this.target = this.cornerPos(this.block, this.corner);
        this.onRoad = true;
        return;
      }
    }
    this.corner = (this.corner + this.cdir + 4) % 4;
    const c = this.cornerPos(this.block, this.corner);
    this.target = c;
  }

  alert(pos, severity = 1) {
    if (this.dead || this.kind !== 'civ') return;
    if (this.state === 'fight') return;
    this.state = 'flee';
    this.fleeT = 6 + Math.random() * 6 * severity;
    this.threat.copy(pos);
    if (Math.random() < 0.3 && this.game.audio) this.game.audio.scream(this.pos);
  }

  takeDamage(dmg, from, byPlayer, dir) {
    if (this.dead) return;
    this.health -= dmg;
    if (byPlayer) this.lastHitByPlayer = true;
    if (this.health <= 0) { this.die(byPlayer, dir); return; }
    if (this.kind === 'civ') {
      if (this.tough && byPlayer && dmg < 20) { this.state = 'fight'; this.hostile = true; }
      else this.alert(from || this.pos, 2);
    } else if (byPlayer) { this.hostile = true; this.state = 'combat'; }
  }

  die(byPlayer, dir) {
    this.dead = true; this.state = 'dead'; this.onRoad = false;
    this.health = 0;
    const g = this.game;
    if (this.knock == null && dir) this.knock = { vx: dir.x * 2, vz: dir.z * 2 };
    if (byPlayer) g.onPedKilled && g.onPedKilled(this);
    if (this.kind === 'civ' && Math.random() < 0.6) g.pickups.spawnCash(this.pos.x + 0.5, this.pos.z, Math.floor(rand(5, 80)));
    if (this.kind === 'cop' || this.kind === 'gang') g.pickups.spawnWeapon(this.pos.x - 0.5, this.pos.z, this.weapon || 'pistol');
    if (g.audio && Math.random() < 0.7) g.audio.grunt(this.pos);
  }

  hitByVehicle(v, speed) {
    if (this.dead && this.vy !== 0) return;
    const dmg = speed * 7;
    const byP = v.driver === 'player';
    this.knock = { vx: v.vx * 0.8 + rand(-2, 2), vz: v.vz * 0.8 + rand(-2, 2) };
    this.vy = 3 + speed * 0.18;
    this.pos.y += 0.3;
    this.airborne = true;
    if (!this.dead) {
      this.health -= dmg;
      if (this.health <= 0) this.die(byP, null);
      else { this.state = 'down'; this.downT = 2.5; if (byP) this.lastHitByPlayer = true; }
    }
    this.game.effects.impact(this.pos.clone().setY(this.pos.y + 1), new THREE.Vector3(0, 1, 0), 'flesh');
    if (this.game.audio) this.game.audio.thud(this.pos);
  }

  moveToward(tx, tz, speed, dt) {
    const want = Math.atan2(tx - this.pos.x, tz - this.pos.z);
    this.heading = dampAngle(this.heading, want, 10, dt);
    this.speed = speed;
  }

  update(dt) {
    const g = this.game, P = g.player;
    const world = g.world;

    // physics for knocked / airborne
    if (this.airborne) {
      this.vy -= 18 * dt;
      this.pos.x += this.knock.vx * dt; this.pos.z += this.knock.vz * dt; this.pos.y += this.vy * dt;
      this.knock.vx *= Math.exp(-1.2 * dt); this.knock.vz *= Math.exp(-1.2 * dt);
      const gy = world.getGround(this.pos.x, this.pos.z);
      world.grid.resolveCircle(this.pos, 0.35, this.pos.y, 1.7);
      if (this.pos.y <= gy) { this.pos.y = gy; this.airborne = false; this.vy = 0; }
      this.h.root.position.copy(this.pos);
      this.h.root.rotation.y = this.heading;
      this.h.animate(dt, { dead: true });
      return;
    }

    if (this.dead) {
      this.deadT += dt;
      if (this.knock) {
        this.pos.x += this.knock.vx * dt; this.pos.z += this.knock.vz * dt;
        this.knock.vx *= Math.exp(-6 * dt); this.knock.vz *= Math.exp(-6 * dt);
      }
      this.pos.y = Math.max(world.getGround(this.pos.x, this.pos.z), this.pos.y - dt * 2);
      this.h.root.position.copy(this.pos);
      this.h.root.rotation.y = this.heading;
      this.h.animate(dt, { dead: true });
      return;
    }

    let aiming = false, aimPitch = 0, hands = false;
    const pd = Math.hypot(P.pos.x - this.pos.x, P.pos.z - this.pos.z);

    if (this.state === 'down') {
      this.downT -= dt; this.speed = 0;
      this.h.root.position.copy(this.pos); this.h.root.rotation.y = this.heading;
      this.h.animate(dt, { dead: true });
      if (this.downT <= 0) { this.h.deadT = 0; this.state = this.kind === 'civ' ? 'flee' : 'combat'; this.fleeT = 8; this.threat.copy(P.pos); }
      return;
    }

    // react to player aiming a gun at civilians
    if (this.kind === 'civ' && this.state === 'walk' && P.aiming && !P.vehicle && pd < 22 && P.weapon !== 'fist') {
      const dx = this.pos.x - P.pos.x, dz = this.pos.z - P.pos.z;
      const f = g.camDir;
      if ((dx * f.x + dz * f.z) / pd > 0.95) { this.state = 'hands'; this.handsT = 3; }
    }

    switch (this.state) {
      case 'walk': {
        if (this.idleT > 0) { this.idleT -= dt; this.speed = 0; break; }
        if (!this.target) this.pickWalkTarget();
        const dx = this.target.x - this.pos.x, dz = this.target.z - this.pos.z;
        if (dx * dx + dz * dz < 1.2) {
          if (!this.onRoad && Math.random() < 0.15) this.idleT = rand(1, 5);
          this.pickWalkTarget();
        }
        this.moveToward(this.target.x, this.target.z, this.walkSpeed, dt);
        break;
      }
      case 'hands': {
        hands = true; this.speed = 0;
        this.heading = dampAngle(this.heading, Math.atan2(P.pos.x - this.pos.x, P.pos.z - this.pos.z), 6, dt);
        this.handsT -= dt;
        if (this.handsT <= 0 || !P.aiming) { this.alert(P.pos, 1); }
        break;
      }
      case 'flee': {
        this.fleeT -= dt;
        let ax = this.pos.x - this.threat.x, az = this.pos.z - this.threat.z;
        const l = Math.hypot(ax, az) || 1; ax /= l; az /= l;
        // don't run into the sea
        if (world.getGround(this.pos.x + ax * 4, this.pos.z + az * 4) < WATER_LEVEL) { ax = -ax; az = -az; }
        this.moveToward(this.pos.x + ax * 10, this.pos.z + az * 10, 5.8, dt);
        this.onRoad = false;
        if (this.fleeT <= 0) {
          this.state = 'walk'; this.target = null;
          if (this.block) { const b = world.blockIndexAt(this.pos.x, this.pos.z); if (b && !b.road) this.block = { bi: b.bi, bj: b.bj }; }
        }
        break;
      }
      case 'fight': {
        // tough civilian brawls with fists
        if (P.dead || pd > 30) { this.state = 'walk'; break; }
        if (pd > 1.3) this.moveToward(P.pos.x, P.pos.z, 5, dt);
        else {
          this.speed = 0;
          this.heading = dampAngle(this.heading, Math.atan2(P.pos.x - this.pos.x, P.pos.z - this.pos.z), 10, dt);
          this.punchT -= dt;
          if (this.punchT <= 0) { this.punchT = 0.9; this.punchAnim = 1; if (!P.vehicle) { P.damage(7, this.pos); g.audio && g.audio.punch(this.pos); } }
        }
        break;
      }
      case 'combat': {
        this.combat(dt, pd);
        aiming = this.aimingNow; aimPitch = this.aimPitch || 0;
        break;
      }
      case 'guard': {
        // stand around until provoked or player gets close
        this.speed = 0;
        if (this.hostile && pd < 45) this.state = 'combat';
        break;
      }
      case 'idle': default:
        this.speed = 0;
    }

    // move + collide
    if (this.speed > 0) {
      this.pos.x += Math.sin(this.heading) * this.speed * dt;
      this.pos.z += Math.cos(this.heading) * this.speed * dt;
      const hit = world.grid.resolveCircle(this.pos, 0.35, this.pos.y, 1.7);
      if (hit && this.state === 'walk' && !this.onRoad) { this.target = null; }
      if (hit && this.state === 'flee') { const s = Math.random() < 0.5 ? 1 : -1; this.threat.set(this.pos.x - hit.nz * 10 * s + hit.nx * 5, 0, this.pos.z + hit.nx * 10 * s + hit.nz * 5); }
    }
    const gy = world.getGround(this.pos.x, this.pos.z);
    this.pos.y += (gy - this.pos.y) * Math.min(1, dt * 15);
    // push away from player
    if (!P.vehicle && !P.dead) {
      const dx = this.pos.x - P.pos.x, dz = this.pos.z - P.pos.z, d2 = dx * dx + dz * dz;
      if (d2 < 0.49 && d2 > 1e-6) { const d = Math.sqrt(d2), k = (0.7 - d) / d; this.pos.x += dx * k * 0.5; this.pos.z += dz * k * 0.5; }
    }
    this.punchAnim = Math.max(0, this.punchAnim - dt * 4);
    const swim = gy < WATER_LEVEL - 1.2;
    if (swim) this.pos.y = WATER_LEVEL - 1.25;
    this.h.root.position.copy(this.pos);
    this.h.root.rotation.y = this.heading;
    this.h.animate(dt, { speed: this.speed, aiming, aimPitch, hands, punch: this.punchAnim, swim, twoHanded: this.weapon === 'smg' || this.weapon === 'shotgun' || this.weapon === 'rifle' });
  }

  combat(dt, pd) {
    const g = this.game, P = g.player, world = g.world;
    this.aimingNow = false;
    if (P.dead) { this.state = this.kind === 'cop' ? 'idle' : 'guard'; this.speed = 0; return; }
    const tgt = P.vehicle ? P.vehicle.pos : P.pos;
    const eye = this.pos.y + 1.5;
    const los = pd < 80 && !world.grid.segmentBlocked(this.pos.x, eye, this.pos.z, tgt.x, tgt.y + 1.2, tgt.z);
    const lethal = this.kind !== 'cop' || g.police.lethal();
    if (this.kind === 'cop' && los) g.police.seen();
    if (this.kind === 'cop' && !g.police.stars) { this.state = 'idle'; this.speed = 0; return; }

    if (!lethal) {
      // try to arrest: run up to the player
      if (pd > 1.6) this.moveToward(tgt.x, tgt.z, 5.6, dt); else { this.speed = 0; g.police.arrestContact(dt); }
      return;
    }
    const pref = this.weapon === 'shotgun' ? 8 : this.kind === 'cop' ? 16 : 13;
    if (!los || pd > pref + 8) {
      this.moveToward(tgt.x, tgt.z, 5.4, dt);
      return;
    }
    // in range: strafe a little and shoot
    const want = Math.atan2(tgt.x - this.pos.x, tgt.z - this.pos.z);
    this.strafeT -= dt;
    if (this.strafeT <= 0) { this.strafeT = rand(1, 3); this.strafe = Math.random() < 0.4 ? 0 : (Math.random() < 0.5 ? 1 : -1); }
    if (this.strafe && pd > 5) {
      this.heading = want;
      const sx = Math.cos(want) * this.strafe, sz = -Math.sin(want) * this.strafe;
      this.pos.x += sx * 1.6 * dt; this.pos.z += sz * 1.6 * dt;
      world.grid.resolveCircle(this.pos, 0.35, this.pos.y, 1.7);
      this.speed = 0.01;
    } else { this.speed = 0; this.heading = dampAngle(this.heading, want, 12, dt); }
    this.aimingNow = true;
    this.aimPitch = -Math.atan2(tgt.y + 1 - eye, pd) * 0.8;
    this.fireT -= dt;
    if (this.fireT <= 0 && Math.abs(angleDiff(this.heading, want)) < 0.3) {
      const W = WEAPONS[this.weapon || 'pistol'];
      this.fireT = W.npcRate * rand(0.8, 1.6);
      g.combat.npcShoot(this, tgt, pd);
    }
  }

  dispose() {
    this.game.scene.remove(this.h.root);
  }
}

// ---------------------------------------------------------------------------------------
export class PedManager {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.target = game.quality.peds;
    this.timer = 0;
  }

  spawn(x, z, opts) {
    const p = new Ped(this.game, x, z, opts);
    this.list.push(p);
    return p;
  }

  remove(p) {
    const i = this.list.indexOf(p);
    if (i >= 0) this.list.splice(i, 1);
    p.dispose();
  }

  alertAll(pos, radius, severity = 1) {
    for (const p of this.list) {
      if ((p.pos.x - pos.x) ** 2 + (p.pos.z - pos.z) ** 2 < radius * radius) p.alert(pos, severity);
    }
    for (const v of this.game.vehicles) {
      if (v.ai && v.ai.mode === 'traffic' && (v.pos.x - pos.x) ** 2 + (v.pos.z - pos.z) ** 2 < radius * radius) v.ai.panicT = 10;
    }
  }

  trySpawnCiv() {
    const g = this.game, P = g.player.pos, world = g.world;
    const a = Math.random() * Math.PI * 2, r = rand(45, 120);
    const x = P.x + Math.cos(a) * r, z = P.z + Math.sin(a) * r;
    // beach walkers
    if (x > ISLAND - 14 && x < ISLAND + 24 && Math.abs(z) < ISLAND - 10) {
      if (world.getGround(x, z) < WATER_LEVEL + 0.2) return;
      this.spawn(x, z, { beach: true });
      return;
    }
    const b = world.blockIndexAt(x, z);
    if (!b || b.road) return;
    const ped = new Ped(g, 0, 0, { block: { bi: b.bi, bj: b.bj } });
    const c = ped.cornerPos(ped.block, ped.corner), c2 = ped.cornerPos(ped.block, ped.corner + ped.cdir);
    const t = Math.random();
    ped.pos.set(c.x + (c2.x - c.x) * t, CURB, c.z + (c2.z - c.z) * t);
    ped.corner = (ped.corner + ped.cdir + 4) % 4;
    ped.target = c2;
    this.list.push(ped);
  }

  update(dt) {
    const g = this.game, P = g.player.pos;
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = 0.3;
      for (let k = this.list.length - 1; k >= 0; k--) {
        const p = this.list[k];
        if (p.mission) continue;
        const d = Math.hypot(p.pos.x - P.x, p.pos.z - P.z);
        if (d > 160 || (p.dead && p.deadT > 40) || (p.kind === 'cop' && !g.police.stars && d > 70)) this.remove(p);
      }
      const civs = this.list.filter((p) => p.kind === 'civ' && !p.dead).length;
      if (civs < this.target) this.trySpawnCiv();
    }
    // vehicles hitting peds
    for (const v of g.vehicles) {
      const sp = v.speed;
      if (sp < 2.5) continue;
      const sinH = Math.sin(v.heading), cosH = Math.cos(v.heading);
      for (const p of this.list) {
        if (p.airborne) continue;
        const dx = p.pos.x - v.pos.x, dz = p.pos.z - v.pos.z;
        if (dx * dx + dz * dz > 16) continue;
        const f = dx * sinH + dz * cosH, s = dx * cosH - dz * sinH;
        if (Math.abs(f) < v.def.L / 2 + 0.3 && Math.abs(s) < v.def.W / 2 + 0.3 && Math.abs(p.pos.y - v.pos.y) < 1.5) {
          p.hitByVehicle(v, sp);
          v.vx *= 0.92; v.vz *= 0.92;
          if (v.driver === 'player' && g.onPedHitByPlayerCar) g.onPedHitByPlayerCar(p);
        }
      }
    }
    for (const p of this.list) {
      const d2 = (p.pos.x - P.x) ** 2 + (p.pos.z - P.z) ** 2;
      p.h.root.visible = d2 < 150 * 150;
      p.update(dt);
    }
  }
}
