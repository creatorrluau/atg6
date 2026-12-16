// Sky, sun/moon, day-night cycle, clouds, weather (rain + lightning), environment reflections.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { clamp, lerp, smoothstep } from './util.js';
import { cloudTexture } from './textures.js';

export class Environment {
  constructor(game) {
    this.game = game;
    const scene = game.scene;
    this.hours = 17.5;           // start at golden hour
    this.day = 1;
    this.timeScale = 60;         // game seconds per real second (1 day = 24 min)
    this.weather = 'clear';
    this.rain = 0; this.rainTarget = 0;
    this.cloudCover = 0.35; this.cloudTarget = 0.35;
    this.weatherTimer = 150;
    this.flash = 0; this.nextBolt = 10;

    this.sky = new Sky();
    this.sky.scale.setScalar(2000);
    const u = this.sky.material.uniforms;
    u.turbidity.value = 4; u.rayleigh.value = 1.4; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.82;
    scene.add(this.sky);

    // separate scene for env-map generation
    this.envScene = new THREE.Scene();
    this.envSky = new Sky();
    this.envSky.scale.setScalar(100);
    this.envScene.add(this.envSky);
    this.pmrem = new THREE.PMREMGenerator(game.renderer);
    this.envRT = null;
    this.envTimer = 0;

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = game.quality.shadows > 0;
    if (this.sun.castShadow) {
      this.sun.shadow.mapSize.set(game.quality.shadows, game.quality.shadows);
      const c = this.sun.shadow.camera; c.left = -90; c.right = 90; c.top = 90; c.bottom = -90; c.near = 1; c.far = 600;
      this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.6;
    }
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x6a5a40, 0.8);
    scene.add(this.hemi);

    scene.fog = new THREE.FogExp2(0xa9c4d8, 0.0011);

    // stars
    const sg = new THREE.BufferGeometry();
    const sp = [];
    for (let i = 0; i < 2500; i++) {
      const u1 = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, r = Math.sqrt(1 - u1 * u1);
      const y = Math.abs(u1);
      sp.push(Math.cos(th) * r * 1800, y * 1800, Math.sin(th) * r * 1800);
    }
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    this.starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
    this.stars = new THREE.Points(sg, this.starMat);
    this.stars.renderOrder = -1;
    scene.add(this.stars);

    // moon
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(40, 16, 12), new THREE.MeshBasicMaterial({ color: 0xf4f1e6, fog: false, transparent: true }));
    scene.add(this.moon);

    // clouds
    const ctex = cloudTexture();
    this.cloudMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: { map: { value: ctex }, offset: { value: new THREE.Vector2() }, cover: { value: 0.35 }, lit: { value: new THREE.Color(1, 1, 1) }, shade: { value: new THREE.Color(0.6, 0.62, 0.7) }, camPos: { value: new THREE.Vector3() }, opacity: { value: 1 } },
      vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
      fragmentShader: `uniform sampler2D map; uniform vec2 offset; uniform float cover; uniform vec3 lit; uniform vec3 shade; uniform vec3 camPos; uniform float opacity; varying vec2 vUv; varying vec3 vW;
        void main(){ vec2 uv=vUv*6.0+offset; float n=texture2D(map,uv).r*0.7+texture2D(map,uv*2.3+offset*1.7).r*0.3;
          float c=smoothstep(1.0-cover-0.12,1.0-cover+0.22,n); float d=length(vW.xz-camPos.xz); float fade=1.0-smoothstep(900.0,2400.0,d);
          float sh=smoothstep(0.0,0.9,n); vec3 col=mix(lit,shade,sh*0.8); gl_FragColor=vec4(col,c*fade*opacity); }`,
    });
    const cloud = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), this.cloudMat);
    cloud.rotation.x = Math.PI / 2; // face down
    cloud.position.y = 420;
    cloud.renderOrder = -1;
    this.cloud = cloud;
    scene.add(cloud);

    // rain
    const RN = 3500;
    const rg = new THREE.BufferGeometry();
    this.rainPos = new Float32Array(RN * 6);
    this.rainSeed = [];
    for (let i = 0; i < RN; i++) this.rainSeed.push([Math.random() * 60 - 30, Math.random() * 40, Math.random() * 60 - 30]);
    rg.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
    this.rainMat = new THREE.LineBasicMaterial({ color: 0xaabbcc, transparent: true, opacity: 0, depthWrite: false });
    this.rainLines = new THREE.LineSegments(rg, this.rainMat);
    this.rainLines.frustumCulled = false;
    scene.add(this.rainLines);

    this.sunDir = new THREE.Vector3();
    this.night = 0;
    this.fogColor = new THREE.Color();
    this._c1 = new THREE.Color(); this._c2 = new THREE.Color();
  }

  setWeather(w) {
    this.weather = w;
    this.rainTarget = w === 'rain' ? 1 : 0;
    this.cloudTarget = w === 'clear' ? 0.3 : w === 'cloudy' ? 0.62 : 0.85;
  }

  timeString() {
    const h = Math.floor(this.hours), m = Math.floor((this.hours - h) * 60);
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  }

  update(dt, focus) {
    const g = this.game;
    this.hours += (dt * this.timeScale) / 3600;
    if (this.hours >= 24) { this.hours -= 24; this.day++; }

    // weather changes
    this.weatherTimer -= dt;
    if (this.weatherTimer <= 0) {
      const r = Math.random();
      this.setWeather(r < 0.55 ? 'clear' : r < 0.8 ? 'cloudy' : 'rain');
      this.weatherTimer = 140 + Math.random() * 200;
    }
    this.rain += clamp(this.rainTarget - this.rain, -dt * 0.08, dt * 0.08);
    this.cloudCover += clamp(this.cloudTarget - this.cloudCover, -dt * 0.02, dt * 0.02);

    // sun position: rises in the east (+X) over the ocean, sets over the city in the west
    // long subtropical days: sunrise ~05:30 over the ocean, sunset ~19:30 behind the city
    const h = this.hours;
    let az, el;
    if (h >= 5.5 && h <= 19.5) { const a = ((h - 5.5) / 14) * Math.PI; az = Math.cos(a); el = Math.sin(a) * 0.9; }
    else { const a = (((h - 19.5 + 24) % 24) / 10) * Math.PI; az = -Math.cos(a); el = -Math.sin(a) * 0.9; }
    this.sunDir.set(az, el, 0.38).normalize();
    const elev = this.sunDir.y;
    const day = smoothstep(-0.14, 0.2, elev);
    this.night = 1 - smoothstep(-0.24, 0.03, elev);
    const golden = smoothstep(0.45, 0.02, elev) * smoothstep(-0.1, 0.03, elev);

    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(this.sunDir);
    u.turbidity.value = lerp(3.5, 12, this.cloudCover * 0.6 + this.rain * 0.4);
    u.rayleigh.value = lerp(1.2, 3.2, golden) * (1 - this.rain * 0.6);
    const eu = this.envSky.material.uniforms;
    for (const k of ['sunPosition', 'turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) {
      if (eu[k].value.copy) eu[k].value.copy(u[k].value); else eu[k].value = u[k].value;
    }
    this.sky.position.copy(g.camera.position);

    // lights
    const overcast = 1 - this.cloudCover * 0.45 - this.rain * 0.35;
    if (elev > -0.05) {
      this.sun.position.copy(focus).addScaledVector(this.sunDir, 300);
      this.sun.color.setRGB(1, lerp(0.95, 0.62, golden), lerp(0.9, 0.4, golden));
      this.sun.intensity = 3.2 * day * overcast;
    } else {
      const moonDir = this._moon || (this._moon = new THREE.Vector3());
      moonDir.copy(this.sunDir).multiplyScalar(-1);
      moonDir.y = Math.max(0.25, moonDir.y);
      this.sun.position.copy(focus).addScaledVector(moonDir.normalize(), 300);
      this.sun.color.setRGB(0.55, 0.65, 0.95);
      this.sun.intensity = 0.35 * this.night * overcast;
    }
    this.sun.target.position.copy(focus);
    // snap shadow camera to texels to avoid shimmering
    if (this.sun.castShadow) {
      const s = 180 / this.sun.shadow.mapSize.x;
      this.sun.target.position.x = Math.round(focus.x / s) * s;
      this.sun.target.position.z = Math.round(focus.z / s) * s;
    }
    this.hemi.intensity = lerp(0.35, 1.0, day) * (1 - this.rain * 0.3) + this.flash * 4;
    this.hemi.color.setRGB(lerp(0.35, 0.75, day), lerp(0.42, 0.85, day), lerp(0.7, 1.0, day));
    this.hemi.groundColor.setRGB(lerp(0.12, 0.42, day), lerp(0.12, 0.36, day), lerp(0.18, 0.28, day));

    // fog colour
    const dayFog = this._c1.setRGB(0.66, 0.77, 0.86), nightFog = this._c2.setRGB(0.05, 0.07, 0.13);
    this.fogColor.copy(nightFog).lerp(dayFog, day);
    if (golden > 0) this.fogColor.lerp(this._c1.setRGB(0.95, 0.62, 0.45), golden * 0.55);
    this.fogColor.lerp(this._c2.setRGB(0.45, 0.48, 0.52).multiplyScalar(lerp(0.2, 1, day)), this.rain * 0.7);
    g.scene.fog.color.copy(this.fogColor);
    g.scene.fog.density = 0.0009 + this.rain * 0.0022 + this.night * 0.0002;
    g.renderer.toneMappingExposure = lerp(0.62, 0.5, day) * (1 + this.flash * 0.6);

    // stars & moon
    this.starMat.opacity = this.night * (1 - this.cloudCover * 0.8);
    this.stars.position.copy(g.camera.position);
    this.moon.position.copy(g.camera.position).addScaledVector(this._moonVec || (this._moonVec = new THREE.Vector3()), 1);
    this._moonVec.copy(this.sunDir).multiplyScalar(-1700);
    this.moon.material.opacity = smoothstep(-0.05, 0.25, -elev) * (1 - this.cloudCover * 0.5);

    // clouds
    this.cloud.position.x = g.camera.position.x; this.cloud.position.z = g.camera.position.z;
    const cu = this.cloudMat.uniforms;
    cu.offset.value.x += dt * 0.0012; cu.offset.value.y += dt * 0.0006;
    cu.offset.value.x -= g.camera.position.x / 6000 * 6 - (this._lcx || 0); this._lcx = g.camera.position.x / 6000 * 6;
    cu.offset.value.y += g.camera.position.z / 6000 * 6 - (this._lcz || 0); this._lcz = g.camera.position.z / 6000 * 6;
    cu.cover.value = this.cloudCover;
    cu.camPos.value.copy(g.camera.position);
    const litK = lerp(0.08, 1.0, day);
    cu.lit.value.setRGB(litK * (1 + golden * 0.3), litK * (1 - golden * 0.15), litK * (1 - golden * 0.35));
    cu.shade.value.setRGB(litK * 0.55, litK * 0.57, litK * 0.64).lerp(this._c1.setRGB(0.3, 0.32, 0.35), this.rain * 0.5);

    // rain
    this.rainMat.opacity = this.rain * 0.55;
    this.rainLines.visible = this.rain > 0.02;
    if (this.rainLines.visible) {
      const cp = g.camera.position, t = performance.now() / 1000;
      const P = this.rainPos;
      for (let i = 0; i < this.rainSeed.length; i++) {
        const s = this.rainSeed[i];
        const y = 40 - ((s[1] + t * 28) % 40);
        const x = cp.x + ((s[0] - cp.x) % 60 + 90) % 60 - 30;
        const z = cp.z + ((s[2] - cp.z) % 60 + 90) % 60 - 30;
        const by = cp.y - 12 + y;
        P[i * 6] = x; P[i * 6 + 1] = by; P[i * 6 + 2] = z;
        P[i * 6 + 3] = x + 0.05; P[i * 6 + 4] = by - 0.7; P[i * 6 + 5] = z + 0.02;
      }
      this.rainLines.geometry.attributes.position.needsUpdate = true;
      // lightning
      this.nextBolt -= dt;
      if (this.rain > 0.7 && this.nextBolt <= 0) {
        this.flash = 1; this.nextBolt = 8 + Math.random() * 16;
        setTimeout(() => g.audio && g.audio.thunder(), 600 + Math.random() * 2000);
      }
    }
    this.flash = Math.max(0, this.flash - dt * 3.5);

    // environment map refresh
    this.envTimer -= dt;
    if (this.envTimer <= 0) {
      this.envTimer = 3;
      if (this.envRT) this.envRT.dispose();
      this.envRT = this.pmrem.fromScene(this.envScene, 0, 0.1, 1000);
      g.scene.environment = this.envRT.texture;
      g.scene.environmentIntensity = lerp(0.15, 0.9, day);
    }
  }
}
