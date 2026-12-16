// GPU point-sprite particles + pooled tracers + a small fixed pool of dynamic point lights.
import * as THREE from 'three';

class PointSystem {
  constructor(scene, max, additive) {
    this.max = max;
    this.count = 0;
    this.p = []; // particle data
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.size = new Float32Array(max);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { scale: { value: 600 } },
      vertexShader: `attribute float size; attribute vec4 color; varying vec4 vC; uniform float scale;
        void main(){ vC=color; vec4 mv=modelViewMatrix*vec4(position,1.); gl_PointSize=size*scale/max(0.1,-mv.z); gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `varying vec4 vC; void main(){ vec2 d=gl_PointCoord-0.5; float r=length(d); if(r>0.5) discard;
        float a=smoothstep(0.5,0.0,r); gl_FragColor=vec4(vC.rgb, vC.a*a); }`,
    });
    this.mat = m;
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
  }
  emit(o) {
    if (this.p.length >= this.max) this.p.shift();
    this.p.push({
      x: o.x, y: o.y, z: o.z, vx: o.vx || 0, vy: o.vy || 0, vz: o.vz || 0,
      life: o.life || 1, age: 0, s0: o.size || 0.3, s1: o.sizeEnd ?? o.size ?? 0.3,
      c0: o.color || [1, 1, 1], c1: o.colorEnd || o.color || [1, 1, 1],
      a0: o.alpha ?? 1, a1: o.alphaEnd ?? 0, g: o.gravity || 0, drag: o.drag || 0,
    });
  }
  update(dt) {
    const P = this.p;
    let w = 0;
    for (let i = 0; i < P.length; i++) {
      const q = P[i];
      q.age += dt;
      if (q.age >= q.life) continue;
      q.vy -= q.g * dt;
      const dr = Math.exp(-q.drag * dt);
      q.vx *= dr; q.vy *= dr; q.vz *= dr;
      q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
      if (q.g > 0 && q.y < 0.05) { q.y = 0.05; q.vy *= -0.3; q.vx *= 0.6; q.vz *= 0.6; }
      const t = q.age / q.life;
      this.pos[w * 3] = q.x; this.pos[w * 3 + 1] = q.y; this.pos[w * 3 + 2] = q.z;
      this.col[w * 4] = q.c0[0] + (q.c1[0] - q.c0[0]) * t;
      this.col[w * 4 + 1] = q.c0[1] + (q.c1[1] - q.c0[1]) * t;
      this.col[w * 4 + 2] = q.c0[2] + (q.c1[2] - q.c0[2]) * t;
      this.col[w * 4 + 3] = q.a0 + (q.a1 - q.a0) * t;
      this.size[w] = q.s0 + (q.s1 - q.s0) * t;
      P[w] = q;
      w++;
    }
    P.length = w;
    const g = this.points.geometry;
    g.setDrawRange(0, w);
    g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = true; g.attributes.size.needsUpdate = true;
  }
}

export class Effects {
  constructor(scene, renderer) {
    this.scene = scene;
    this.add = new PointSystem(scene, 2500, true);
    this.alpha = new PointSystem(scene, 2500, false);
    // tracers
    this.tracers = [];
    const tg = new THREE.BoxGeometry(0.035, 0.035, 1); tg.translate(0, 0, 0.5);
    const tm = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3.2, 1.6), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(tg, tm); m.visible = false; m.frustumCulled = false; scene.add(m);
      this.tracers.push({ m, life: 0 });
    }
    this.ti = 0;
    // fixed light pool (count never changes -> no shader recompiles)
    this.lights = [];
    for (let i = 0; i < 4; i++) {
      const l = new THREE.PointLight(0xffaa55, 0, 30, 2);
      l.position.set(0, -100, 0);
      scene.add(l);
      this.lights.push({ l, life: 0, max: 1, base: 0 });
    }
    this.li = 0;
    this.shake = 0;
  }
  resize(h) { this.add.mat.uniforms.scale.value = this.alpha.mat.uniforms.scale.value = h * 0.9; }

  flash(pos, color, intensity, dur, range = 30) {
    const L = this.lights[this.li++ % this.lights.length];
    L.l.position.copy(pos); L.l.color.set(color); L.l.distance = range;
    L.base = intensity; L.l.intensity = intensity; L.life = dur; L.max = dur;
  }

  tracer(from, to) {
    const t = this.tracers[this.ti++ % this.tracers.length];
    t.m.position.copy(from);
    t.m.lookAt(to);
    t.m.scale.set(1, 1, from.distanceTo(to));
    t.m.visible = true; t.life = 0.05;
  }

  muzzle(pos, dir) {
    for (let i = 0; i < 4; i++) this.add.emit({ x: pos.x, y: pos.y, z: pos.z, vx: dir.x * (4 + i * 3), vy: dir.y * (4 + i * 3), vz: dir.z * (4 + i * 3), life: 0.05, size: 0.35 - i * 0.05, color: [3, 2.2, 1], colorEnd: [2, 0.8, 0.2], alpha: 1, alphaEnd: 0 });
    this.flash(pos, 0xffc070, 8, 0.06, 14);
  }

  impact(pos, normal, kind) {
    if (kind === 'flesh') {
      for (let i = 0; i < 8; i++) this.alpha.emit({ x: pos.x, y: pos.y, z: pos.z, vx: (Math.random() - 0.5) * 2 + normal.x * 2, vy: Math.random() * 2, vz: (Math.random() - 0.5) * 2 + normal.z * 2, life: 0.5, size: 0.12, sizeEnd: 0.25, color: [0.5, 0.02, 0.02], alpha: 0.9, gravity: 9 });
    } else if (kind === 'water') {
      for (let i = 0; i < 10; i++) this.alpha.emit({ x: pos.x, y: pos.y, z: pos.z, vx: (Math.random() - 0.5) * 2, vy: 3 + Math.random() * 3, vz: (Math.random() - 0.5) * 2, life: 0.7, size: 0.15, sizeEnd: 0.3, color: [0.85, 0.92, 1], alpha: 0.8, gravity: 9 });
    } else {
      for (let i = 0; i < 6; i++) this.add.emit({ x: pos.x, y: pos.y, z: pos.z, vx: normal.x * 4 + (Math.random() - 0.5) * 6, vy: normal.y * 4 + Math.random() * 4, vz: normal.z * 4 + (Math.random() - 0.5) * 6, life: 0.25, size: 0.06, color: [3, 2, 0.8], colorEnd: [1, 0.3, 0], gravity: 15 });
      for (let i = 0; i < 3; i++) this.alpha.emit({ x: pos.x, y: pos.y, z: pos.z, vx: normal.x * 1.5 + (Math.random() - 0.5), vy: normal.y * 1.5 + Math.random() * 0.5, vz: normal.z * 1.5 + (Math.random() - 0.5), life: 0.8, size: 0.25, sizeEnd: 0.9, color: [0.55, 0.53, 0.5], alpha: 0.5, drag: 2 });
    }
  }

  explosion(pos, scale = 1) {
    for (let i = 0; i < 50 * scale; i++) {
      const a = Math.random() * Math.PI * 2, u = Math.random(), sp = 4 + Math.random() * 10;
      this.add.emit({ x: pos.x, y: pos.y + 0.5, z: pos.z, vx: Math.cos(a) * sp * (1 - u * 0.5), vy: 2 + u * 10, vz: Math.sin(a) * sp * (1 - u * 0.5), life: 0.5 + Math.random() * 0.5, size: 1.6 * scale, sizeEnd: 3 * scale, color: [4, 2.2, 0.6], colorEnd: [1.2, 0.2, 0.0], alpha: 1, alphaEnd: 0, drag: 2.5 });
    }
    for (let i = 0; i < 40 * scale; i++) {
      const a = Math.random() * Math.PI * 2, sp = 1 + Math.random() * 5;
      this.alpha.emit({ x: pos.x, y: pos.y + 1, z: pos.z, vx: Math.cos(a) * sp, vy: 3 + Math.random() * 6, vz: Math.sin(a) * sp, life: 2.5 + Math.random() * 2, size: 2 * scale, sizeEnd: 7 * scale, color: [0.25, 0.23, 0.22], colorEnd: [0.4, 0.4, 0.4], alpha: 0.75, alphaEnd: 0, drag: 1.2 });
    }
    for (let i = 0; i < 40; i++) this.add.emit({ x: pos.x, y: pos.y + 0.5, z: pos.z, vx: (Math.random() - 0.5) * 30, vy: Math.random() * 20, vz: (Math.random() - 0.5) * 30, life: 1, size: 0.12, color: [4, 2.5, 1], colorEnd: [1, 0.2, 0], gravity: 18 });
    this.flash(pos, 0xff8a3a, 120 * scale, 0.6, 60);
  }

  fire(pos, k = 1) {
    this.add.emit({ x: pos.x + (Math.random() - 0.5) * k, y: pos.y, z: pos.z + (Math.random() - 0.5) * k, vx: 0, vy: 2 + Math.random() * 2, vz: 0, life: 0.6, size: 0.9 * k, sizeEnd: 0.2, color: [4, 1.8, 0.4], colorEnd: [1.5, 0.2, 0], alpha: 0.9, alphaEnd: 0 });
  }

  smoke(pos, dark = 0.3, k = 1) {
    this.alpha.emit({ x: pos.x + (Math.random() - 0.5) * 0.5, y: pos.y, z: pos.z + (Math.random() - 0.5) * 0.5, vx: (Math.random() - 0.5) * 0.6, vy: 1.5 + Math.random(), vz: (Math.random() - 0.5) * 0.6, life: 2 + Math.random(), size: 0.6 * k, sizeEnd: 3 * k, color: [dark, dark, dark], alpha: 0.55, alphaEnd: 0, drag: 0.6 });
  }

  update(dt) {
    this.add.update(dt); this.alpha.update(dt);
    for (const t of this.tracers) if (t.life > 0) { t.life -= dt; if (t.life <= 0) t.m.visible = false; }
    for (const L of this.lights) {
      if (L.life > 0) { L.life -= dt; L.l.intensity = L.base * Math.max(0, L.life / L.max); if (L.life <= 0) L.l.intensity = 0; }
    }
    this.shake = Math.max(0, this.shake - dt * 2.5);
  }
}
