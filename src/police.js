// Wanted level, police dispatch, pursuit, arrests and the police helicopter.
import * as THREE from 'three';
import { clamp, rand } from './util.js';
import { DriverAI } from './traffic.js';

const HEAT_FOR_STAR = [0, 1, 10, 24, 44, 72];
const CRIME_HEAT = { shots: 3, assault: 1, kill: 7, assaultCop: 8, killCop: 14, carjack: 2, steal: 1, stealCop: 6, explosion: 6, shootCop: 6, runover: 4, robbery: 30 };
const WITNESS_NEEDED = { assault: true, carjack: true, steal: true, runover: false };

class Heli {
  constructor(game, pos) {
    this.game = game;
    this.pos = pos.clone();
    this.vel = new THREE.Vector3();
    this.health = 650;
    this.dead = false;
    this.leaving = false;
    this.fireT = 3;
    this.t = Math.random() * 10;
    const g = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: '#1b2233', metalness: 0.4, roughness: 0.4 });
    const white = new THREE.MeshStandardMaterial({ color: '#e8ecf2', metalness: 0.3, roughness: 0.4 });
    const glass = new THREE.MeshPhysicalMaterial({ color: '#0d151c', metalness: 0.3, roughness: 0.05 });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(1.1, 2.4, 6, 12), white); body.rotation.x = Math.PI / 2; g.add(body);
    const belly = new THREE.Mesh(new THREE.CapsuleGeometry(1.05, 2.2, 6, 12), dark); belly.rotation.x = Math.PI / 2; belly.position.y = -0.25; belly.scale.set(1, 1, 0.9); g.add(belly);
    const cockpit = new THREE.Mesh(new THREE.SphereGeometry(1.0, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), glass); cockpit.rotation.x = Math.PI / 2; cockpit.position.set(0, 0.15, 1.6); g.add(cockpit);
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.35, 5, 8), white); tail.rotation.x = Math.PI / 2; tail.position.set(0, 0.3, -3.8); g.add(tail);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.3, 0.8), dark); fin.position.set(0, 0.8, -6.1); g.add(fin);
    for (const sx of [-1, 1]) { const skid = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 3.4), dark); skid.position.set(sx * 0.9, -1.4, 0.2); g.add(skid); }
    this.rotor = new THREE.Group();
    const bladeG = new THREE.BoxGeometry(11, 0.05, 0.3);
    for (let k = 0; k < 2; k++) { const b = new THREE.Mesh(bladeG, dark); b.rotation.y = (k * Math.PI) / 2; this.rotor.add(b); }
    this.rotor.position.y = 1.3; g.add(this.rotor);
    this.tailRotor = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.6, 0.15), dark); this.tailRotor.position.set(0.25, 0.8, -6.1); g.add(this.tailRotor);
    this.beacon = new THREE.Mesh(new THREE.SphereGeometry(0.12, 6, 4), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.2, 0.2) })); this.beacon.position.set(0, -0.6, -1); g.add(this.beacon);
    g.traverse((c) => { if (c.isMesh) c.castShadow = true; });
    this.mesh = g;
    game.scene.add(g);
  }

  damage(d, byPlayer) {
    if (this.dead) return;
    this.health -= d;
    if (this.health <= 0) {
      this.dead = true;
      this.spin = 3;
      if (byPlayer) this.game.police.crime('killCop', this.pos);
    }
  }

  update(dt) {
    const g = this.game, P = g.player;
    this.t += dt;
    const tgt = P.vehicle ? P.vehicle.pos : P.pos;
    if (this.dead) {
      this.vel.y -= 12 * dt;
      this.pos.addScaledVector(this.vel, dt);
      this.mesh.rotation.y += this.spin * dt;
      if (Math.random() < dt * 30) g.effects.smoke(this.pos, 0.1, 1.5);
      if (Math.random() < dt * 20) g.effects.fire(this.pos, 1.5);
      const gy = g.world.getGround(this.pos.x, this.pos.z);
      if (this.pos.y < gy + 1 || g.world.grid.pointInside(this.pos.x, this.pos.y, this.pos.z)) {
        g.combat.explosion(this.pos.clone(), 12, null);
        this.remove();
      }
      this.mesh.position.copy(this.pos);
      return;
    }
    let goal;
    if (this.leaving) goal = new THREE.Vector3(this.pos.x + 200, 160, this.pos.z + 200);
    else {
      const a = this.t * 0.25;
      goal = new THREE.Vector3(tgt.x + Math.cos(a) * 30, Math.max(45, tgt.y + 40), tgt.z + Math.sin(a) * 30);
      // stay above buildings
      let top = 0;
      g.world.grid.query(goal.x - 15, goal.z - 15, goal.x + 15, goal.z + 15, (b) => { top = Math.max(top, b.maxY); });
      goal.y = Math.max(goal.y, top + 18);
    }
    const acc = goal.sub(this.pos).multiplyScalar(0.6);
    acc.clampLength(0, 14);
    this.vel.addScaledVector(acc, dt);
    this.vel.multiplyScalar(Math.exp(-0.9 * dt));
    this.pos.addScaledVector(this.vel, dt);
    this.mesh.position.copy(this.pos);
    const face = Math.atan2(tgt.x - this.pos.x, tgt.z - this.pos.z);
    this.mesh.rotation.set(clamp(this.vel.z * 0.02, -0.25, 0.25), face, clamp(-this.vel.x * 0.02, -0.25, 0.25), 'YXZ');
    this.rotor.rotation.y += dt * 40;
    this.tailRotor.rotation.x += dt * 50;
    this.beacon.visible = Math.floor(this.t * 2) % 2 === 0;

    if (this.leaving) return;
    const dist = this.pos.distanceTo(tgt);
    if (dist < 160) g.police.seen();
    // sniper
    this.fireT -= dt;
    if (this.fireT <= 0 && dist < 110 && !P.dead && g.police.lethal()) {
      this.fireT = rand(1.6, 2.6);
      const muzzle = this.pos.clone().add(new THREE.Vector3(0, -1, 0));
      let acc2 = clamp(0.4 - dist / 400, 0.1, 0.35) * (P.vehicle ? 0.6 : 1);
      const aim = new THREE.Vector3(tgt.x, tgt.y + 1, tgt.z);
      if (Math.random() > acc2) { aim.x += rand(-2, 2); aim.z += rand(-2, 2); }
      const d = aim.clone().sub(muzzle).normalize();
      const hit = g.combat.raycast(muzzle, d, 200, { player: true });
      g.effects.tracer(muzzle, hit.point);
      g.audio && g.audio.gunshot('rifle', muzzle, false);
      if (hit.kind === 'player') P.damage(12, muzzle);
      else if (hit.kind === 'vehicle' && hit.vehicle === P.vehicle) hit.vehicle.damage(30);
      else g.combat.applyHit(hit, 10, false, d);
    }
  }

  remove() { this.game.scene.remove(this.mesh); this.removed = true; }
}

export class Police {
  constructor(game) {
    this.game = game;
    this.heat = 0;
    this.stars = 0;
    this.unseenT = 0;
    this.seenFlag = false;
    this.lastSeen = new THREE.Vector3();
    this.cars = [];
    this.heli = null;
    this.spawnT = 0;
    this.arrestT = 0;
    this.arrestContactThisFrame = false;
    this.accuracyMul = 1;
    this.shootT = 0;
    // fixed spotlight for the helicopter (always in scene: avoids shader recompiles)
    this.spot = new THREE.SpotLight(0xe8f2ff, 0, 140, 0.22, 0.5, 1.2);
    this.spot.position.set(0, -200, 0);
    game.scene.add(this.spot, this.spot.target);
  }

  lethal() {
    return this.stars >= 2 || this.game.time - this.game.player.lastShotT < 8;
  }

  seen() { this.seenFlag = true; }

  copsNear(pos, r) {
    for (const p of this.game.peds.list) if (p.kind === 'cop' && !p.dead && p.pos.distanceTo(pos) < r) return true;
    for (const v of this.game.vehicles) if (v.isPolice && v.driver && v.pos.distanceTo(pos) < r) return true;
    return false;
  }

  crime(type, pos) {
    const g = this.game;
    if (g.state !== 'play') return;
    if (WITNESS_NEEDED[type] && !this.copsNear(pos, 45) && Math.random() > (type === 'steal' ? 0.12 : 0.3)) return;
    this.heat += CRIME_HEAT[type] || 1;
    if (type === 'robbery') this.heat = Math.max(this.heat, HEAT_FOR_STAR[3]);
    let s = 0;
    for (let k = 1; k <= 5; k++) if (this.heat >= HEAT_FOR_STAR[k]) s = k;
    if (s > this.stars) {
      this.stars = s;
      this.lastSeen.copy(g.player.pos);
      this.unseenT = 0;
      g.hud && g.hud.starsChanged(true);
      // patrol cars nearby join the chase
      for (const v of g.vehicles) if (v.patrol && v.ai && v.pos.distanceTo(pos) < 160) this.recruit(v);
    }
  }

  setWanted(stars) {
    this.stars = stars; this.heat = HEAT_FOR_STAR[stars]; this.unseenT = 0;
    this.lastSeen.copy(this.game.player.pos);
    this.game.hud && this.game.hud.starsChanged(true);
  }

  recruit(v) {
    const g = this.game;
    v.patrol = false; v.police = true; v.sirenOn = true;
    if (!v.ai) { v.ai = new DriverAI(v, g, 'pursuit'); v.driver = 'ai'; }
    v.ai.mode = 'pursuit';
    v.ai.target = () => this.targetInfo();
    if (!this.cars.includes(v)) this.cars.push(v);
  }

  targetInfo() {
    const P = this.game.player;
    if (P.vehicle) return { x: P.vehicle.pos.x, z: P.vehicle.pos.z, vx: P.vehicle.vx, vz: P.vehicle.vz, onFoot: false };
    return { x: P.pos.x, z: P.pos.z, vx: 0, vz: 0, onFoot: true };
  }

  onCarRemoved(v) { const i = this.cars.indexOf(v); if (i >= 0) this.cars.splice(i, 1); }

  clear() {
    const g = this.game;
    this.stars = 0; this.heat = 0; this.unseenT = 0; this.arrestT = 0;
    for (const v of this.cars) {
      v.sirenOn = false; v.police = false;
      if (v.ai) { v.ai.mode = 'traffic'; v.ai.wps = []; const n = g.world.nearestNode(v.pos.x, v.pos.z); v.ai.to = n; const h = v.heading; v.ai.dir = Math.abs(Math.sin(h)) > Math.abs(Math.cos(h)) ? [Math.sign(Math.sin(h)), 0] : [0, Math.sign(Math.cos(h))]; }
    }
    this.cars = [];
    for (const p of g.peds.list) if (p.kind === 'cop' && !p.dead) { p.state = 'idle'; p.hostile = false; }
    if (this.heli && !this.heli.dead) this.heli.leaving = true;
    g.hud && g.hud.starsChanged(false);
  }

  arrestContact(dt) { this.arrestContactThisFrame = true; }

  spawnCar() {
    const g = this.game;
    const v = g.traffic.spawnTraffic('police', 110, 210, 'pursuit');
    if (!v) return;
    this.recruit(v);
    v.cops = 2;
  }

  update(dt) {
    const g = this.game, P = g.player;
    this.accuracyMul = 0.8 + this.stars * 0.08;
    // arrest progress
    if (this.arrestContactThisFrame && !P.vehicle && !P.dead && this.stars > 0) {
      this.arrestT += dt;
      g.hud && g.hud.help('Cops are arresting you! Move or fight back!');
      if (this.arrestT > 1.6) { this.arrestT = 0; g.onArrested(); }
    } else this.arrestT = Math.max(0, this.arrestT - dt);
    this.arrestContactThisFrame = false;

    if (this.stars === 0) {
      this.updateHeli(dt);
      return;
    }
    const tgt = P.vehicle ? P.vehicle.pos : P.pos;
    // cars that see the player
    for (const v of this.cars) {
      if (v.destroyed || !v.driver) continue;
      const d = v.pos.distanceTo(tgt);
      if (d < 70 && !g.world.grid.segmentBlocked(v.pos.x, 1.4, v.pos.z, tgt.x, tgt.y + 1.2, tgt.z)) this.seen();
    }
    if (this.seenFlag) { this.lastSeen.copy(tgt); this.unseenT = 0; }
    else {
      const far = tgt.distanceTo(this.lastSeen) > 120 + this.stars * 25;
      this.unseenT += dt * (far ? 2 : 1);
      if (this.unseenT > 9 + this.stars * 4) { this.clear(); g.hud.notify('You lost the cops', '#7dd3ff'); return; }
    }
    this.seenFlag = false;

    // dispatch
    this.spawnT -= dt;
    const want = [0, 1, 2, 3, 4, 6][this.stars];
    this.cars = this.cars.filter((v) => g.vehicles.includes(v) && !v.destroyed);
    const active = this.cars.filter((v) => v.driver).length;
    if (this.spawnT <= 0 && active < want) { this.spawnT = 3; this.spawnCar(); }

    // cops bail out of cars when close to an on-foot player, otherwise ram / shoot
    this.shootT -= dt;
    for (const v of this.cars) {
      if (!v.driver || v.destroyed) continue;
      const d = v.pos.distanceTo(tgt);
      if (!P.vehicle && d < 16 && v.speed < 7) {
        v.driver = null; v.ai = null; v.setDriverVisible(false); v.input.throttle = 0; v.input.handbrake = true;
        const n = v.cops || 2;
        for (let k = 0; k < n; k++) {
          const side = k === 0 ? 1 : -1;
          const c = Math.cos(v.heading), s = Math.sin(v.heading);
          const weapon = this.stars >= 4 ? (Math.random() < 0.5 ? 'smg' : 'shotgun') : 'pistol';
          const ped = g.peds.spawn(v.pos.x + c * side * 1.7, v.pos.z - s * side * 1.7, { kind: 'cop', weapon, state: 'combat' });
          ped.hostile = true;
        }
      } else if (P.vehicle && this.stars >= 3 && d < 40 && this.shootT <= 0) {
        this.shootT = rand(0.8, 1.6);
        const muzzle = v.pos.clone().setY(v.pos.y + 1.3);
        const aim = tgt.clone().setY(tgt.y + 1);
        if (Math.random() > 0.3) { aim.x += rand(-2, 2); aim.z += rand(-2, 2); }
        const dir = aim.sub(muzzle).normalize();
        const hit = g.combat.raycast(muzzle, dir, 60, { ignoreVehicle: v });
        g.effects.tracer(muzzle, hit.point); g.effects.muzzle(muzzle, dir);
        g.audio && g.audio.gunshot('pistol', muzzle, false);
        if (hit.kind === 'vehicle' && hit.vehicle === P.vehicle) { P.vehicle.damage(25); if (Math.random() < 0.2) P.damage(5, muzzle); }
      }
    }
    // keep a few cops on foot chasing at high wanted levels
    this.updateHeli(dt);
  }

  updateHeli(dt) {
    const g = this.game, P = g.player;
    if (this.stars >= 3 && (!this.heli || this.heli.removed)) {
      const tgt = P.pos;
      this.heli = new Heli(g, new THREE.Vector3(tgt.x + 200, 120, tgt.z - 200));
    }
    if (this.heli) {
      if (this.heli.removed) { this.heli = null; this.spot.intensity = 0; return; }
      this.heli.update(dt);
      if (this.heli.removed) { this.heli = null; this.spot.intensity = 0; return; }
      if (this.heli.leaving && this.heli.pos.distanceTo(P.pos) > 400) { this.heli.remove(); this.heli = null; this.spot.intensity = 0; return; }
      const tgt = P.vehicle ? P.vehicle.pos : P.pos;
      this.spot.position.copy(this.heli.pos).y -= 1.5;
      this.spot.target.position.copy(tgt);
      this.spot.intensity = this.heli.dead || this.heli.leaving ? 0 : 900 * g.env.night;
    }
  }
}
