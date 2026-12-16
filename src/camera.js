// Third-person orbit / chase camera with collision, aiming zoom, recoil and shake.
import * as THREE from 'three';
import { clamp, damp, dampAngle } from './util.js';

export class CameraRig {
  constructor(game) {
    this.game = game;
    this.yaw = 0; this.pitch = 0.18;
    this.dist = 4.3; this.curDist = 4.3;
    this.zoomLevel = 1;
    this.manualT = 0;
    this.shoulder = 0;
    this.fov = 65;
    this.recoilP = 0;
    this.target = new THREE.Vector3();
    this.smoothTarget = new THREE.Vector3();
    this.first = true;
  }

  recoil(W) {
    const k = (W.dmg > 25 ? 0.012 : 0.006) + (W.pellets ? 0.03 : 0);
    this.pitch -= k;
    this.yaw += (Math.random() - 0.5) * k * 0.6;
  }

  update(dt) {
    const g = this.game, inp = g.input, P = g.player, cam = g.camera;
    const sens = 0.0022 * (g.settings.sensitivity || 1);
    if (inp.mouse.dx || inp.mouse.dy) {
      this.yaw -= inp.mouse.dx * sens;
      this.pitch += inp.mouse.dy * sens * (g.settings.invertY ? -1 : 1);
      this.manualT = 1.6;
    }
    this.pitch = clamp(this.pitch, -0.95, 1.25);
    if (inp.hit('KeyV')) this.zoomLevel = (this.zoomLevel + 1) % 3;
    this.manualT -= dt;

    const v = P.vehicle;
    let dist, fovT, shoulderT = 0, lookH;
    if (v) {
      const sp = v.speed;
      const base = [5.2, 7, 9.5][this.zoomLevel] + v.def.L * 0.35;
      dist = base + sp * 0.03;
      lookH = 1.3 + v.def.roof * 0.35;
      this.target.set(v.pos.x, v.pos.y + lookH, v.pos.z);
      if (this.manualT <= 0 && !P.aiming) {
        let desired = v.heading;
        if (v.forwardSpeed < -4) desired = v.heading; // keep looking forward even when reversing
        if (sp > 1.5) this.yaw = dampAngle(this.yaw, desired, 3.2, dt);
        this.pitch = damp(this.pitch, 0.2, 2, dt);
      }
      fovT = 66 + Math.min(18, sp * 0.3);
      if (P.aiming) { dist *= 0.75; fovT -= 6; }
    } else {
      const aim = P.aiming;
      dist = aim ? 2.1 : [3.2, 4.3, 6.2][this.zoomLevel];
      shoulderT = aim ? 0.55 : 0.28;
      lookH = P.swimming ? 0.6 : 1.55;
      this.target.set(P.pos.x, P.pos.y + lookH, P.pos.z);
      fovT = aim ? 52 : 66 + (P.speed > 6 ? 4 : 0);
    }
    if (this.first) { this.smoothTarget.copy(this.target); this.first = false; }
    // smooth vertical, snappy horizontal
    this.smoothTarget.x = this.target.x; this.smoothTarget.z = this.target.z;
    this.smoothTarget.y = damp(this.smoothTarget.y, this.target.y, 12, dt);
    this.curDist = damp(this.curDist, dist, 6, dt);
    this.shoulder = damp(this.shoulder, shoulderT, 10, dt);
    this.fov = damp(this.fov, fovT, 6, dt);

    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const L = new THREE.Vector3(Math.sin(this.yaw) * cp, -sp, Math.cos(this.yaw) * cp);
    const right = new THREE.Vector3(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
    const pivot = this.smoothTarget.clone().addScaledVector(right, this.shoulder);
    // collision
    const back = L.clone().negate();
    let d = this.curDist;
    const hit = g.world.grid.raycast(pivot.x, pivot.y, pivot.z, back.x, back.y, back.z, d + 0.3);
    if (hit) d = Math.max(0.6, hit.t - 0.3);
    const pos = pivot.clone().addScaledVector(back, d);
    const gy = Math.max(g.world.getGround(pos.x, pos.z), -1.0) + 0.3;
    if (pos.y < gy) pos.y = gy;
    // shake
    const sh = g.effects.shake;
    if (sh > 0) { pos.x += (Math.random() - 0.5) * sh * 0.5; pos.y += (Math.random() - 0.5) * sh * 0.5; pos.z += (Math.random() - 0.5) * sh * 0.5; }
    cam.position.copy(pos);
    cam.lookAt(pivot.clone().addScaledVector(L, 10));
    if (Math.abs(cam.fov - this.fov) > 0.05) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
    g.camDir.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }
}
