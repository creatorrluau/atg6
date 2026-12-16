// HUD: radar minimap with GPS, full map with waypoints, status, wanted stars, messages, dialogue.
import { N, HALF, ROAD, CELL, ISLAND, PIER, WATER_LEVEL, roadPos } from './config.js';
import { WEAPONS } from './combat.js';
import { bfsPath } from './traffic.js';
import { formatMoney, clamp } from './util.js';

const $ = (id) => document.getElementById(id);
const MAP_MIN = -800, MAP_SIZE = 1600;

export class HUD {
  constructor(game) {
    this.game = game;
    this.el = {
      root: $('hud'), mini: $('minimap'), hp: $('hp-fill'), ar: $('ar-fill'), money: $('money'), clock: $('clock'),
      weapon: $('weapon-name'), ammo: $('ammo'), stars: $('stars'), help: $('help'), objective: $('objective'),
      dialogue: $('dialogue'), big: $('bigmsg'), bigT: $('bigmsg-title'), bigS: $('bigmsg-sub'), car: $('carhud'), speed: $('speed'),
      radio: $('radio'), area: $('area'), cross: $('crosshair'), timer: $('timer'), notif: $('notifs'), hurt: $('hurt'),
      fullmap: $('fullmap'), mapCanvas: $('mapcanvas'), progress: $('progress'), progFill: $('progress-fill'), progLabel: $('progress-label'),
      hit: $('hitmarker'), carname: $('carname'),
    };
    this.ctx = this.el.mini.getContext('2d');
    this.helpT = 0; this.bigT = 0; this.areaT = 0; this.lastArea = '';
    this.dialogueQ = []; this.dialogueT = 0;
    this.waypoint = null;
    this.route = null; this.routeT = 0;
    this.prerender();
    this.el.mapCanvas.addEventListener('click', (e) => this.onMapClick(e));
    this.el.mapCanvas.addEventListener('contextmenu', (e) => { e.preventDefault(); this.waypoint = null; this.drawFullMap(); });
    for (let i = 0; i < 5; i++) { const s = document.createElement('span'); s.textContent = '★'; this.el.stars.appendChild(s); }
    this.starEls = [...this.el.stars.children];
  }

  prerender() {
    const W = this.game.world;
    const c = document.createElement('canvas'); c.width = c.height = MAP_SIZE;
    const ctx = c.getContext('2d');
    // water
    ctx.fillStyle = '#16405a'; ctx.fillRect(0, 0, MAP_SIZE, MAP_SIZE);
    // land with beaches
    const img = ctx.getImageData(0, 0, MAP_SIZE, MAP_SIZE), d = img.data;
    for (let y = 0; y < MAP_SIZE; y += 1) for (let x = 0; x < MAP_SIZE; x += 1) {
      const wx = x + MAP_MIN, wz = y + MAP_MIN;
      const h = W.islandHeight(wx, wz);
      const i = (y * MAP_SIZE + x) * 4;
      if (h >= WATER_LEVEL) {
        const sand = h < -0.02 || wx > HALF + ROAD / 2 + 0.5;
        d[i] = sand ? 118 : 46; d[i + 1] = sand ? 108 : 66; d[i + 2] = sand ? 82 : 48; d[i + 3] = 255;
      } else if (h > WATER_LEVEL - 2.5) { d[i] = 26; d[i + 1] = 84; d[i + 2] = 110; d[i + 3] = 255; }
      else { d[i] = 22; d[i + 1] = 64; d[i + 2] = 90; d[i + 3] = 255; }
    }
    ctx.putImageData(img, 0, 0);
    const X = (x) => x - MAP_MIN, Z = (z) => z - MAP_MIN;
    // blocks
    for (let bi = 0; bi < N; bi++) for (let bj = 0; bj < N; bj++) {
      const b = W.blocks[bi][bj];
      ctx.fillStyle = b.type === 'park' ? '#2d5a33' : b.type === 'plaza' ? '#5a5040' : '#3b4046';
      ctx.fillRect(X(b.x0), Z(b.z0), b.x1 - b.x0, b.z1 - b.z0);
    }
    // buildings
    ctx.fillStyle = '#545b63';
    for (const b of W.buildings) ctx.fillRect(X(b.x0), Z(b.z0), b.x1 - b.x0, b.z1 - b.z0);
    // roads
    ctx.fillStyle = '#9aa1a8';
    for (let i = 0; i <= N; i++) {
      ctx.fillRect(X(roadPos(i) - ROAD / 2), Z(-HALF - ROAD / 2), ROAD, N * CELL + ROAD);
      ctx.fillRect(X(-HALF - ROAD / 2), Z(roadPos(i) - ROAD / 2), N * CELL + ROAD, ROAD);
    }
    // pier
    ctx.fillStyle = '#8a6a4a';
    ctx.fillRect(X(PIER.x0), Z(PIER.z0), PIER.x1 - PIER.x0, PIER.z1 - PIER.z0);
    ctx.fillRect(X(PIER.plat.x0), Z(PIER.plat.z0), PIER.plat.x1 - PIER.plat.x0, PIER.plat.z1 - PIER.plat.z0);
    this.mapImg = c;
  }

  // ---------------- messages ----------------
  help(text, dur = 2.5) { this.el.help.innerHTML = text; this.el.help.classList.add('show'); this.helpT = dur; }
  objective(html) { this.el.objective.innerHTML = html; this.el.objective.classList.toggle('show', !!html); }
  timer(t) {
    if (t == null) { this.el.timer.classList.remove('show'); return; }
    const s = Math.max(0, Math.ceil(t));
    this.el.timer.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    this.el.timer.classList.add('show');
    this.el.timer.classList.toggle('low', s <= 15);
  }
  bigMessage(title, sub, dur, kind = '') {
    this.el.bigT.textContent = title; this.el.bigS.textContent = sub || '';
    this.el.big.className = 'show ' + kind;
    this.bigT = dur;
  }
  dialogue(lines) { this.dialogueQ.push(...lines); if (this.dialogueT <= 0) this.nextLine(); }
  nextLine() {
    const l = this.dialogueQ.shift();
    if (!l) { this.el.dialogue.classList.remove('show'); this.dialogueT = 0; return; }
    this.el.dialogue.innerHTML = `<span class="who">${l[0]}:</span> ${l[1]}`;
    this.el.dialogue.classList.add('show');
    this.dialogueT = 1.5 + l[1].length * 0.045;
  }
  notify(text, color = '#fff') {
    const d = document.createElement('div');
    d.className = 'notif'; d.textContent = text; d.style.color = color;
    this.el.notif.appendChild(d);
    setTimeout(() => d.classList.add('out'), 2200);
    setTimeout(() => d.remove(), 2800);
  }
  progress(v, label) {
    if (v == null) { this.el.progress.classList.remove('show'); return; }
    this.el.progress.classList.add('show');
    this.el.progFill.style.width = clamp(v, 0, 1) * 100 + '%';
    this.el.progLabel.textContent = label || '';
  }
  hurt() { this.el.hurt.classList.remove('flash'); void this.el.hurt.offsetWidth; this.el.hurt.classList.add('flash'); }
  hitmarker(kill) { this.el.hit.className = 'show' + (kill ? ' kill' : ''); clearTimeout(this._hm); this._hm = setTimeout(() => (this.el.hit.className = ''), 120); }
  weaponChanged() { this.updateWeapon(); this.el.weapon.parentElement.classList.add('pop'); setTimeout(() => this.el.weapon.parentElement.classList.remove('pop'), 200); }
  starsChanged(up) { this.el.stars.classList.toggle('up', !!up); }
  carName(name) { this.el.carname.textContent = name; this.el.carname.classList.add('show'); clearTimeout(this._cn); this._cn = setTimeout(() => this.el.carname.classList.remove('show'), 2500); }
  radioName(name) { this.el.radio.textContent = name; this.el.radio.classList.add('show'); clearTimeout(this._rn); this._rn = setTimeout(() => this.el.radio.classList.remove('show'), 3000); }

  updateWeapon() {
    const P = this.game.player, W = WEAPONS[P.weapon], wd = P.weapons[P.weapon];
    this.el.weapon.textContent = W.name;
    this.el.ammo.textContent = W.melee ? (P.grenades ? `💣 ${P.grenades}` : '') : `${wd.clip} / ${wd.ammo}` + (P.grenades ? `  💣 ${P.grenades}` : '');
  }

  // ---------------- map ----------------
  toggleMap(show) {
    this.mapOpen = show;
    this.el.fullmap.classList.toggle('show', show);
    if (show) this.drawFullMap();
  }
  drawFullMap() {
    const cv = this.el.mapCanvas, ctx = cv.getContext('2d');
    const S = Math.min(innerWidth, innerHeight) * 0.86;
    cv.width = cv.height = S;
    const k = S / MAP_SIZE;
    ctx.drawImage(this.mapImg, 0, 0, S, S);
    const g = this.game, W = g.world;
    const P = (x, z) => [(x - MAP_MIN) * k, (z - MAP_MIN) * k];
    // district labels
    ctx.font = `bold ${Math.round(S / 70)}px Arial`; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(255,255,255,0.75)';
    const labels = [['Downtown Solano', 0, 0], ['Old Town', -270, -100], ['Coral Sands', 405, 120], ['Palmetto Heights', 220, -330], ['Vista Verde', 220, 300], ['Dockside', -320, 330], ['Solano Pier', 600, -40], ['Mangrove Point', -520, 0], ['Gulf of Solano', 700, 400]];
    for (const [t, x, z] of labels) { const [a, b] = P(x, z); ctx.fillText(t, a, b); }
    // places
    const icons = [['safehouse', '⌂', '#7dff6b'], ['hospital', '+', '#ff5a5a'], ['police', '★', '#5ea8ff'], ['gunshop', '🔫', '#ffb347'], ['paint', '🎨', '#ff5fc8']];
    for (const [k2, ic, col] of icons) { const p = W.places[k2]; const [a, b] = P(p.x, p.z); this.icon(ctx, a, b, ic, col, S / 60); }
    for (const b of g.missions.blips()) { const [a, c] = P(b.x, b.z); this.icon(ctx, a, c, b.label || '●', b.color, S / 55); }
    if (this.waypoint) { const [a, b] = P(this.waypoint.x, this.waypoint.z); this.icon(ctx, a, b, '⚑', '#c77dff', S / 50); }
    if (this.route) {
      ctx.strokeStyle = '#c77dff'; ctx.lineWidth = 3; ctx.beginPath();
      this.route.forEach((p, i) => { const [a, b] = P(p.x, p.z); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); });
      ctx.stroke();
    }
    const pp = g.player.vehicle ? g.player.vehicle.pos : g.player.pos;
    const [px, pz] = P(pp.x, pp.z);
    this.arrow(ctx, px, pz, g.player.heading, S / 70, '#fff');
  }
  onMapClick(e) {
    const r = this.el.mapCanvas.getBoundingClientRect();
    const k = MAP_SIZE / r.width;
    const x = (e.clientX - r.left) * k + MAP_MIN, z = (e.clientY - r.top) * k + MAP_MIN;
    this.waypoint = { x, z };
    this.routeT = 0;
    this.updateRoute(true);
    this.drawFullMap();
  }
  icon(ctx, x, y, text, color, size) {
    ctx.beginPath(); ctx.arc(x, y, size * 0.75, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.75)'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = color; ctx.stroke();
    ctx.fillStyle = color; ctx.font = `bold ${size}px Arial`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + 1);
  }
  arrow(ctx, x, y, heading, s, color) {
    // world heading → map: forward (sin h, cos h) maps to (x, y) directly
    ctx.save(); ctx.translate(x, y); ctx.rotate(-heading + Math.PI);
    ctx.beginPath(); ctx.moveTo(0, -s * 1.3); ctx.lineTo(s * 0.9, s); ctx.lineTo(0, s * 0.45); ctx.lineTo(-s * 0.9, s); ctx.closePath();
    ctx.fillStyle = color; ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.restore();
  }

  updateRoute(force) {
    const g = this.game;
    const mt = g.missions.routeTarget();
    const tgt = mt || this.waypoint;
    if (!tgt) { this.route = null; return; }
    const pp = g.player.vehicle ? g.player.vehicle.pos : g.player.pos;
    if (this.waypoint && !mt && Math.hypot(pp.x - this.waypoint.x, pp.z - this.waypoint.z) < 15) { this.waypoint = null; this.route = null; return; }
    if (!force && this.routeT > 0) return;
    this.routeT = 0.8;
    if (!g.world.inCity(tgt.x, tgt.z) && !g.world.inCity(pp.x, pp.z)) { this.route = [pp, tgt]; return; }
    const a = g.world.nearestNode(pp.x, pp.z), b = g.world.nearestNode(tgt.x, tgt.z);
    const path = bfsPath(a, b).map((n) => ({ x: roadPos(n.i), z: roadPos(n.j) }));
    // simplify straight runs
    const simp = [path[0]];
    for (let i = 1; i < path.length - 1; i++) {
      const p0 = simp[simp.length - 1], p1 = path[i], p2 = path[i + 1];
      if ((p0.x === p1.x && p1.x === p2.x) || (p0.z === p1.z && p1.z === p2.z)) continue;
      simp.push(p1);
    }
    if (path.length > 1) simp.push(path[path.length - 1]);
    this.route = [{ x: pp.x, z: pp.z }, ...simp, { x: tgt.x, z: tgt.z }];
  }

  drawMinimap() {
    const g = this.game, ctx = this.ctx, cv = this.el.mini;
    const S = cv.width, half = S / 2;
    const P = g.player, pp = P.vehicle ? P.vehicle.pos : P.pos;
    const sp = P.vehicle ? P.vehicle.speed : 0;
    const scale = (S / 220) * (P.vehicle ? clamp(1.25 - sp * 0.012, 0.6, 1.25) : 1.5);
    const rot = Math.PI + g.cam.yaw;
    ctx.save();
    ctx.clearRect(0, 0, S, S);
    ctx.beginPath(); ctx.arc(half, half, half - 2, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = '#16405a'; ctx.fillRect(0, 0, S, S);
    ctx.translate(half, half);
    ctx.rotate(rot);
    ctx.scale(scale, scale);
    ctx.translate(-(pp.x - MAP_MIN), -(pp.z - MAP_MIN));
    ctx.drawImage(this.mapImg, 0, 0);
    if (this.route) {
      ctx.strokeStyle = '#c77dff'; ctx.lineWidth = 5 / scale * 1.4; ctx.lineJoin = 'round'; ctx.beginPath();
      this.route.forEach((p, i) => { const a = p.x - MAP_MIN, b = p.z - MAP_MIN; i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); });
      ctx.stroke();
    }
    // wanted search circle
    if (g.police.stars > 0 && g.police.unseenT > 1) {
      const ls = g.police.lastSeen;
      ctx.beginPath(); ctx.arc(ls.x - MAP_MIN, ls.z - MAP_MIN, 120 + g.police.stars * 25, 0, Math.PI * 2);
      ctx.fillStyle = Math.floor(g.time * 3) % 2 ? 'rgba(255,40,40,0.07)' : 'rgba(60,90,255,0.07)'; ctx.fill();
    }
    ctx.restore();
    // blips (screen space)
    const toScreen = (x, z) => {
      const dx = (x - pp.x) * scale, dz = (z - pp.z) * scale;
      const c = Math.cos(rot), s = Math.sin(rot);
      return [half + dx * c - dz * s, half + dx * s + dz * c];
    };
    const blip = (x, z, color, label, clampEdge, size = 7) => {
      let [sx, sy] = toScreen(x, z);
      const dx = sx - half, dy = sy - half, d = Math.hypot(dx, dy), max = half - 10;
      if (d > max) { if (!clampEdge) return; sx = half + (dx / d) * max; sy = half + (dy / d) * max; }
      ctx.beginPath(); ctx.arc(sx, sy, size, 0, Math.PI * 2);
      ctx.fillStyle = color; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#000'; ctx.stroke();
      if (label) { ctx.fillStyle = '#000'; ctx.font = `bold ${size * 1.3}px Arial`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, sx, sy + 1); }
    };
    const pl = g.world.places;
    blip(pl.safehouse.x, pl.safehouse.z, '#7dff6b', '⌂', true, 8);
    blip(pl.gunshop.x, pl.gunshop.z, '#ffb347', 'G', false, 7);
    blip(pl.paint.x, pl.paint.z, '#ff5fc8', 'P', false, 7);
    blip(pl.hospital.x, pl.hospital.z, '#ff5a5a', '+', false, 7);
    for (const v of g.vehicles) if (v.police && v.driver) blip(v.pos.x, v.pos.z, Math.floor(g.time * 4) % 2 ? '#ff3030' : '#3060ff', '', false, 5);
    for (const p of g.peds.list) if (!p.dead && (p.kind === 'cop' && g.police.stars > 0 || p.hostile && p.kind === 'gang')) blip(p.pos.x, p.pos.z, p.kind === 'cop' ? '#5ea8ff' : '#ff4040', '', false, 4);
    if (g.police.heli && !g.police.heli.dead) blip(g.police.heli.pos.x, g.police.heli.pos.z, '#ffffff', 'H', false, 6);
    if (this.waypoint) blip(this.waypoint.x, this.waypoint.z, '#c77dff', '⚑', true, 8);
    for (const b of g.missions.blips()) blip(b.x, b.z, b.color, b.label, !b.small, b.small ? 4 : b.big ? 9 : 8);
    // player arrow
    this.arrow(ctx, half, half, P.heading - g.cam.yaw + Math.PI, 7, '#fff');
    // north marker
    const [nx, ny] = toScreen(pp.x, pp.z - 10000);
    const ndx = nx - half, ndy = ny - half, nd = Math.hypot(ndx, ndy);
    const mx = half + (ndx / nd) * (half - 12), my = half + (ndy / nd) * (half - 12);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('N', mx, my);
  }

  update(dt) {
    const g = this.game, P = g.player;
    if (this.helpT > 0) { this.helpT -= dt; if (this.helpT <= 0) this.el.help.classList.remove('show'); }
    if (this.bigT > 0) { this.bigT -= dt; if (this.bigT <= 0) this.el.big.classList.remove('show'); }
    if (this.dialogueT > 0) { this.dialogueT -= dt; if (this.dialogueT <= 0) this.nextLine(); }
    this.routeT -= dt;
    this.updateRoute(false);
    this.el.hp.style.width = clamp(P.health / P.maxHealth, 0, 1) * 100 + '%';
    this.el.hp.classList.toggle('low', P.health < 30);
    this.el.ar.style.width = clamp(P.armor / 100, 0, 1) * 100 + '%';
    this.el.money.textContent = formatMoney(P.money);
    this.el.clock.textContent = g.env.timeString();
    this.updateWeapon();
    const stars = g.police.stars, flashing = stars > 0 && g.police.unseenT > 1.5;
    this.starEls.forEach((s, i) => { s.className = i < stars ? (flashing && Math.floor(g.time * 4) % 2 ? 'on dim' : 'on') : ''; });
    // crosshair
    const showCross = !P.dead && P.aiming && (P.weapon !== 'fist' || P.vehicle);
    this.el.cross.classList.toggle('show', showCross);
    // car hud
    if (P.vehicle) {
      this.el.car.classList.add('show');
      const kmh = Math.round(Math.abs(P.vehicle.forwardSpeed) * 3.6);
      this.el.speed.innerHTML = `${kmh}<small>km/h</small>`;
      const hp = clamp(P.vehicle.health / 1000, 0, 1);
      this.el.car.style.setProperty('--dmg', hp);
    } else this.el.car.classList.remove('show');
    // area name
    const pp = P.vehicle ? P.vehicle.pos : P.pos;
    const area = g.world.district(pp.x, pp.z);
    if (area !== this.lastArea) { this.lastArea = area; this.el.area.textContent = area; this.el.area.classList.add('show'); this.areaT = 3.5; }
    if (this.areaT > 0) { this.areaT -= dt; if (this.areaT <= 0) this.el.area.classList.remove('show'); }
    this.drawMinimap();
    if (this.mapOpen) { this._mt = (this._mt || 0) - dt; if (this._mt <= 0) { this._mt = 0.5; this.drawFullMap(); } }
  }
}
