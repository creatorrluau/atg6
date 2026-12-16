// Procedural, animated low-poly humanoid used for the player, pedestrians, cops and gangs.
import * as THREE from 'three';
import { pick } from './util.js';

const geo = {};
function G(name, make) { return geo[name] || (geo[name] = make()); }
const matCache = new Map();
function M(color, rough = 0.8) {
  const k = color + '|' + rough;
  if (!matCache.has(k)) matCache.set(k, new THREE.MeshStandardMaterial({ color, roughness: rough }));
  return matCache.get(k);
}

export const SKINS = ['#f1c9a5', '#e0ac7e', '#c68a5c', '#a86f45', '#8d5a36', '#6b4226', '#f5d6bc'];
export const HAIRS = ['#1b1210', '#2e1c12', '#4a2f1c', '#7a5230', '#b48a55', '#d9c08a', '#111111', '#5c3a2a'];
export const SHIRTS = ['#ffffff', '#f2f2f2', '#ff7eb6', '#5ec8e5', '#ffd24f', '#7dd87d', '#e85d5d', '#3b5998', '#222222', '#ffa35c', '#b28dff', '#18c29c', '#f4e1c1'];
export const PANTS = ['#2a3b5c', '#1f1f1f', '#4a4a4a', '#c2b59b', '#6b5b45', '#3d5a80', '#e8e2d0', '#5a6b3a'];

function capsule(r, len) { return new THREE.CapsuleGeometry(r, len, 4, 8); }

export class Humanoid {
  constructor(opts = {}) {
    const o = {
      skin: pick(SKINS), hair: pick(HAIRS), shirt: pick(SHIRTS), pants: pick(PANTS), shoes: pick(['#222', '#f5f5f5', '#6b4a2b', '#333']),
      hairStyle: pick(['short', 'short', 'long', 'bald', 'bun']), hat: null, scale: 0.92 + Math.random() * 0.16, sleeves: Math.random() < 0.5, female: Math.random() < 0.5,
      ...opts,
    };
    this.o = o;
    const root = new THREE.Group();
    this.root = root;
    const skin = M(o.skin, 0.6), shirt = M(o.shirt), pants = M(o.pants), shoes = M(o.shoes, 0.5), hairM = M(o.hair, 0.9);

    const hips = new THREE.Group(); hips.position.y = 0.95; root.add(hips); this.hips = hips;
    const pelvis = new THREE.Mesh(G('pelvis', () => { const g = capsule(0.14, 0.12); g.rotateZ(Math.PI / 2); g.scale(1, 1, 0.75); return g; }), pants);
    hips.add(pelvis);
    const spine = new THREE.Group(); spine.position.y = 0.08; hips.add(spine); this.spine = spine;
    const torso = new THREE.Mesh(G(o.female ? 'torsoF' : 'torso', () => {
      const g = capsule(0.17, 0.28); g.scale(o.female ? 1.08 : 1.22, 1, 0.72); g.translate(0, 0.27, 0); return g;
    }), shirt);
    spine.add(torso);
    const neck = new THREE.Mesh(G('neck', () => { const g = new THREE.CylinderGeometry(0.05, 0.06, 0.1, 8); g.translate(0, 0.55, 0); return g; }), skin);
    spine.add(neck);
    const head = new THREE.Group(); head.position.y = 0.6; spine.add(head); this.head = head;
    const headMesh = new THREE.Mesh(G('head', () => { const g = new THREE.SphereGeometry(0.115, 14, 10); g.scale(0.9, 1.1, 1); g.translate(0, 0.11, 0.01); return g; }), skin);
    head.add(headMesh);
    // face hint: eyes
    const eyeMat = M('#1a1a1a', 0.3);
    const eyeG = G('eye', () => new THREE.SphereGeometry(0.014, 6, 4));
    for (const sx of [-1, 1]) { const e = new THREE.Mesh(eyeG, eyeMat); e.position.set(sx * 0.038, 0.13, 0.1); head.add(e); }
    if (o.hairStyle !== 'bald') {
      const hg = G('hair_' + o.hairStyle, () => {
        const g = new THREE.SphereGeometry(0.125, 12, 8, 0, Math.PI * 2, 0, o.hairStyle === 'long' ? Math.PI * 0.62 : Math.PI * 0.5);
        g.scale(0.95, 1.1, 1.05); g.translate(0, 0.125, -0.005);
        return g;
      });
      head.add(new THREE.Mesh(hg, hairM));
      if (o.hairStyle === 'long') {
        const back = new THREE.Mesh(G('hairback', () => { const g = new THREE.BoxGeometry(0.2, 0.26, 0.06); g.translate(0, 0.02, -0.09); return g; }), hairM);
        head.add(back);
      }
      if (o.hairStyle === 'bun') {
        const bun = new THREE.Mesh(G('bun', () => { const g = new THREE.SphereGeometry(0.055, 8, 6); g.translate(0, 0.23, -0.07); return g; }), hairM);
        head.add(bun);
      }
    }
    if (o.hat === 'cap') {
      const capMat = M(o.hatColor || '#1d2b4a', 0.7);
      const cap = new THREE.Mesh(G('cap', () => { const g = new THREE.CylinderGeometry(0.125, 0.13, 0.09, 12); g.translate(0, 0.22, 0); return g; }), capMat);
      const brim = new THREE.Mesh(G('brim', () => { const g = new THREE.BoxGeometry(0.2, 0.015, 0.12); g.translate(0, 0.185, 0.14); return g; }), capMat);
      head.add(cap, brim);
    }

    const mkArm = (side) => {
      const sh = new THREE.Group(); sh.position.set(side * 0.215, 0.47, 0); spine.add(sh);
      const ua = new THREE.Mesh(G('uarm', () => { const g = capsule(0.055, 0.2); g.translate(0, -0.14, 0); return g; }), o.sleeves ? shirt : skin);
      sh.add(ua);
      const el = new THREE.Group(); el.position.y = -0.29; sh.add(el);
      const fa = new THREE.Mesh(G('farm', () => { const g = capsule(0.047, 0.19); g.translate(0, -0.13, 0); return g; }), skin);
      el.add(fa);
      const hand = new THREE.Group(); hand.position.y = -0.28; el.add(hand);
      const hm = new THREE.Mesh(G('hand', () => new THREE.SphereGeometry(0.05, 8, 6)), skin);
      hand.add(hm);
      sh.rotation.z = side * 0.08;
      return { sh, el, hand };
    };
    this.armL = mkArm(1); this.armR = mkArm(-1);

    const mkLeg = (side) => {
      const hp = new THREE.Group(); hp.position.set(side * 0.095, -0.03, 0); hips.add(hp);
      const th = new THREE.Mesh(G('thigh', () => { const g = capsule(0.078, 0.3); g.translate(0, -0.21, 0); return g; }), pants);
      hp.add(th);
      const kn = new THREE.Group(); kn.position.y = -0.44; hp.add(kn);
      const sn = new THREE.Mesh(G('shin', () => { const g = capsule(0.062, 0.3); g.translate(0, -0.2, 0); return g; }), pants);
      kn.add(sn);
      const shoe = new THREE.Mesh(G('shoe', () => { const g = new THREE.BoxGeometry(0.1, 0.08, 0.24); g.translate(0, -0.44, 0.045); return g; }), shoes);
      kn.add(shoe);
      return { hp, kn };
    };
    this.legL = mkLeg(1); this.legR = mkLeg(-1);

    root.scale.setScalar(o.scale);
    root.traverse((c) => { if (c.isMesh) { c.castShadow = true; } });

    this.phase = Math.random() * 10;
    this.deadT = 0;
    this.weaponMesh = null;
    this.punchT = 0;
  }

  setWeapon(kind) {
    if (this.weaponMesh) { this.armR.hand.remove(this.weaponMesh); this.weaponMesh = null; }
    if (!kind || kind === 'fist') return;
    const metal = M('#1d1d1f', 0.35);
    const g = new THREE.Group();
    const dims = { pistol: [0.04, 0.1, 0.2], smg: [0.05, 0.12, 0.38], shotgun: [0.06, 0.09, 0.85], rifle: [0.05, 0.12, 0.8] }[kind] || [0.04, 0.1, 0.2];
    const body = new THREE.Mesh(new THREE.BoxGeometry(dims[0], dims[1] * 0.6, dims[2]), metal);
    body.position.set(0, 0, dims[2] / 2 - 0.05);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(dims[0] * 0.9, dims[1], 0.05), metal);
    grip.position.set(0, -dims[1] * 0.45, 0);
    g.add(body, grip);
    if (kind === 'shotgun' || kind === 'rifle') {
      const stock = new THREE.Mesh(new THREE.BoxGeometry(dims[0], 0.1, 0.25), M(kind === 'shotgun' ? '#6b4a2b' : '#2a2a2a', 0.6));
      stock.position.set(0, -0.02, -0.15); g.add(stock);
    }
    g.rotation.x = Math.PI / 2;
    g.position.set(0, -0.03, 0.02);
    this.armR.hand.add(g);
    this.weaponMesh = g;
    this.muzzleLocal = new THREE.Vector3(0, dims[2] - 0.03, 0);
  }

  muzzleWorld(out) {
    if (this.weaponMesh) {
      const body = this.weaponMesh.children[0];
      out.set(0, 0, body.geometry.parameters.depth / 2);
      return body.localToWorld(out);
    }
    return this.armR.hand.getWorldPosition(out);
  }

  // state: {speed, aiming, aimPitch, dead, swim, crouch, punch}
  animate(dt, st) {
    const L = this.legL, R = this.legR, A = this.armL, B = this.armR;
    if (st.dead) {
      this.deadT = Math.min(1, this.deadT + dt * 2.8);
      const k = this.deadT;
      this.root.rotation.x = -Math.PI / 2 * (k * k);
      this.hips.position.y = 0.95 - k * 0.75;
      A.sh.rotation.set(-0.3 * k, 0, 1.2 * k); B.sh.rotation.set(-0.3 * k, 0, -1.2 * k);
      L.hp.rotation.x = -0.1; R.hp.rotation.x = 0.15; L.kn.rotation.x = 0.2; R.kn.rotation.x = 0.4;
      return;
    }
    this.deadT = 0;
    this.root.rotation.x = 0;
    const sp = st.speed || 0;
    const run = Math.min(1, sp / 7);
    this.phase += dt * (sp > 0.2 ? 2.2 + sp * 1.35 : 0);
    const ph = this.phase;
    const amp = sp > 0.2 ? 0.35 + run * 0.55 : 0;
    const s = Math.sin(ph), c = Math.cos(ph);
    this.hips.position.y = 0.95 + (sp > 0.2 ? Math.abs(c) * 0.05 * (0.5 + run) - 0.02 * run : Math.sin(performance.now() / 700) * 0.004);
    L.hp.rotation.x = s * amp; R.hp.rotation.x = -s * amp;
    L.kn.rotation.x = Math.max(0, -Math.sin(ph - 1.2)) * amp * 1.6 + 0.05;
    R.kn.rotation.x = Math.max(0, Math.sin(ph - 1.2)) * amp * 1.6 + 0.05;
    this.spine.rotation.x = run * 0.14;
    this.spine.rotation.y = s * amp * 0.12;

    if (st.swim) {
      this.spine.rotation.x = 1.2;
      A.sh.rotation.set(-Math.PI + Math.sin(ph) * 1.4, 0, 0.1); B.sh.rotation.set(-Math.PI - Math.sin(ph) * 1.4, 0, -0.1);
      L.hp.rotation.x = 1.0 + s * 0.3; R.hp.rotation.x = 1.0 - s * 0.3;
      return;
    }
    // arms
    A.sh.rotation.set(-s * amp * 0.8, 0, 0.08 + run * 0.1);
    A.el.rotation.x = -0.25 - run * 0.9;
    if (st.aiming) {
      const p = st.aimPitch || 0;
      B.sh.rotation.set(-Math.PI / 2 - p, 0.0, 0.05);
      B.el.rotation.x = 0;
      if (st.twoHanded) { A.sh.rotation.set(-Math.PI / 2 - p + 0.15, 0, -0.6); A.el.rotation.x = -0.5; }
      this.spine.rotation.y = 0;
    } else if (st.punch > 0) {
      const k = Math.sin((1 - st.punch) * Math.PI);
      B.sh.rotation.set(-Math.PI / 2 * k - 0.2, 0, -0.1); B.el.rotation.x = -0.9 * (1 - k);
    } else {
      B.sh.rotation.set(s * amp * 0.8, 0, -0.08 - run * 0.1);
      B.el.rotation.x = -0.25 - run * 0.9 - (this.weaponMesh ? 0.3 : 0);
    }
    if (st.airborne) { L.hp.rotation.x = -0.6; R.hp.rotation.x = 0.3; L.kn.rotation.x = 1.0; R.kn.rotation.x = 0.6; }
    if (st.hands) { A.sh.rotation.set(-Math.PI * 0.95, 0, 0.3); B.sh.rotation.set(-Math.PI * 0.95, 0, -0.3); A.el.rotation.x = B.el.rotation.x = -0.6; }
  }
}
