// The player character: on-foot movement, weapons, entering/exiting vehicles, health.
import * as THREE from 'three';
import { Humanoid } from './humanoid.js';
import { WEAPONS, WEAPON_ORDER } from './combat.js';
import { WATER_LEVEL } from './config.js';
import { clamp, dampAngle } from './util.js';

export class Player {
  constructor(game) {
    this.game = game;
    this.h = new Humanoid({ skin: '#c68a5c', hair: '#1b1210', shirt: '#f4f1ea', pants: '#2b3a55', shoes: '#f5f5f5', hairStyle: 'short', scale: 1, sleeves: true, female: false });
    game.scene.add(this.h.root);
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.heading = 0;
    this.speed = 0;
    this.health = 100; this.maxHealth = 100;
    this.armor = 0;
    this.money = 500;
    this.weapons = { fist: { owned: true } };
    this.weapon = 'fist';
    this.grenades = 2;
    this.vehicle = null; this.lastVehicle = null;
    this.dead = false;
    this.aiming = false;
    this.fireCD = 0; this.reloadT = 0;
    this.lastShotT = -100;
    this.grounded = true;
    this.knock = null;
    this.punchAnim = 0;
    this.stamina = 1;
    this.regenT = 0;
    this.swimming = false;
  }

  give(weapon, ammo) {
    const w = this.weapons[weapon] || (this.weapons[weapon] = { owned: true, ammo: 0, clip: 0 });
    w.owned = true;
    w.ammo += ammo;
    if (!w.clip) { const take = Math.min(WEAPONS[weapon].mag, w.ammo); w.clip = take; w.ammo -= take; }
  }

  setWeapon(k) {
    if (!this.weapons[k] || !this.weapons[k].owned) return;
    this.weapon = k;
    this.h.setWeapon(k);
    this.reloadT = 0;
    this.game.hud && this.game.hud.weaponChanged();
  }

  cycleWeapon(dir) {
    const owned = WEAPON_ORDER.filter((k) => this.weapons[k] && this.weapons[k].owned);
    let i = owned.indexOf(this.weapon);
    i = (i + dir + owned.length) % owned.length;
    this.setWeapon(owned[i]);
  }

  damage(amount, from) {
    if (this.dead || this.game.godMode) return;
    if (this.armor > 0) {
      const a = Math.min(this.armor, amount * 0.7);
      this.armor -= a; amount -= a;
    }
    this.health -= amount;
    this.regenT = 6;
    this.game.hud && this.game.hud.hurt(from);
    if (this.health <= 0) { this.health = 0; this.game.onPlayerDeath(); }
  }

  knockback(from, force) {
    const dx = this.pos.x - from.x, dz = this.pos.z - from.z, l = Math.hypot(dx, dz) || 1;
    this.knock = { vx: (dx / l) * force, vz: (dz / l) * force, t: 0.8 };
    this.vel.y = force * 0.5; this.grounded = false;
  }

  collect(p) {
    const g = this.game;
    switch (p.type) {
      case 'cash': this.money += p.amount; g.hud.notify('+$' + p.amount, '#36d26b'); return true;
      case 'health': if (this.health >= this.maxHealth) return false; this.health = this.maxHealth; g.hud.notify('Health restored', '#ff6b6b'); return true;
      case 'armor': if (this.armor >= 100) return false; this.armor = 100; g.hud.notify('Body armor', '#3b8bff'); return true;
      case 'grenade': this.grenades += p.amount || 3; g.hud.notify('+' + (p.amount || 3) + ' grenades', '#b7d36b'); return true;
      case 'weapon': {
        const had = this.weapons[p.weapon] && this.weapons[p.weapon].owned;
        this.give(p.weapon, p.amount || 24);
        g.hud.notify((had ? 'Ammo: ' : 'Picked up ') + WEAPONS[p.weapon].name, '#ffb347');
        if (!had) this.setWeapon(p.weapon);
        return true;
      }
    }
    return false;
  }

  nearestEnterable() {
    let best = null, bd = 3.2;
    for (const v of this.game.vehicles) {
      if (v.destroyed || v.sinking > 0.5) continue;
      const dx = this.pos.x - v.pos.x, dz = this.pos.z - v.pos.z;
      const s = Math.sin(v.heading), c = Math.cos(v.heading);
      const lf = Math.abs(dx * s + dz * c) - v.def.L / 2, ls = Math.abs(dx * c - dz * s) - v.def.W / 2;
      const d = Math.hypot(Math.max(0, lf), Math.max(0, ls));
      if (d < bd && Math.abs(this.pos.y - v.pos.y) < 2) { bd = d; best = v; }
    }
    return best;
  }

  enterVehicle(v) {
    const g = this.game;
    if (v.driver === 'ai') {
      // carjack: the driver gets thrown out
      const side = { x: Math.cos(v.heading), z: -Math.sin(v.heading) };
      const ped = g.peds.spawn(v.pos.x + side.x * 1.6, v.pos.z + side.z * 1.6, { kind: v.isPolice ? 'cop' : 'civ', weapon: v.isPolice ? 'pistol' : null });
      if (v.isPolice) { ped.state = 'combat'; ped.hostile = true; g.police.crime('stealCop', v.pos); }
      else { ped.alert(this.pos, 2); g.police.crime('carjack', v.pos); }
      v.ai = null;
      if (v.police) g.police.onCarRemoved(v);
      v.police = false;
    } else if (v.isPolice) g.police.crime('stealCop', v.pos);
    else if (v.parked && !v.owned) g.police.crime('steal', v.pos);
    v.parked = false;
    v.driver = 'player';
    v.setDriverVisible(true);
    v.input.throttle = 0; v.input.steer = 0; v.input.handbrake = false;
    this.vehicle = v; this.lastVehicle = v;
    this.h.root.visible = false;
    this.aiming = false;
    g.audio && g.audio.door();
    g.hud.carName(v.def.name);
    g.audio && g.audio.radioOn(true);
  }

  exitVehicle() {
    const g = this.game, v = this.vehicle;
    const sp = v.speed;
    const c = Math.cos(v.heading), s = Math.sin(v.heading);
    let px = v.pos.x + c * (v.def.W / 2 + 0.7), pz = v.pos.z - s * (v.def.W / 2 + 0.7);
    if (g.world.grid.pointInside(px, v.pos.y + 1, pz, 0.3)) { px = v.pos.x - c * (v.def.W / 2 + 0.7); pz = v.pos.z + s * (v.def.W / 2 + 0.7); }
    this.pos.set(px, v.pos.y, pz);
    this.heading = v.heading;
    v.driver = null; v.setDriverVisible(false);
    v.input.throttle = 0; v.input.steer = 0; v.input.handbrake = sp < 8;
    this.vehicle = null;
    this.h.root.visible = true;
    if (sp > 9) {
      this.knock = { vx: v.vx * 0.6, vz: v.vz * 0.6, t: 1.0 };
      this.vel.y = 2; this.grounded = false;
      this.damage(Math.min(40, sp * 1.2));
    }
    g.audio && g.audio.door();
    g.audio && g.audio.radioOn(false);
  }

  update(dt) {
    const g = this.game, inp = g.input;
    if (this.dead) {
      this.h.animate(dt, { dead: true });
      this.h.root.position.copy(this.pos);
      return;
    }
    this.fireCD -= dt;
    if (this.regenT > 0) this.regenT -= dt; else if (this.health < 50) this.health = Math.min(50, this.health + dt * 2);

    // weapon switching (works in cars too for drive-bys)
    if (inp.mouse.wheel) this.cycleWeapon(inp.mouse.wheel > 0 ? 1 : -1);
    for (let k = 0; k < WEAPON_ORDER.length; k++) if (inp.hit('Digit' + (k + 1))) this.setWeapon(WEAPON_ORDER[k]);

    if (this.vehicle) { this.updateDriving(dt); return; }

    // ---------------- on foot ----------------
    const yaw = g.cam.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = -Math.cos(yaw), rz = Math.sin(yaw);
    let mx = 0, mz = 0;
    if (inp.down('KeyW') || inp.down('ArrowUp')) { mx += fx; mz += fz; }
    if (inp.down('KeyS') || inp.down('ArrowDown')) { mx -= fx; mz -= fz; }
    if (inp.down('KeyD') || inp.down('ArrowRight')) { mx += rx; mz += rz; }
    if (inp.down('KeyA') || inp.down('ArrowLeft')) { mx -= rx; mz -= rz; }
    const ml = Math.hypot(mx, mz);
    if (ml > 0) { mx /= ml; mz /= ml; }
    this.aiming = inp.mouse.right && !this.swimming;
    const sprint = (inp.down('ShiftLeft') || inp.down('ShiftRight')) && !this.aiming && this.stamina > 0.05;
    let target = ml > 0 ? (this.aiming ? 2.6 : sprint ? 7.6 : 4.4) : 0;
    if (this.swimming) target = ml > 0 ? (sprint ? 3 : 1.9) : 0;
    if (sprint && ml > 0) this.stamina = Math.max(0, this.stamina - dt * 0.12); else this.stamina = Math.min(1, this.stamina + dt * 0.25);
    this.speed += (target - this.speed) * Math.min(1, dt * 10);

    const shooting = inp.mouse.left && !this.swimming;
    if (this.aiming || (shooting && this.weapon !== 'fist')) this.heading = dampAngle(this.heading, yaw, 25, dt);
    else if (ml > 0) this.heading = dampAngle(this.heading, Math.atan2(mx, mz), 12, dt);

    let vx = mx * this.speed, vz = mz * this.speed;
    if (this.knock) {
      vx = this.knock.vx; vz = this.knock.vz;
      this.knock.vx *= Math.exp(-2 * dt); this.knock.vz *= Math.exp(-2 * dt);
      this.knock.t -= dt; if (this.knock.t <= 0 && this.grounded) this.knock = null;
    }
    this.pos.x += vx * dt; this.pos.z += vz * dt;

    // collide with world & vehicles
    g.world.grid.resolveCircle(this.pos, 0.36, this.pos.y, 1.7);
    for (const v of g.vehicles) {
      const dx = this.pos.x - v.pos.x, dz = this.pos.z - v.pos.z;
      if (dx * dx + dz * dz > 16) continue;
      const s = Math.sin(v.heading), c = Math.cos(v.heading);
      const lf = dx * s + dz * c, ls = dx * c - dz * s;
      const hl = v.def.L / 2 + 0.35, hw = v.def.W / 2 + 0.35;
      if (Math.abs(lf) < hl && Math.abs(ls) < hw && this.pos.y < v.pos.y + v.def.roof) {
        const pf = hl - Math.abs(lf), ps = hw - Math.abs(ls);
        if (pf < ps) { const k = Math.sign(lf) * pf; this.pos.x += s * k; this.pos.z += c * k; }
        else { const k = Math.sign(ls) * ps; this.pos.x += c * k; this.pos.z -= s * k; }
      }
    }

    // vertical
    const gy = g.world.getGround(this.pos.x, this.pos.z);
    this.swimming = gy < WATER_LEVEL - 1.3 && this.pos.y <= WATER_LEVEL - 1.0;
    if (this.swimming) {
      this.pos.y += (WATER_LEVEL - 1.25 - this.pos.y) * Math.min(1, dt * 6);
      this.vel.y = 0; this.grounded = true;
    } else {
      if (this.grounded && inp.hit('Space') && !this.aiming) { this.vel.y = 5.4; this.grounded = false; }
      if (this.grounded) {
        if (gy < this.pos.y - 0.45) this.grounded = false;
        else this.pos.y += (gy - this.pos.y) * Math.min(1, dt * 18);
      }
      if (!this.grounded) {
        this.vel.y -= 18 * dt;
        this.pos.y += this.vel.y * dt;
        if (this.pos.y <= gy) {
          if (this.vel.y < -14) this.damage((-this.vel.y - 14) * 6);
          this.pos.y = gy; this.vel.y = 0; this.grounded = true;
        }
      }
    }

    // weapons
    const W = WEAPONS[this.weapon];
    const wd = this.weapons[this.weapon];
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) { const take = Math.min(W.mag - wd.clip, wd.ammo); wd.clip += take; wd.ammo -= take; }
    }
    if (!W.melee && inp.hit('KeyR') && wd.clip < W.mag && wd.ammo > 0 && this.reloadT <= 0) { this.reloadT = 1.4; g.audio && g.audio.reload(); }
    if (shooting && this.fireCD <= 0 && this.reloadT <= 0 && !this.knock) {
      if (W.melee) {
        if (inp.mouse.leftPressed) { this.fireCD = W.rate; this.punchAnim = 1; g.combat.melee(this); }
      } else if (W.auto || inp.mouse.leftPressed) {
        if (wd.clip > 0) {
          wd.clip--; this.fireCD = W.rate;
          this.h.root.updateMatrixWorld(true);
          const muzzle = this.h.muzzleWorld(new THREE.Vector3());
          g.combat.playerShoot(this.weapon, muzzle);
          g.cam.recoil(W);
          if (wd.clip === 0 && wd.ammo > 0) { this.reloadT = 1.4; g.audio && g.audio.reload(); }
        } else if (inp.mouse.leftPressed) { g.audio && g.audio.click(); if (wd.ammo > 0) this.reloadT = 1.4; }
      }
    }
    if (inp.hit('KeyG') && this.grenades > 0) {
      this.grenades--;
      const d = new THREE.Vector3(); g.camera.getWorldDirection(d);
      g.combat.throwGrenade(this.pos.clone().setY(this.pos.y + 1.7).addScaledVector(d, 0.6), d);
      this.punchAnim = 1;
    }
    this.punchAnim = Math.max(0, this.punchAnim - dt * 4);

    // enter vehicle
    if (inp.hit('KeyF') || inp.hit('Enter')) {
      const v = this.nearestEnterable();
      if (v) this.enterVehicle(v);
    }

    this.h.root.position.copy(this.pos);
    this.h.root.rotation.y = this.heading;
    const aimPitch = this.aiming || (shooting && this.weapon !== 'fist') ? -g.cam.pitch * 0.9 : 0;
    this.h.animate(dt, {
      speed: this.knock ? 0 : this.speed, aiming: (this.aiming || (shooting && !W.melee)) && !W.melee, aimPitch,
      punch: this.punchAnim, swim: this.swimming, airborne: !this.grounded, twoHanded: this.weapon === 'smg' || this.weapon === 'shotgun' || this.weapon === 'rifle',
    });
  }

  updateDriving(dt) {
    const g = this.game, inp = g.input, v = this.vehicle;
    let throttle = 0, steer = 0;
    if (!g.freezeControls) {
      if (inp.down('KeyW') || inp.down('ArrowUp')) throttle += 1;
      if (inp.down('KeyS') || inp.down('ArrowDown')) throttle -= 1;
      if (inp.down('KeyD') || inp.down('ArrowRight')) steer += 1;
      if (inp.down('KeyA') || inp.down('ArrowLeft')) steer -= 1;
    }
    v.input.throttle = throttle; v.input.steer = steer;
    v.input.handbrake = inp.down('Space') || g.freezeControls;
    if (inp.hit('KeyH')) g.audio && g.audio.horn(v.pos, 1);
    if (inp.hit('KeyE') && v.isPolice) v.sirenOn = !v.sirenOn;
    if (inp.hit('KeyQ')) g.audio && g.audio.nextStation();
    this.pos.copy(v.pos);
    this.heading = v.heading;
    this.speed = v.speed;
    // drive-by shooting
    this.aiming = inp.mouse.right;
    const W = WEAPONS[this.weapon];
    if (this.aiming && inp.mouse.left && !W.melee && this.fireCD <= 0 && (this.weapon === 'pistol' || this.weapon === 'smg')) {
      const wd = this.weapons[this.weapon];
      if (wd.clip > 0) {
        wd.clip--; this.fireCD = W.rate * 1.2;
        const d = new THREE.Vector3(); g.camera.getWorldDirection(d);
        const muzzle = v.pos.clone().setY(v.pos.y + 1.3).addScaledVector(d, 1.2);
        g.combat.playerShoot(this.weapon, muzzle);
        if (wd.clip === 0 && wd.ammo > 0) { const take = Math.min(W.mag, wd.ammo); wd.clip = take; wd.ammo -= take; this.fireCD = 1.5; }
      }
    }
    if ((inp.hit('KeyF') || inp.hit('Enter')) && !g.freezeControls) this.exitVehicle();
    if (v.destroyed || v.sinking > 1.2) {
      this.exitVehicle();
      if (v.destroyed) this.damage(60);
    }
  }
}
