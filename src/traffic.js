// Road graph, AI drivers (traffic / police pursuit / racing) and the traffic spawner.
import * as THREE from 'three';
import { N, ROAD, LANES, roadPos } from './config.js';
import { clamp, angleDiff, pick, rand, weighted } from './util.js';
import { Vehicle } from './vehicle.js';

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export function bfsPath(a, b) {
  // grid BFS from node a to node b; returns list of {i,j}
  const key = (i, j) => i * 100 + j;
  const prev = new Map(); const q = [a]; prev.set(key(a.i, a.j), null);
  while (q.length) {
    const c = q.shift();
    if (c.i === b.i && c.j === b.j) break;
    for (const [dx, dz] of DIRS) {
      const ni = c.i + dx, nj = c.j + dz;
      if (ni < 0 || nj < 0 || ni > N || nj > N) continue;
      const k = key(ni, nj); if (prev.has(k)) continue;
      prev.set(k, c); q.push({ i: ni, j: nj });
    }
  }
  const path = []; let c = b;
  while (c) { path.unshift(c); c = prev.get(key(c.i, c.j)); }
  return path;
}

export class DriverAI {
  constructor(vehicle, game, mode = 'traffic') {
    this.v = vehicle; this.game = game; this.mode = mode;
    this.lane = pick(LANES);
    this.wps = [];             // {x,z, stop?:{i,j,ns}}
    this.cruise = rand(11, 15);
    this.stuckT = 0; this.reverseT = 0; this.panicT = 0; this.honkT = 0;
    this.repathT = 0;
    this.target = null;        // for pursuit
    this.checkpoints = null;   // for racing
    this.cpIndex = 0;
  }

  // Start on a lane between node A and node B (direction dx,dz).
  placeOnEdge(ai, aj, dx, dz, t = 0.5) {
    this.from = { i: ai, j: aj }; this.dir = [dx, dz];
    this.to = { i: ai + dx, j: aj + dz };
    const A = { x: roadPos(ai), z: roadPos(aj) }, B = { x: roadPos(this.to.i), z: roadPos(this.to.j) };
    const rx = -dz, rz = dx;
    const x = A.x + (B.x - A.x) * t + rx * this.lane, z = A.z + (B.z - A.z) * t + rz * this.lane;
    this.wps = [];
    this.pushStraight(x, z, B.x - dx * (ROAD / 2 + 1.5) + rx * this.lane, B.z - dz * (ROAD / 2 + 1.5) + rz * this.lane, { i: this.to.i, j: this.to.j, ns: dz !== 0 });
    return { x, z, heading: Math.atan2(dx, dz) };
  }

  pushStraight(x0, z0, x1, z1, stop) {
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.floor(len / 8));
    for (let k = 1; k <= n; k++) this.wps.push({ x: x0 + ((x1 - x0) * k) / n, z: z0 + ((z1 - z0) * k) / n, stop: k === n ? stop : null });
  }

  planNext() {
    // choose a new direction at node "to"
    const { i, j } = this.to;
    const [dx, dz] = this.dir;
    const opts = [];
    for (const [ex, ez] of DIRS) {
      if (ex === -dx && ez === -dz) continue;
      const ni = i + ex, nj = j + ez;
      if (ni < 0 || nj < 0 || ni > N || nj > N) continue;
      opts.push([ex, ez]);
    }
    if (!opts.length) opts.push([-dx, -dz]);
    let nd = opts.find((o) => o[0] === dx && o[1] === dz);
    if (!nd || Math.random() < 0.45) nd = pick(opts);
    this.turnTo(nd);
  }

  turnTo(nd) {
    const { i, j } = this.to;
    const [dx, dz] = this.dir;
    const [ex, ez] = nd;
    const node = { x: roadPos(i), z: roadPos(j) };
    const r0 = [-dz, dx], r1 = [-ez, ex];
    const p0 = { x: node.x - dx * (ROAD / 2 + 1.5) + r0[0] * this.lane, z: node.z - dz * (ROAD / 2 + 1.5) + r0[1] * this.lane };
    const p2 = { x: node.x + ex * (ROAD / 2 + 1.5) + r1[0] * this.lane, z: node.z + ez * (ROAD / 2 + 1.5) + r1[1] * this.lane };
    let p1;
    if (ex === dx && ez === dz) p1 = { x: (p0.x + p2.x) / 2, z: (p0.z + p2.z) / 2 };
    else if (dx !== 0) p1 = { x: p2.x, z: p0.z };
    else p1 = { x: p0.x, z: p2.z };
    for (let k = 1; k <= 5; k++) {
      const t = k / 5, a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, c = t * t;
      this.wps.push({ x: a * p0.x + b * p1.x + c * p2.x, z: a * p0.z + b * p1.z + c * p2.z, turn: !(ex === dx && ez === dz) });
    }
    this.from = { i, j }; this.dir = [ex, ez]; this.to = { i: i + ex, j: j + ez };
    const B = { x: roadPos(this.to.i), z: roadPos(this.to.j) };
    this.pushStraight(p2.x, p2.z, B.x - ex * (ROAD / 2 + 1.5) + r1[0] * this.lane, B.z - ez * (ROAD / 2 + 1.5) + r1[1] * this.lane, { i: this.to.i, j: this.to.j, ns: ez !== 0 });
  }

  // Route along a node path (police / mission driving)
  followNodes(path) {
    this.wps = [];
    for (let k = 1; k < path.length; k++) {
      const a = path[k - 1], b = path[k];
      this.from = a; this.to = b; this.dir = [b.i - a.i, b.j - a.j];
      const A = { x: roadPos(a.i), z: roadPos(a.j) }, B = { x: roadPos(b.i), z: roadPos(b.j) };
      const rx = -this.dir[1], rz = this.dir[0];
      this.wps.push({ x: A.x + rx * 1.75, z: A.z + rz * 1.75 });
      this.pushStraight(A.x + rx * 1.75, A.z + rz * 1.75, B.x + rx * 1.75, B.z + rz * 1.75, null);
    }
  }

  onBumped(imp) {
    if (this.mode === 'traffic') {
      this.honkT = 1.5;
      if (imp > 10) this.panicT = 8;
    }
  }

  update(dt) {
    const v = this.v, g = this.game;
    if (v.destroyed || v.sinking > 0) { v.input.throttle = 0; v.input.steer = 0; return; }
    const sinH = Math.sin(v.heading), cosH = Math.cos(v.heading);
    const vf = v.forwardSpeed;
    let targetSpeed = this.cruise * (this.panicT > 0 ? 1.7 : 1);
    this.panicT -= dt; this.honkT -= dt;
    let tx, tz;

    if (this.mode === 'pursuit' && this.target) {
      const T = this.target();
      const dx = T.x - v.pos.x, dz = T.z - v.pos.z, dist = Math.hypot(dx, dz);
      this.repathT -= dt;
      const los = dist < 70 && !g.world.grid.segmentBlocked(v.pos.x, 1.2, v.pos.z, T.x, 1.2, T.z);
      if (los || dist < 25) {
        this.wps.length = 0;
        tx = T.x + (T.vx || 0) * clamp(dist / 30, 0, 1); tz = T.z + (T.vz || 0) * clamp(dist / 30, 0, 1);
        targetSpeed = dist < 12 ? (T.onFoot ? 0 : 30) : 40;
      } else {
        if (this.repathT <= 0 || this.wps.length < 2) {
          this.repathT = 2.5;
          const a = g.world.nearestNode(v.pos.x, v.pos.z), b = g.world.nearestNode(T.x, T.z);
          const path = bfsPath(a, b);
          if (path.length > 1) this.followNodes(path);
          else this.wps = [{ x: T.x, z: T.z }];
        }
        targetSpeed = 34;
      }
    } else if (this.mode === 'race' && this.checkpoints) {
      const cp = this.checkpoints[this.cpIndex];
      if (!cp) { v.input.throttle = -0.5; v.input.steer = 0; return; }
      tx = cp.x + (this.raceOff || 0); tz = cp.z;
      targetSpeed = this.raceSpeed || 42;
      if (Math.hypot(cp.x - v.pos.x, cp.z - v.pos.z) < 14) this.cpIndex++;
      const nxt = this.checkpoints[this.cpIndex + 1];
      if (nxt && Math.hypot(cp.x - v.pos.x, cp.z - v.pos.z) < 40) {
        const a1 = Math.atan2(cp.x - v.pos.x, cp.z - v.pos.z), a2 = Math.atan2(nxt.x - cp.x, nxt.z - cp.z);
        if (Math.abs(angleDiff(a1, a2)) > 0.8) targetSpeed = 18;
      }
    }

    if (tx === undefined) {
      if (this.mode === 'traffic' && this.wps.length < 8) this.planNext();
      // consume reached waypoints
      while (this.wps.length) {
        const w = this.wps[0];
        const dx = w.x - v.pos.x, dz = w.z - v.pos.z;
        const ahead = dx * sinH + dz * cosH;
        if (dx * dx + dz * dz < 25 || (ahead < 0 && dx * dx + dz * dz < 150)) this.wps.shift(); else break;
      }
      const w = this.wps[0] || { x: v.pos.x + sinH * 10, z: v.pos.z + cosH * 10 };
      const w2 = this.wps[1] || w;
      tx = (w.x + w2.x) / 2; tz = (w.z + w2.z) / 2;
      // slow for turns ahead
      for (let k = 0; k < Math.min(6, this.wps.length); k++) if (this.wps[k].turn) { targetSpeed = Math.min(targetSpeed, 7.5 + k * 1.2); break; }
      // traffic light
      if (this.mode === 'traffic' && this.panicT <= 0) {
        for (let k = 0; k < Math.min(4, this.wps.length); k++) {
          const s = this.wps[k].stop;
          if (!s) continue;
          const dist = Math.hypot(this.wps[k].x - v.pos.x, this.wps[k].z - v.pos.z);
          const st = g.world.lightState(s.i, s.j, s.ns, g.world.lightTime);
          if (st === 'r' || (st === 'y' && dist > 10)) targetSpeed = Math.min(targetSpeed, Math.max(0, (dist - 1.5) * 0.7));
          break;
        }
      }
    }

    // obstacle check: vehicles, player, peds ahead
    if (this.mode !== 'pursuit') {
      const check = (ox, oz, ospeed, isPed) => {
        const dx = ox - v.pos.x, dz = oz - v.pos.z;
        const ahead = dx * sinH + dz * cosH;
        if (ahead < 0 || ahead > 22) return;
        const lat = Math.abs(dx * cosH - dz * sinH);
        if (lat > (isPed ? 2.0 : 2.3)) return;
        const lim = Math.max(0, (ahead - (isPed ? 4 : 6.5)) * 0.9 + (isPed ? 0 : Math.max(0, ospeed) * 0.8));
        if (lim < targetSpeed) { targetSpeed = lim; if (isPed && ahead < 10 && this.honkT < -3) { this.honkT = 1; g.audio && g.audio.horn(v.pos, 0.4); } }
      };
      for (const o of g.vehicles) {
        if (o === v) continue;
        const ofs = o.vx * sinH + o.vz * cosH;
        check(o.pos.x, o.pos.z, ofs, false);
      }
      const P = g.player;
      if (!P.vehicle && !P.dead) check(P.pos.x, P.pos.z, 0, true);
      for (const p of g.peds.list) if (!p.dead && p.onRoad) check(p.pos.x, p.pos.z, 0, true);
    }

    // obstacle avoidance probes for off-road driving modes
    let avoid = 0;
    if (this.mode !== 'traffic') {
      const grid = g.world.grid;
      const look = 6 + Math.abs(vf) * 0.5;
      const probe = (ang) => grid.segmentBlocked(v.pos.x, 1, v.pos.z, v.pos.x + Math.sin(v.heading + ang) * look, 1, v.pos.z + Math.cos(v.heading + ang) * look);
      const l = probe(0.45), r = probe(-0.45);
      if (l && !r) avoid = 0.6; else if (r && !l) avoid = -0.6;
    }

    // steering
    const want = Math.atan2(tx - v.pos.x, tz - v.pos.z);
    const diff = angleDiff(v.heading, want);
    let steer = clamp(-diff * 2.2, -1, 1) + avoid;
    let throttle = clamp((targetSpeed - vf) * 0.35, -1, 1);
    if (Math.abs(diff) > 1.3 && vf > 8) throttle = Math.min(throttle, -0.3);

    // stuck handling
    if (throttle > 0.3 && Math.abs(vf) < 0.8) this.stuckT += dt; else this.stuckT = Math.max(0, this.stuckT - dt);
    if (this.stuckT > (this.mode === 'traffic' ? 4 : 1.5)) { this.reverseT = 1.4; this.stuckT = 0; }
    if (this.reverseT > 0) { this.reverseT -= dt; throttle = -0.8; steer = -steer; }
    v.input.throttle = throttle; v.input.steer = clamp(steer, -1, 1);
    v.input.handbrake = this.mode === 'pursuit' && Math.abs(diff) > 1.0 && vf > 12;
    if (this.honkT > 0 && Math.random() < dt * 2) g.audio && g.audio.horn(v.pos, 0.35);
  }
}

// ---------------------------------------------------------------------------------------
export class TrafficManager {
  constructor(game) {
    this.game = game;
    this.target = game.quality.traffic;
    this.parkedTarget = 8;
    this.timer = 0;
  }

  randomEdgeNear(px, pz, minD, maxD) {
    for (let tries = 0; tries < 30; tries++) {
      const a = Math.random() * Math.PI * 2, r = rand(minD, maxD);
      const x = px + Math.cos(a) * r, z = pz + Math.sin(a) * r;
      const n = this.game.world.nearestNode(x, z);
      const [dx, dz] = pick(DIRS);
      const ti = n.i + dx, tj = n.j + dz;
      if (ti < 0 || tj < 0 || ti > N || tj > N) continue;
      return { i: n.i, j: n.j, dx, dz };
    }
    return null;
  }

  spaceFree(x, z, r = 9) {
    for (const v of this.game.vehicles) if ((v.pos.x - x) ** 2 + (v.pos.z - z) ** 2 < r * r) return false;
    const p = this.game.player.pos;
    return (p.x - x) ** 2 + (p.z - z) ** 2 > 400;
  }

  spawnTraffic(type, minD = 90, maxD = 230, mode = 'traffic') {
    const g = this.game, p = g.player.pos;
    const e = this.randomEdgeNear(p.x, p.z, minD, maxD);
    if (!e) return null;
    const ai = new DriverAI(null, g, mode);
    const pose = ai.placeOnEdge(e.i, e.j, e.dx, e.dz, rand(0.15, 0.6));
    if (!this.spaceFree(pose.x, pose.z)) return null;
    // avoid spawning in plain sight close by
    const cam = g.camera.position, dx = pose.x - cam.x, dz = pose.z - cam.z, dist = Math.hypot(dx, dz);
    const fwd = g.camDir;
    if (dist < 140 && (dx * fwd.x + dz * fwd.z) / dist > 0.5 && mode === 'traffic') return null;
    const v = new Vehicle(g, type, pose.x, pose.z, pose.heading);
    v.driver = 'ai'; v.ai = ai; ai.v = v; v.setDriverVisible(true);
    const sp = ai.cruise * 0.8;
    v.vx = Math.sin(pose.heading) * sp; v.vz = Math.cos(pose.heading) * sp;
    g.vehicles.push(v);
    return v;
  }

  spawnParked() {
    const g = this.game, p = g.player.pos;
    for (let t = 0; t < 10; t++) {
      const e = this.randomEdgeNear(p.x, p.z, 50, 160);
      if (!e) continue;
      const A = { x: roadPos(e.i), z: roadPos(e.j) };
      const rx = -e.dz, rz = e.dx, tt = rand(0.25, 0.75);
      const x = A.x + e.dx * 90 * tt + rx * 6.7, z = A.z + e.dz * 90 * tt + rz * 6.7;
      if (!this.spaceFree(x, z, 7)) continue;
      const type = weighted(Math.random, { sedan: 30, suv: 20, sports: 12, muscle: 12, van: 8, taxi: 6 });
      const v = new Vehicle(g, type, x, z, Math.atan2(e.dx, e.dz));
      v.parked = true;
      g.vehicles.push(v);
      return v;
    }
    return null;
  }

  update(dt) {
    const g = this.game;
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.35;
    const p = g.player.pos;
    // despawn far vehicles
    for (let k = g.vehicles.length - 1; k >= 0; k--) {
      const v = g.vehicles[k];
      if (v.persistent || v === g.player.vehicle || v === g.player.lastVehicle || v.mission) continue;
      const d = Math.hypot(v.pos.x - p.x, v.pos.z - p.z);
      const limit = v.police ? 330 : 280;
      if (d > limit || (v.destroyed && d > 120) || (v.sinking > 6)) {
        v.dispose(); g.vehicles.splice(k, 1);
        if (v.police) g.police.onCarRemoved(v);
      }
    }
    const moving = g.vehicles.filter((v) => v.ai && v.ai.mode === 'traffic').length;
    const parked = g.vehicles.filter((v) => v.parked).length;
    if (moving < this.target) {
      const type = weighted(Math.random, { sedan: 32, suv: 18, taxi: 12, sports: 9, muscle: 9, van: 12, police: 4 });
      const v = this.spawnTraffic(type);
      if (v && type === 'police') v.patrol = true;
    }
    if (parked < this.parkedTarget) this.spawnParked();
  }
}
