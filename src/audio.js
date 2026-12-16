// Fully synthesized audio: SFX, engine, sirens, ambience and three procedurally composed radio stations.
import { clamp, mulberry32 } from './util.js';
import { HALF, ROAD } from './config.js';

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
const SCALES = { minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], major: [0, 2, 4, 5, 7, 9, 11] };

export class AudioSys {
  constructor(game) {
    this.game = game;
    this.ctx = null;
    this.stationIdx = 0;
    this.radioActive = false;
  }

  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = 0.8; this.master.connect(ctx.destination);
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
    comp.connect(this.master);
    this.sfx = ctx.createGain(); this.sfx.gain.value = 0.9; this.sfx.connect(comp);
    this.music = ctx.createGain(); this.music.gain.value = 0.55; this.music.connect(comp);
    this.radioGain = ctx.createGain(); this.radioGain.gain.value = 0; this.radioGain.connect(this.music);
    // noise buffer
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.brown = ctx.createBuffer(1, len, ctx.sampleRate);
    const b = this.brown.getChannelData(0); let last = 0;
    for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; b[i] = last * 3.5; }
    // reverb
    this.reverb = ctx.createConvolver();
    const irLen = ctx.sampleRate * 2.2, ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const c = ir.getChannelData(ch); for (let i = 0; i < irLen; i++) c[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 3); }
    this.reverb.buffer = ir;
    this.reverbSend = ctx.createGain(); this.reverbSend.gain.value = 0.5;
    this.reverbSend.connect(this.reverb); this.reverb.connect(this.radioGain);
    this.delay = ctx.createDelay(1); this.delayFb = ctx.createGain(); this.delayFb.gain.value = 0.33;
    this.delaySend = ctx.createGain(); this.delaySend.gain.value = 0.35;
    this.delaySend.connect(this.delay); this.delay.connect(this.delayFb); this.delayFb.connect(this.delay); this.delay.connect(this.radioGain);
    this.setupLoops();
    this.radio = new Radio(this);
  }

  setVolumes(master, music, sfx) {
    if (!this.ctx) return;
    this.master.gain.value = master; this.music.gain.value = music * 0.7; this.sfx.gain.value = sfx;
  }

  loopSource(buf, rate = 1) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = rate; s.start(); return s; }

  setupLoops() {
    const ctx = this.ctx;
    // engine
    this.eng = {
      o1: ctx.createOscillator(), o2: ctx.createOscillator(), o3: ctx.createOscillator(), f: ctx.createBiquadFilter(), g: ctx.createGain(),
    };
    const e = this.eng;
    e.o1.type = 'sawtooth'; e.o2.type = 'square'; e.o3.type = 'sine';
    e.f.type = 'lowpass'; e.f.frequency.value = 600; e.f.Q.value = 2;
    e.g.gain.value = 0;
    const g2 = ctx.createGain(); g2.gain.value = 0.35; e.o2.connect(g2); g2.connect(e.f);
    const g3 = ctx.createGain(); g3.gain.value = 0.15; e.o3.connect(g3); g3.connect(e.g);
    e.o1.connect(e.f); e.f.connect(e.g); e.g.connect(this.sfx);
    e.o1.start(); e.o2.start(); e.o3.start();
    // tyre screech
    this.screech = { s: this.loopSource(this.noise), f: ctx.createBiquadFilter(), g: ctx.createGain() };
    this.screech.f.type = 'bandpass'; this.screech.f.frequency.value = 1500; this.screech.f.Q.value = 4;
    this.screech.g.gain.value = 0;
    this.screech.s.connect(this.screech.f); this.screech.f.connect(this.screech.g); this.screech.g.connect(this.sfx);
    // siren
    this.siren = { o: ctx.createOscillator(), f: ctx.createBiquadFilter(), g: ctx.createGain() };
    this.siren.o.type = 'square'; this.siren.f.type = 'lowpass'; this.siren.f.frequency.value = 2200;
    this.siren.g.gain.value = 0;
    this.siren.o.connect(this.siren.f); this.siren.f.connect(this.siren.g); this.siren.g.connect(this.sfx); this.siren.o.start();
    // ambience
    const amb = (buf, type, freq, rate = 1) => { const s = this.loopSource(buf, rate), f = ctx.createBiquadFilter(), g = ctx.createGain(); f.type = type; f.frequency.value = freq; g.gain.value = 0; s.connect(f); f.connect(g); g.connect(this.sfx); return g; };
    this.waves = amb(this.noise, 'lowpass', 500);
    this.city = amb(this.brown, 'lowpass', 300);
    this.rainG = amb(this.noise, 'highpass', 2500);
    this.wind = amb(this.brown, 'bandpass', 600, 0.5);
    this.crackle = amb(this.noise, 'highpass', 4000);
  }

  // spatial helpers
  spatial(pos, maxD = 160) {
    const cam = this.game.camera.position;
    const dx = pos.x - cam.x, dy = pos.y - cam.y, dz = pos.z - cam.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const vol = clamp(1 - d / maxD, 0, 1) ** 2 / (1 + d * 0.02);
    const r = this.game.camDir; // forward (x,z)
    const pan = d > 0.5 ? clamp((dx * -r.z + dz * r.x) / d * -1, -1, 1) * 0.8 : 0;
    return { vol, pan };
  }
  out(vol, pan) {
    const g = this.ctx.createGain(); g.gain.value = vol;
    if (this.ctx.createStereoPanner) { const p = this.ctx.createStereoPanner(); p.pan.value = pan || 0; g.connect(p); p.connect(this.sfx); }
    else g.connect(this.sfx);
    return g;
  }
  noiseBurst(t, dur, vol, pan, filterType, freq, q = 1, sweepTo) {
    const ctx = this.ctx;
    const s = ctx.createBufferSource(); s.buffer = this.noise; s.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter(); f.type = filterType; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.out(1, pan));
    s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }
  tone(t, type, f0, f1, dur, vol, pan) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.out(1, pan)); o.start(t); o.stop(t + dur + 0.05);
  }

  // ---------------- one-shots ----------------
  gunshot(kind, pos, isPlayer) {
    if (!this.ctx) return;
    const { vol, pan } = isPlayer ? { vol: 1, pan: 0 } : this.spatial(pos, 260);
    if (vol < 0.01) return;
    const t = this.ctx.currentTime;
    const p = { pistol: [0.18, 1400, 0.7], smg: [0.12, 1800, 0.55], shotgun: [0.4, 900, 1.0], rifle: [0.22, 1200, 0.85] }[kind] || [0.18, 1400, 0.7];
    this.noiseBurst(t, p[0], p[2] * vol, pan, 'lowpass', p[1] * 4, 0.7, p[1] * 0.5);
    this.tone(t, 'sine', 160, 40, p[0] * 0.8, 0.8 * vol * p[2], pan);
    this.noiseBurst(t + 0.02, p[0] * 3, 0.12 * vol, pan, 'bandpass', 600, 0.6);
  }
  explosion(pos) {
    if (!this.ctx) return;
    const { vol, pan } = this.spatial(pos, 500);
    const t = this.ctx.currentTime;
    this.noiseBurst(t, 2.2, 1.3 * Math.max(vol, 0.05), pan, 'lowpass', 1800, 0.8, 60);
    this.tone(t, 'sine', 90, 25, 1.2, 1.4 * Math.max(vol, 0.05), pan);
  }
  crash(k, pos) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (now - (this._lastCrash || 0) < 0.12) return; this._lastCrash = now;
    const { vol, pan } = this.spatial(pos, 120);
    this.noiseBurst(now, 0.35 + k * 0.3, (0.3 + k * 0.7) * vol, pan, 'bandpass', 900 + Math.random() * 1500, 1.2);
    this.tone(now, 'triangle', 300 + Math.random() * 300, 120, 0.25, 0.25 * k * vol, pan);
  }
  horn(pos, k = 1) {
    if (!this.ctx) return;
    const { vol, pan } = this.spatial(pos, 150);
    const t = this.ctx.currentTime;
    for (const f of [392, 494]) { const o = this.ctx.createOscillator(); o.type = 'square'; o.frequency.value = f; const g = this.ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.08 * vol * k, t + 0.02); g.gain.setValueAtTime(0.08 * vol * k, t + 0.4); g.gain.linearRampToValueAtTime(0, t + 0.45); const f2 = this.ctx.createBiquadFilter(); f2.type = 'lowpass'; f2.frequency.value = 1800; o.connect(f2); f2.connect(g); g.connect(this.out(1, pan)); o.start(t); o.stop(t + 0.5); }
  }
  thud(pos) { if (!this.ctx) return; const { vol, pan } = this.spatial(pos, 80); const t = this.ctx.currentTime; this.tone(t, 'sine', 120, 50, 0.2, 0.7 * vol, pan); this.noiseBurst(t, 0.15, 0.4 * vol, pan, 'lowpass', 800); }
  punch(pos) { if (!this.ctx) return; const { vol, pan } = this.spatial(pos, 60); const t = this.ctx.currentTime; this.noiseBurst(t, 0.09, 0.6 * vol, pan, 'lowpass', 1500); this.tone(t, 'sine', 180, 60, 0.1, 0.5 * vol, pan); }
  scream(pos) {
    if (!this.ctx) return;
    const { vol, pan } = this.spatial(pos, 90); if (vol < 0.02) return;
    const t = this.ctx.currentTime, o = this.ctx.createOscillator(); o.type = 'sawtooth';
    const base = 380 + Math.random() * 350;
    o.frequency.setValueAtTime(base, t); o.frequency.linearRampToValueAtTime(base * 1.6, t + 0.15); o.frequency.linearRampToValueAtTime(base * 0.9, t + 0.7);
    const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1200; f.Q.value = 3;
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.12 * vol, t + 0.05); g.gain.exponentialRampToValueAtTime(0.001, t + 0.75);
    o.connect(f); f.connect(g); g.connect(this.out(1, pan)); o.start(t); o.stop(t + 0.8);
  }
  grunt(pos) { if (!this.ctx) return; const { vol, pan } = this.spatial(pos, 50); const t = this.ctx.currentTime; this.tone(t, 'sawtooth', 160, 90, 0.25, 0.08 * vol, pan); }
  door() { if (!this.ctx) return; const t = this.ctx.currentTime; this.noiseBurst(t, 0.08, 0.35, 0, 'lowpass', 900); this.tone(t + 0.02, 'sine', 140, 70, 0.12, 0.3, 0); }
  reload() { if (!this.ctx) return; const t = this.ctx.currentTime; this.noiseBurst(t, 0.05, 0.3, 0, 'highpass', 3000); this.noiseBurst(t + 0.5, 0.05, 0.35, 0, 'highpass', 2500); this.noiseBurst(t + 1.1, 0.07, 0.4, 0, 'bandpass', 1800); }
  click() { if (!this.ctx) return; this.noiseBurst(this.ctx.currentTime, 0.03, 0.3, 0, 'highpass', 4000); }
  pickup() { if (!this.ctx) return; const t = this.ctx.currentTime; this.tone(t, 'sine', 880, 0, 0.12, 0.25, 0); this.tone(t + 0.08, 'sine', 1320, 0, 0.18, 0.25, 0); }
  splash(pos) { if (!this.ctx) return; const { vol, pan } = this.spatial(pos, 100); this.noiseBurst(this.ctx.currentTime, 1.0, 0.8 * vol, pan, 'lowpass', 2000, 0.7, 200); }
  thunder() { if (!this.ctx) return; const t = this.ctx.currentTime; this.noiseBurst(t, 3.5, 0.9, (Math.random() - 0.5), 'lowpass', 400, 0.5, 40); this.tone(t, 'sine', 50, 25, 2.5, 0.5, 0); }
  beep(f) { if (!this.ctx) return; this.tone(this.ctx.currentTime, 'square', f, 0, 0.2, 0.15, 0); }
  jingle(kind) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const seq = kind === 'pass' ? [64, 67, 71, 76, 79] : kind === 'fail' ? [64, 60, 57, 52] : kind === 'dead' ? [52, 51, 50, 45] : [60, 67, 72];
    seq.forEach((n, i) => { this.tone(t + i * 0.13, 'triangle', midi(n), 0, 0.5, 0.22, 0); this.tone(t + i * 0.13, 'sawtooth', midi(n - 12), 0, 0.4, 0.05, 0); });
  }

  // ---------------- radio ----------------
  radioOn(on) {
    if (!this.ctx) return;
    this.radioActive = on;
    if (on && this.radio) { this.radio.start(); this.game.hud.radioName(this.radio.name()); }
  }
  nextStation() {
    if (!this.ctx || !this.radio) return;
    this.radio.next();
    this.game.hud.radioName(this.radio.name());
  }

  // ---------------- per frame ----------------
  update(dt) {
    if (!this.ctx) return;
    const g = this.game, P = g.player, t = this.ctx.currentTime;
    const v = P.vehicle;
    // engine
    const e = this.eng;
    if (v && !v.destroyed) {
      const sp = Math.abs(v.forwardSpeed), d = v.def;
      const gears = [0, 9, 17, 26, 37, 52, 80];
      let gi = 1; while (gi < gears.length - 1 && sp > gears[gi]) gi++;
      const lo = gears[gi - 1], hi = gears[gi];
      const rpm = 0.22 + clamp((sp - lo) / (hi - lo), 0, 1) * 0.78 * (gi === 1 ? 0.9 : 1);
      const th = Math.abs(v.input.throttle);
      const base = d.name === 'Cargo Mule' ? 28 : d.maxSpeed > 60 ? 42 : 34;
      const f = base + rpm * base * 2.2;
      e.o1.frequency.setTargetAtTime(f, t, 0.05); e.o2.frequency.setTargetAtTime(f * 0.5, t, 0.05); e.o3.frequency.setTargetAtTime(f * 2, t, 0.05);
      e.f.frequency.setTargetAtTime(300 + rpm * 1400 + th * 600, t, 0.05);
      e.g.gain.setTargetAtTime(0.06 + th * 0.07 + rpm * 0.03, t, 0.08);
      this.screech.g.gain.setTargetAtTime(v.grounded ? clamp(((v.drift || 0) - 3.5) / 8, 0, 0.35) : 0, t, 0.05);
    } else { e.g.gain.setTargetAtTime(0, t, 0.1); this.screech.g.gain.setTargetAtTime(0, t, 0.1); }
    // siren: nearest police car with siren on
    let best = 1e9, sirenSrc = null;
    for (const c of g.vehicles) if (c.sirenOn) { const d = c.pos.distanceTo(g.camera.position); if (d < best) { best = d; sirenSrc = c; } }
    if (sirenSrc) {
      const ph = (performance.now() / 1000) % 4;
      const f = sirenSrc === v ? 700 + 500 * Math.abs(Math.sin(ph * Math.PI * 0.5)) : 650 + 550 * (0.5 + 0.5 * Math.sin(ph * Math.PI * 0.5 * 2));
      this.siren.o.frequency.setTargetAtTime(f, t, 0.03);
      this.siren.g.gain.setTargetAtTime(0.07 * clamp(1 - best / 220, 0, 1) ** 1.5, t, 0.1);
    } else this.siren.g.gain.setTargetAtTime(0, t, 0.2);
    // ambience
    const pp = v ? v.pos : P.pos;
    const beach = clamp(1 - Math.abs(pp.x - (HALF + ROAD / 2 + 40)) / 120, 0, 1);
    this.waves.gain.setTargetAtTime(beach * (0.08 + 0.06 * Math.sin(t * 0.35)), t, 0.3);
    this.city.gain.setTargetAtTime(g.world.inCity(pp.x, pp.z) ? 0.08 : 0.02, t, 0.5);
    this.rainG.gain.setTargetAtTime(g.env.rain * 0.12, t, 0.5);
    this.wind.gain.setTargetAtTime(0.02 + (v ? clamp(v.speed / 60, 0, 1) * 0.08 : 0), t, 0.3);
    // radio
    const radioWant = this.radioActive && v && !v.destroyed && this.radio && this.radio.idx < this.radio.stations.length - 1 && g.state === 'play';
    this.radioGain.gain.setTargetAtTime(radioWant ? 0.9 : 0, t, 0.25);
    this.crackle.gain.setTargetAtTime(radioWant && this.radio.current().id === 'lofi' ? 0.012 : 0, t, 0.3);
    if (radioWant || this.radioGain.gain.value > 0.01) this.radio.update();
  }
}

// ---------------------------------------------------------------------------------------
// Procedural radio: each station is a little generative composer.
class Radio {
  constructor(a) {
    this.a = a;
    this.stations = [
      { id: 'synth', name: 'NEON 88.1 — Synthwave', make: (r) => synthSong(r) },
      { id: 'dembow', name: 'LA ONDA 104.5 — Urbano Latino', make: (r) => dembowSong(r) },
      { id: 'lofi', name: 'GULF FM 92.3 — Sunset Lo-Fi', make: (r) => lofiSong(r) },
      { id: 'off', name: 'Radio Off' },
    ];
    this.idx = Math.floor(Math.random() * 3);
    this.song = null; this.step = 0; this.nextT = 0; this.seed = Math.floor(Math.random() * 1e6);
  }
  current() { return this.stations[this.idx]; }
  name() { return this.current().name; }
  next() { this.idx = (this.idx + 1) % this.stations.length; this.song = null; }
  start() { if (!this.song) this.newSong(); }
  newSong() {
    const st = this.current();
    if (!st.make) { this.song = null; return; }
    this.seed++;
    this.song = st.make(mulberry32(this.seed * 7919));
    this.step = 0; this.nextT = this.a.ctx.currentTime + 0.1;
  }
  update() {
    const a = this.a, ctx = a.ctx;
    if (!this.current().make) return;
    if (!this.song) this.newSong();
    const s = this.song;
    const stepDur = 60 / s.bpm / 4;
    if (this.nextT < ctx.currentTime - 0.5) this.nextT = ctx.currentTime + 0.05; // resync after pause
    while (this.nextT < ctx.currentTime + 0.15) {
      let t = this.nextT;
      if (s.swing && this.step % 2 === 1) t += stepDur * s.swing;
      s.play(new Voice(a), this.step, t, stepDur);
      this.nextT += stepDur;
      this.step++;
      if (this.step >= s.length) this.newSong();
    }
  }
}

class Voice {
  constructor(a) { this.a = a; this.ctx = a.ctx; this.dest = a.radioGain; }
  synth(t, freq, dur, o = {}) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    const vol = o.gain ?? 0.1, at = o.attack ?? 0.005, rel = o.release ?? 0.1;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + at);
    g.gain.setValueAtTime(vol, t + Math.max(at, dur - rel)); g.gain.linearRampToValueAtTime(0, t + dur + rel);
    let node = g;
    if (o.cutoff) {
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = o.q || 1;
      f.frequency.setValueAtTime(o.cutoff, t);
      if (o.cutoffEnd) f.frequency.exponentialRampToValueAtTime(o.cutoffEnd, t + dur);
      f.connect(g); node = f;
    }
    const oscs = o.detune ? [-o.detune, o.detune] : [0];
    for (const dt of oscs) {
      const osc = ctx.createOscillator(); osc.type = o.type || 'sawtooth';
      osc.frequency.setValueAtTime(freq, t); osc.detune.value = dt;
      if (o.glide) osc.frequency.exponentialRampToValueAtTime(o.glide, t + Math.min(dur, 0.12));
      osc.connect(node); osc.start(t); osc.stop(t + dur + rel + 0.05);
    }
    g.connect(this.dest);
    if (o.delay) { const s = ctx.createGain(); s.gain.value = o.delay; g.connect(s); s.connect(this.a.delaySend); }
    if (o.reverb) { const s = ctx.createGain(); s.gain.value = o.reverb; g.connect(s); s.connect(this.a.reverbSend); }
  }
  kick(t, v = 1) {
    const ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    g.gain.setValueAtTime(0.55 * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    o.connect(g); g.connect(this.dest); o.start(t); o.stop(t + 0.45);
  }
  snare(t, v = 1, rev = 0.3) {
    const ctx = this.ctx;
    const s = ctx.createBufferSource(); s.buffer = this.a.noise;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1900; f.Q.value = 0.7;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.28 * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    s.connect(f); f.connect(g); g.connect(this.dest);
    if (rev) { const r = ctx.createGain(); r.gain.value = rev; g.connect(r); r.connect(this.a.reverbSend); }
    s.start(t, Math.random()); s.stop(t + 0.25);
    const o = ctx.createOscillator(), og = ctx.createGain(); o.frequency.value = 190;
    og.gain.setValueAtTime(0.12 * v, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    o.connect(og); og.connect(this.dest); o.start(t); o.stop(t + 0.12);
  }
  hat(t, v = 1, open = false) {
    const ctx = this.ctx;
    const s = ctx.createBufferSource(); s.buffer = this.a.noise;
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7500;
    const g = ctx.createGain(); const d = open ? 0.22 : 0.04;
    g.gain.setValueAtTime(0.09 * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + d);
    s.connect(f); f.connect(g); g.connect(this.dest); s.start(t, Math.random()); s.stop(t + d + 0.02);
  }
}

function chordOf(scale, root, deg, notes = 3, oct = 0) {
  const out = [];
  for (let k = 0; k < notes; k++) {
    const d = deg + k * 2;
    out.push(root + scale[d % 7] + 12 * Math.floor(d / 7) + oct * 12);
  }
  return out;
}

function melodyPattern(r, scale, len, density) {
  const pat = [];
  let deg = 7 + Math.floor(r() * 4);
  for (let i = 0; i < len; i++) {
    if (r() < density) { deg += Math.floor(r() * 5) - 2; deg = Math.max(4, Math.min(13, deg)); pat.push({ deg, len: r() < 0.3 ? 2 : 1 }); }
    else pat.push(null);
  }
  return pat;
}
const degNote = (scale, root, deg) => root + scale[((deg % 7) + 7) % 7] + 12 * Math.floor(deg / 7);

function synthSong(r) {
  const scale = SCALES.minor, root = 45 + Math.floor(r() * 7);
  const progs = [[0, 5, 2, 6], [0, 3, 5, 4], [5, 3, 0, 4], [0, 6, 5, 6]];
  const prog = progs[Math.floor(r() * progs.length)];
  const mel = melodyPattern(r, scale, 32, 0.45);
  const arpOn = r() < 0.8;
  const bars = 32;
  return {
    bpm: 96 + Math.floor(r() * 16), length: bars * 16,
    play(v, step, t, sd) {
      const bar = Math.floor(step / 16), s = step % 16;
      const section = bar < 4 ? 'intro' : bar < 20 ? 'main' : bar < 24 ? 'break' : 'main';
      const deg = prog[bar % 4];
      const ch = chordOf(scale, root, deg, 3, 1);
      if (section !== 'break') { if (s % 4 === 0) v.kick(t, 0.9); if (s === 4 || s === 12) v.snare(t, 1, 0.6); }
      if (s % 2 === 0) v.hat(t, section === 'intro' ? 0.5 : 0.8, s === 14);
      if (s === 0) for (const n of ch) v.synth(t, midi(n + 12), sd * 16, { type: 'sawtooth', gain: 0.025, attack: 0.4, release: 0.6, cutoff: 1400, detune: 9, reverb: 0.4 });
      if (section !== 'intro' && s % 2 === 0) v.synth(t, midi(ch[0] - 12), sd * 1.6, { type: 'sawtooth', gain: 0.09, cutoff: 500, cutoffEnd: 180, q: 4 });
      if (arpOn && section !== 'intro') { const n = ch[s % 3] + 12 * (Math.floor(s / 3) % 2 + 1); v.synth(t, midi(n), sd * 0.9, { type: 'square', gain: 0.022, cutoff: 2600, delay: 0.5 }); }
      if (section === 'main' && bar >= 8) {
        const m = mel[(bar % 2) * 16 + s];
        if (m) v.synth(t, midi(degNote(scale, root, m.deg) + 12), sd * 2 * m.len, { type: 'triangle', gain: 0.07, attack: 0.02, release: 0.15, delay: 0.4, reverb: 0.3 });
      }
    },
  };
}

function dembowSong(r) {
  const scale = r() < 0.5 ? SCALES.minor : SCALES.dorian, root = 50 + Math.floor(r() * 6);
  const prog = [[0, 5, 2, 6], [0, 3, 4, 3], [0, 5, 3, 4]][Math.floor(r() * 3)];
  const mel = melodyPattern(r, scale, 32, 0.35);
  const bars = 32;
  return {
    bpm: 90 + Math.floor(r() * 8), length: bars * 16,
    play(v, step, t, sd) {
      const bar = Math.floor(step / 16), s = step % 16;
      const deg = prog[bar % 4];
      const ch = chordOf(scale, root, deg, 3, 0);
      // characteristic syncopated "boom - ch - boom - chick" groove
      if (s % 4 === 0) v.kick(t, 1);
      if (bar >= 2 && (s === 3 || s === 6 || s === 11 || s === 14)) v.snare(t, 0.85, 0.15);
      if (bar >= 1) v.hat(t, s % 2 ? 0.4 : 0.7);
      if (s === 0 || s === 6 || s === 8 || s === 14) v.synth(t, midi(ch[0] - 24), sd * 3, { type: 'sine', gain: 0.22, attack: 0.005, release: 0.15 });
      if (bar >= 4 && (s === 2 || s === 6 || s === 10 || s === 14)) for (const n of ch) v.synth(t, midi(n + 12), sd * 0.8, { type: 'square', gain: 0.018, cutoff: 3000, cutoffEnd: 900 });
      if (bar >= 8 && bar % 8 < 6) {
        const m = mel[(bar % 2) * 16 + s];
        if (m) v.synth(t, midi(degNote(scale, root, m.deg) + 12), sd * 1.5 * m.len, { type: 'triangle', gain: 0.06, attack: 0.01, release: 0.1, delay: 0.25 });
      }
    },
  };
}

function lofiSong(r) {
  const scale = SCALES.major, root = 53 + Math.floor(r() * 7);
  const prog = [[1, 4, 0, 5], [0, 5, 1, 4], [3, 2, 1, 4]][Math.floor(r() * 3)];
  const mel = melodyPattern(r, scale, 32, 0.25);
  const bars = 24;
  return {
    bpm: 72 + Math.floor(r() * 12), length: bars * 16, swing: 0.3,
    play(v, step, t, sd) {
      const bar = Math.floor(step / 16), s = step % 16;
      const deg = prog[bar % 4];
      const ch = chordOf(scale, root, deg, 4, 0);
      if (s === 0 || s === 10) v.kick(t, 0.6);
      if (s === 4 || s === 12) v.snare(t, 0.45, 0.35);
      if (s % 2 === 0) v.hat(t, 0.35);
      if (s === 0) ch.forEach((n, i) => v.synth(t + i * 0.012, midi(n), sd * 14, { type: 'sine', gain: 0.045, attack: 0.01, release: 0.5, reverb: 0.35 }));
      if (s === 0) ch.forEach((n) => v.synth(t, midi(n + 12), sd * 6, { type: 'triangle', gain: 0.012, attack: 0.01, release: 0.4 }));
      if (s === 0 || s === 7) v.synth(t, midi(ch[0] - 12), sd * 5, { type: 'sine', gain: 0.14, attack: 0.01, release: 0.2 });
      if (bar >= 4) {
        const m = mel[(bar % 2) * 16 + s];
        if (m) v.synth(t, midi(degNote(scale, root, m.deg) + 12), sd * 2.5 * m.len, { type: 'sine', gain: 0.05, attack: 0.01, release: 0.3, delay: 0.35, reverb: 0.3 });
      }
    },
  };
}
