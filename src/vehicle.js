// Procedural cars + arcade driving physics (bicycle model with drift), damage, fire and explosions.
import * as THREE from 'three';
import { clamp, lerp, pick } from './util.js';
import { WATER_LEVEL } from './config.js';

export const CAR_TYPES = {
  sedan:  { name: 'Meridian',      L: 4.6, W: 1.86, hood: 0.92, roof: 1.46, ws: 0.95, rf: 0.12, rb: -0.95, rw: -1.6, trunk: 1.0,  wr: 0.36, maxSpeed: 52, accel: 9.5, mass: 1400, grip: 9 },
  sports: { name: 'Vesper GT',     L: 4.45, W: 1.96, hood: 0.78, roof: 1.18, ws: 0.55, rf: -0.2, rb: -0.85, rw: -1.95, trunk: 0.86, wr: 0.36, maxSpeed: 74, accel: 15, mass: 1250, grip: 11 },
  muscle: { name: 'Brawler',       L: 4.85, W: 1.95, hood: 0.98, roof: 1.36, ws: 0.75, rf: 0.0, rb: -0.95, rw: -1.75, trunk: 1.02, wr: 0.38, maxSpeed: 64, accel: 13, mass: 1600, grip: 8 },
  suv:    { name: 'Bastion',       L: 4.95, W: 2.02, hood: 1.18, roof: 1.88, ws: 1.15, rf: 0.6, rb: -2.25, rw: -2.4, trunk: 1.8,  wr: 0.43, maxSpeed: 47, accel: 8.5, mass: 2100, grip: 8.5 },
  van:    { name: 'Cargo Mule',    L: 5.4, W: 2.08, hood: 1.15, roof: 2.35, ws: 2.0, rf: 1.5, rb: -2.62, rw: -2.68, trunk: 2.3,  wr: 0.4,  maxSpeed: 38, accel: 6.5, mass: 2600, grip: 7.5 },
  taxi:   { name: 'Solano Cab',    L: 4.6, W: 1.86, hood: 0.92, roof: 1.46, ws: 0.95, rf: 0.12, rb: -0.95, rw: -1.6, trunk: 1.0,  wr: 0.36, maxSpeed: 50, accel: 9, mass: 1450, grip: 9 },
  police: { name: 'Interceptor',   L: 4.75, W: 1.9, hood: 0.94, roof: 1.46, ws: 0.95, rf: 0.12, rb: -1.0, rw: -1.65, trunk: 1.02, wr: 0.37, maxSpeed: 66, accel: 13, mass: 1600, grip: 10 },
};

const PAINT = ['#f2f2f2', '#151515', '#8b9096', '#c3c7cc', '#1d3557', '#8b1e2b', '#d8cfc0', '#2f4f3a', '#3c3f44', '#f0f0ea', '#0f4c5c', '#b5651d'];
const PAINT_SPORT = ['#ff2e88', '#18c2c2', '#ffd400', '#ff5a1f', '#e8e8e8', '#7a2cff', '#2ad17a', '#c0001a'];

const geoCache = {};
const matCache = {};
function paintMat(hex) {
  if (!matCache[hex]) matCache[hex] = new THREE.MeshPhysicalMaterial({ color: hex, metalness: 0.55, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.08 });
  return matCache[hex];
}
const glassMat = new THREE.MeshPhysicalMaterial({ color: '#0d151c', metalness: 0.3, roughness: 0.04, clearcoat: 1 });
const tireMat = new THREE.MeshStandardMaterial({ color: '#141414', roughness: 0.92 });
const rimMat = new THREE.MeshStandardMaterial({ color: '#c9ccd0', metalness: 0.95, roughness: 0.25 });
const trimMat = new THREE.MeshStandardMaterial({ color: '#111', roughness: 0.6 });
const burntMat = new THREE.MeshStandardMaterial({ color: '#1b1a19', roughness: 1 });
const headMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.2, 2.0) });
const tailMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 0.05, 0.05) });
const brakeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.1, 0.1) });
const sirenR = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 0.2, 0.2) });
const sirenB = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 0.5, 7) });
const sirenOff = new THREE.MeshStandardMaterial({ color: '#333' });
const skinMat = new THREE.MeshStandardMaterial({ color: '#b07a52', roughness: 0.7 });

function lineAtY(p, q, y) {
  const t = clamp((y - p[1]) / (q[1] - p[1] || 1e-6), 0, 1);
  return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
}

function bodyGeometries(type) {
  if (geoCache[type]) return geoCache[type];
  const d = CAR_TYPES[type];
  const L = d.L, h = L / 2, y0 = 0.3, fw = h - 0.95 * (L / 4.6), rwx = -h + 0.95 * (L / 4.6), ar = d.wr + 0.1;
  const s = new THREE.Shape();
  s.moveTo(-h + 0.05, y0);
  s.lineTo(rwx - ar, y0);
  s.absarc(rwx, d.wr, ar, Math.PI, 0, true);
  s.lineTo(fw - ar, y0);
  s.absarc(fw, d.wr, ar, Math.PI, 0, true);
  s.lineTo(h - 0.05, y0);
  s.lineTo(h, y0 + 0.28);
  s.lineTo(h - 0.12, d.hood - 0.06);
  s.lineTo(d.ws, d.hood);
  s.lineTo(d.rf, d.roof);
  s.lineTo(d.rb, d.roof);
  s.lineTo(d.rw, d.trunk);
  s.lineTo(-h + 0.1, d.trunk - 0.05);
  s.lineTo(-h, y0 + 0.28);
  s.closePath();
  const bevel = 0.07;
  const depth = d.W - bevel * 2 - 0.02;
  const body = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 10 });
  body.translate(0, 0, -depth / 2);
  body.rotateY(-Math.PI / 2); // length along +Z (front)

  // glass: offset windshield & rear lines outward a bit so they show above the paint
  const W0 = [d.ws, d.hood], R0 = [d.rf, d.roof], R1 = [d.rb, d.roof], B0 = [d.rw, d.trunk];
  const n1 = (() => { const dx = R0[0] - W0[0], dy = R0[1] - W0[1], l = Math.hypot(dx, dy); return [dy / l, -dx / l]; })();
  const n2 = (() => { const dx = B0[0] - R1[0], dy = B0[1] - R1[1], l = Math.hypot(dx, dy); return [dy / l, -dx / l]; })();
  const belt = Math.max(d.hood, Math.min(d.trunk, d.hood + 0.1)) + 0.02, top = d.roof - 0.07, o = 0.025;
  const g1 = lineAtY(W0, R0, belt + 0.02), g2 = lineAtY(W0, R0, top), g3 = lineAtY(R1, B0, top), g4 = lineAtY(R1, B0, Math.max(belt + 0.02, d.trunk + 0.02));
  const gs = new THREE.Shape();
  gs.moveTo(g1[0] - 0.08, belt - 0.03);
  gs.lineTo(g1[0] + n1[0] * o, g1[1] + n1[1] * o);
  gs.lineTo(g2[0] + n1[0] * o, g2[1] + n1[1] * o);
  gs.lineTo(g3[0] + n2[0] * o, g3[1] + n2[1] * o);
  gs.lineTo(g4[0] + n2[0] * o, g4[1] + n2[1] * o);
  gs.lineTo(g4[0] + 0.08, belt - 0.03);
  gs.closePath();
  const gdepth = depth + 0.03;
  const glass = new THREE.ExtrudeGeometry(gs, { depth: gdepth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.6, bevelSegments: 2 });
  glass.translate(0, 0, -gdepth / 2);
  glass.rotateY(-Math.PI / 2);

  // lights
  const lights = { head: [], tail: [] };
  const hw = d.W / 2 - 0.3;
  for (const sx of [-1, 1]) {
    lights.head.push([sx * hw, d.hood - 0.2, h + 0.02]);
    lights.tail.push([sx * hw, d.trunk - 0.15, -h - 0.02]);
  }
  const res = { body, glass, lights, fw, rwx, depth };
  geoCache[type] = res;
  return res;
}

const wheelGeo = (() => { const g = new THREE.CylinderGeometry(1, 1, 1, 18); g.rotateZ(Math.PI / 2); return g; })();
const rimGeo = (() => { const g = new THREE.CylinderGeometry(0.62, 0.62, 1.04, 10); g.rotateZ(Math.PI / 2); return g; })();
const lightGeo = new THREE.BoxGeometry(0.42, 0.12, 0.06);

let nextId = 1;

export class Vehicle {
  constructor(game, type, x, z, heading, opts = {}) {
    this.id = nextId++;
    this.game = game;
    this.type = type;
    this.def = CAR_TYPES[type];
    const d = this.def;
    this.color = opts.color || (type === 'taxi' ? '#ffc61a' : type === 'police' ? '#f4f4f4' : type === 'sports' ? pick(PAINT_SPORT) : pick(PAINT));
    this.pos = new THREE.Vector3(x, game.world.getGround(x, z), z);
    this.heading = heading;
    this.vx = 0; this.vz = 0; this.vy = 0;
    this.yawRate = 0;
    this.health = 1000;
    this.destroyed = false;
    this.burnT = 0;
    this.driver = null;       // 'player' | 'ai' | null
    this.ai = null;
    this.input = { throttle: 0, steer: 0, handbrake: false, brake: false };
    this.steerVis = 0;
    this.grounded = true;
    this.airT = 0;
    this.sirenOn = false;
    this.isPolice = type === 'police';
    this.persistent = !!opts.persistent;
    this.pitch = 0; this.roll = 0;
    this.lastImpact = 0;
    this.sinking = 0;
    this.radius = d.W / 2;
    this.drift = 0;
    this.build();
    game.scene.add(this.mesh);
  }

  build() {
    const d = this.def;
    const g = bodyGeometries(this.type);
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    this.paint = paintMat(this.color);
    this.bodyMesh = new THREE.Mesh(g.body, this.paint);
    this.bodyMesh.castShadow = true; this.bodyMesh.receiveShadow = true;
    const glass = new THREE.Mesh(g.glass, glassMat);
    body.add(this.bodyMesh, glass);
    this.glass = glass;
    if (this.type === 'police') {
      // black hood/doors band
      const band = new THREE.Mesh(new THREE.BoxGeometry(d.W + 0.02, 0.34, d.L * 0.42), paintMat('#101318'));
      band.position.set(0, 0.62, 0.15); body.add(band);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.12, 0.28), trimMat);
      bar.position.set(0, d.roof + 0.1, (d.rf + d.rb) / 2 - 0.05);
      this.sirenL = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.12, 0.26), sirenOff);
      this.sirenR = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.12, 0.26), sirenOff);
      this.sirenL.position.set(0.3, d.roof + 0.18, bar.position.z); this.sirenR.position.set(-0.3, d.roof + 0.18, bar.position.z);
      body.add(bar, this.sirenL, this.sirenR);
    }
    if (this.type === 'taxi') {
      const sign = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.22, 0.25), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2, 1.2) }));
      sign.position.set(0, d.roof + 0.14, (d.rf + d.rb) / 2); body.add(sign);
      const checker = new THREE.Mesh(new THREE.BoxGeometry(d.W + 0.02, 0.1, d.L * 0.5), trimMat);
      checker.position.set(0, d.hood - 0.15, 0); body.add(checker);
    }
    if (this.type === 'sports') {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(d.W - 0.2, 0.05, 0.35), trimMat);
      wing.position.set(0, d.trunk + 0.18, -d.L / 2 + 0.25); body.add(wing);
    }
    // bumpers
    const bump = new THREE.BoxGeometry(d.W - 0.05, 0.16, 0.12);
    const fb = new THREE.Mesh(bump, trimMat); fb.position.set(0, 0.42, d.L / 2 + 0.02);
    const rb = new THREE.Mesh(bump, trimMat); rb.position.set(0, 0.42, -d.L / 2 - 0.02);
    body.add(fb, rb);
    // lights
    this.heads = []; this.tails = [];
    for (const p of g.lights.head) { const m = new THREE.Mesh(lightGeo, headMat); m.position.set(...p); body.add(m); this.heads.push(m); }
    for (const p of g.lights.tail) { const m = new THREE.Mesh(lightGeo, tailMat); m.position.set(...p); body.add(m); this.tails.push(m); }
    // driver silhouette
    const dh = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), skinMat);
    dh.position.set(0.38, Math.min(d.hood + 0.4, d.roof - 0.3), (d.ws + d.rf) / 2 - 0.55);
    dh.visible = false; body.add(dh); this.driverHead = dh;

    // wheels
    this.wheels = [];
    const wx = d.W / 2 - 0.12;
    for (const [sx, sz, front] of [[1, g.fw, true], [-1, g.fw, true], [1, g.rwx, false], [-1, g.rwx, false]]) {
      const pivot = new THREE.Group(); pivot.position.set(sx * wx, d.wr, sz);
      const spin = new THREE.Group(); pivot.add(spin);
      const tire = new THREE.Mesh(wheelGeo, tireMat); tire.scale.set(0.26, d.wr, d.wr);
      const rim = new THREE.Mesh(rimGeo, rimMat); rim.scale.set(0.26, d.wr, d.wr);
      tire.castShadow = true;
      spin.add(tire, rim);
      root.add(pivot);
      this.wheels.push({ pivot, spin, front });
    }
    this.mesh = root;
    this.body = body;
  }

  get speed() { return Math.hypot(this.vx, this.vz); }
  get forwardSpeed() { return this.vx * Math.sin(this.heading) + this.vz * Math.cos(this.heading); }

  setDriverVisible(v) { this.driverHead.visible = v; }

  damage(amount, byPlayer) {
    if (this.destroyed) return;
    this.health -= amount;
    if (byPlayer) this.lastHitByPlayer = performance.now();
    if (this.health <= 0 && this.burnT === 0) {
      this.burnT = 0.001; // start burning; explodes after a few seconds
      if (amount > 300) this.explode();
    }
  }

  explode() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.health = 0;
    this.bodyMesh.material = burntMat;
    this.glass.visible = false;
    for (const m of [...this.heads, ...this.tails]) m.visible = false;
    if (this.sirenL) { this.sirenL.material = sirenOff; this.sirenR.material = sirenOff; }
    this.sirenOn = false;
    this.vy = 6;
    const byPlayer = this.lastHitByPlayer && performance.now() - this.lastHitByPlayer < 8000;
    this.game.combat.explosion(this.pos.clone().setY(this.pos.y + 0.8), 9, byPlayer ? 'player' : null, this);
    this.input.throttle = 0;
    this.wreckT = 0;
  }

  update(dt) {
    const d = this.def, w = this.game.world;
    const inp = this.input;
    const sinH = Math.sin(this.heading), cosH = Math.cos(this.heading);
    let vf = this.vx * sinH + this.vz * cosH;
    let vs = this.vx * cosH - this.vz * sinH;
    const canDrive = !this.destroyed && this.driver && this.sinking < 1;
    const groundY = w.getGround(this.pos.x, this.pos.z);

    if (this.grounded) {
      let a = 0;
      const t = canDrive ? inp.throttle : 0;
      if (t > 0) {
        if (vf < -0.5) a = 18 * t;
        else a = d.accel * t * (1 - clamp(vf / d.maxSpeed, 0, 1) ** 1.6);
      } else if (t < 0) {
        if (vf > 0.5) a = 18 * t;
        else a = d.accel * 0.6 * t * (1 - clamp(-vf / (d.maxSpeed * 0.3), 0, 1));
      }
      if (inp.handbrake && canDrive) a -= Math.sign(vf) * 6;
      if (!canDrive && this.driver !== 'player') a -= Math.sign(vf) * Math.min(Math.abs(vf) / dt, 4); // parked: roll to stop
      vf += a * dt;
      // rolling resistance + aero drag
      vf -= vf * (0.08 + Math.abs(vf) * 0.0028) * dt;
      if (Math.abs(vf) < 0.05 && Math.abs(t) < 0.01) vf = 0;
      // lateral grip (handbrake => drift)
      const grip = inp.handbrake ? 1.6 : d.grip * (1 - (this.game.env.rain || 0) * 0.25);
      vs *= Math.exp(-grip * dt);
      // steering
      const steerTarget = canDrive ? inp.steer : 0;
      this.steerVis += (steerTarget - this.steerVis) * Math.min(1, dt * 8);
      const maxSteer = lerp(0.62, 0.16, clamp(Math.abs(vf) / d.maxSpeed, 0, 1));
      const wheelbase = d.L * 0.6;
      let targetYaw = (-this.steerVis * maxSteer * vf) / wheelbase;
      if (inp.handbrake) targetYaw *= 1.45;
      this.yawRate += (targetYaw - this.yawRate) * Math.min(1, dt * (inp.handbrake ? 4 : 9));
    } else {
      this.yawRate *= Math.exp(-0.5 * dt);
      vf *= Math.exp(-0.05 * dt);
    }
    this.heading += this.yawRate * dt;
    const s2 = Math.sin(this.heading), c2 = Math.cos(this.heading);
    this.vx = s2 * vf + c2 * vs;
    this.vz = c2 * vf - s2 * vs;
    this.drift = Math.abs(vs);

    // integrate
    this.pos.x += this.vx * dt; this.pos.z += this.vz * dt;

    // vertical
    const gNew = w.getGround(this.pos.x, this.pos.z);
    if (this.grounded) {
      if (this.pos.y > gNew + 0.35 && gNew < groundY - 0.05) {
        // ground dropped away (ramp end / curb drop / pier) -> airborne
        this.grounded = false; this.airT = 0;
      } else {
        const climb = (gNew - this.pos.y);
        if (climb > 0.6) {
          // too steep: treat as wall
          this.pos.x -= this.vx * dt; this.pos.z -= this.vz * dt;
          this.vx *= -0.2; this.vz *= -0.2;
        } else {
          this.vy = clamp(climb / Math.max(dt, 1e-3), -2, 14);
          this.pos.y = gNew;
        }
      }
    }
    if (!this.grounded) {
      this.vy -= 19.6 * dt;
      this.pos.y += this.vy * dt;
      this.airT += dt;
      if (this.pos.y <= gNew) {
        this.pos.y = gNew;
        if (this.vy < -9) { this.damage(-this.vy * 6, this.driver === 'player'); this.game.audio && this.game.audio.crash(Math.min(1, -this.vy / 20), this.pos); }
        this.vy = 0; this.grounded = true;
        this.landed = this.airT;
      }
    }

    // water
    if (this.pos.y < WATER_LEVEL - 0.6) {
      this.sinking += dt;
      this.vx *= Math.exp(-2 * dt); this.vz *= Math.exp(-2 * dt);
      if (this.sinking > 0.1 && !this._splashed) { this._splashed = true; this.game.effects.impact(this.pos.clone().setY(WATER_LEVEL), new THREE.Vector3(0, 1, 0), 'water'); this.game.audio && this.game.audio.splash(this.pos); }
      if (this.sinking > 2.5) this.health = Math.min(this.health, 0);
    }

    // fire & explosion countdown
    if (!this.destroyed && this.health < 250 && Math.random() < dt * 8) this.game.effects.smoke(this.pos.clone().add(new THREE.Vector3(sinH * d.L * 0.35, d.hood, cosH * d.L * 0.35)), this.health < 100 ? 0.12 : 0.45);
    if (this.burnT > 0 && !this.destroyed && this.sinking < 1) {
      this.burnT += dt;
      if (Math.random() < dt * 30) this.game.effects.fire(this.pos.clone().add(new THREE.Vector3(sinH * d.L * 0.35, d.hood, cosH * d.L * 0.35)), 0.8);
      if (this.burnT > 4.5) this.explode();
    }
    if (this.destroyed) {
      this.wreckT = (this.wreckT || 0) + dt;
      if (this.wreckT < 20 && Math.random() < dt * 6) this.game.effects.smoke(this.pos.clone().setY(this.pos.y + 1), 0.1, 1.3);
      if (this.wreckT < 8 && Math.random() < dt * 20) this.game.effects.fire(this.pos.clone().setY(this.pos.y + 0.6), 1.2);
    }

    // visuals
    const accel = (vf - (this._lastVf || 0)) / Math.max(dt, 1e-3);
    this._lastVf = vf;
    this.pitch += (clamp(-accel * 0.006, -0.06, 0.06) - this.pitch) * Math.min(1, dt * 6);
    this.roll += (clamp(this.yawRate * vf * 0.004, -0.07, 0.07) - this.roll) * Math.min(1, dt * 6);
    let airPitch = 0;
    if (!this.grounded) airPitch = clamp(-this.vy * 0.02, -0.35, 0.35);
    else {
      const fx = this.pos.x + s2 * d.L * 0.4, fz = this.pos.z + c2 * d.L * 0.4;
      const bx = this.pos.x - s2 * d.L * 0.4, bz = this.pos.z - c2 * d.L * 0.4;
      airPitch = -Math.atan2(w.getGround(fx, fz) - w.getGround(bx, bz), d.L * 0.8);
    }
    this.mesh.position.copy(this.pos);
    if (this.sinking > 0) this.mesh.position.y -= Math.min(this.sinking, 3) * 0.4;
    this.mesh.rotation.set(0, this.heading, 0);
    this.body.rotation.set(this.pitch + airPitch * 0.9, 0, this.roll);
    this.body.position.y = 0.02;
    for (const wh of this.wheels) {
      wh.spin.rotation.x += (vf * dt) / d.wr;
      if (wh.front) wh.pivot.rotation.y = -this.steerVis * 0.5;
    }
    // brake lights
    const braking = canDrive && ((inp.throttle < -0.1 && vf > 0.5) || inp.handbrake);
    for (const t of this.tails) t.material = braking ? brakeMat : tailMat;
    const lightsOn = !this.destroyed && (this.driver || this.persistent) && this.game.env.night > 0.3;
    for (const h of this.heads) h.visible = !this.destroyed;
    this.lightsOn = lightsOn;
    if (this.sirenL) {
      if (this.sirenOn && !this.destroyed) {
        const ph = Math.floor(performance.now() / 160) % 2;
        this.sirenL.material = ph ? sirenR : sirenOff;
        this.sirenR.material = ph ? sirenOff : sirenB;
      } else { this.sirenL.material = sirenOff; this.sirenR.material = sirenOff; }
    }
  }

  // collision circles along the car's length in world space
  circles(out) {
    const d = this.def, sinH = Math.sin(this.heading), cosH = Math.cos(this.heading);
    const r = d.W / 2, off = d.L / 2 - r;
    out[0].set(this.pos.x + sinH * off, this.pos.z + cosH * off);
    out[1].set(this.pos.x, this.pos.z);
    out[2].set(this.pos.x - sinH * off, this.pos.z - cosH * off);
    return r;
  }

  dispose() {
    this.game.scene.remove(this.mesh);
  }
}

// ----------------------------------------------------------------------------------------
// Collision resolution between vehicles and the world / each other.
const tmpC = [new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2()];
const tmpC2 = [new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2()];

export function collideVehicleWorld(v, game) {
  const grid = game.world.grid;
  const r = v.circles(tmpC);
  let worst = 0;
  for (let k = 0; k < 3; k++) {
    const p = { x: tmpC[k].x, z: tmpC[k].y };
    const hit = grid.resolveCircle(p, r, v.pos.y, 1.5);
    if (hit) {
      const dx = p.x - tmpC[k].x, dz = p.z - tmpC[k].y;
      v.pos.x += dx; v.pos.z += dz;
      tmpC[0].x += dx; tmpC[0].y += dz; tmpC[1].x += dx; tmpC[1].y += dz; tmpC[2].x += dx; tmpC[2].y += dz;
      const vn = v.vx * hit.nx + v.vz * hit.nz;
      if (vn < 0) {
        v.vx -= 1.3 * vn * hit.nx; v.vz -= 1.3 * vn * hit.nz;
        v.vx *= 0.85; v.vz *= 0.85;
        v.yawRate *= 0.5;
        worst = Math.max(worst, -vn);
        // spin when hitting with a corner
        if (k !== 1) v.yawRate += (k === 0 ? 1 : -1) * (hit.nx * Math.cos(v.heading) - hit.nz * Math.sin(v.heading)) * -vn * 0.08;
      }
    }
  }
  if (worst > 5) {
    v.damage(worst * worst * 0.9, v.driver === 'player');
    if (game.audio) game.audio.crash(Math.min(1, worst / 25), v.pos);
    if (v.driver === 'player') game.effects.shake = Math.min(1, worst / 30);
    const p = v.pos.clone(); p.y += 0.6;
    for (let i = 0; i < 6; i++) game.effects.add.emit({ x: p.x, y: p.y, z: p.z, vx: (Math.random() - 0.5) * 8, vy: Math.random() * 5, vz: (Math.random() - 0.5) * 8, life: 0.3, size: 0.07, color: [3, 2, 0.8], gravity: 15 });
  }
}

export function collideVehicles(a, b, game) {
  const dx0 = a.pos.x - b.pos.x, dz0 = a.pos.z - b.pos.z;
  const reach = (a.def.L + b.def.L) / 2 + 0.5;
  if (dx0 * dx0 + dz0 * dz0 > reach * reach) return;
  if (Math.abs(a.pos.y - b.pos.y) > 1.6) return;
  const ra = a.circles(tmpC), rb = b.circles(tmpC2);
  const R = ra + rb;
  let best = null;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const dx = tmpC[i].x - tmpC2[j].x, dz = tmpC[i].y - tmpC2[j].y, d2 = dx * dx + dz * dz;
    if (d2 < R * R) {
      const d = Math.sqrt(d2) || 0.01, pen = R - d;
      if (!best || pen > best.pen) best = { nx: dx / d, nz: dz / d, pen };
    }
  }
  if (!best) return;
  const ma = a.def.mass * (a.destroyed ? 1.5 : 1), mb = b.def.mass * (b.destroyed ? 1.5 : 1);
  const ta = mb / (ma + mb), tb = ma / (ma + mb);
  a.pos.x += best.nx * best.pen * ta; a.pos.z += best.nz * best.pen * ta;
  b.pos.x -= best.nx * best.pen * tb; b.pos.z -= best.nz * best.pen * tb;
  const rvx = a.vx - b.vx, rvz = a.vz - b.vz;
  const vn = rvx * best.nx + rvz * best.nz;
  if (vn < 0) {
    const e = 0.25;
    const j = (-(1 + e) * vn) / (1 / ma + 1 / mb);
    a.vx += (j / ma) * best.nx; a.vz += (j / ma) * best.nz;
    b.vx -= (j / mb) * best.nx; b.vz -= (j / mb) * best.nz;
    a.yawRate += (Math.random() - 0.5) * -vn * 0.05; b.yawRate += (Math.random() - 0.5) * -vn * 0.05;
    const imp = -vn;
    if (imp > 4) {
      const byP = a.driver === 'player' || b.driver === 'player';
      a.damage(imp * imp * 0.6, byP); b.damage(imp * imp * 0.6, byP);
      if (game.audio) game.audio.crash(Math.min(1, imp / 22), a.pos);
      if (byP) { game.effects.shake = Math.min(1, imp / 25); game.onPlayerCarHit && game.onPlayerCarHit(a.driver === 'player' ? b : a, imp); }
      if (a.ai) a.ai.onBumped(imp); if (b.ai) b.ai.onBumped(imp);
    }
  }
}
