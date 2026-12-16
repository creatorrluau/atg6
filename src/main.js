// Solano Heat — an original open-world crime game set in the fictional coastal city of Port Solano.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { QUALITY } from './config.js';
import { Input } from './input.js';
import { World } from './world.js';
import { Environment } from './environment.js';
import { Effects } from './particles.js';
import { Player } from './player.js';
import { CameraRig } from './camera.js';
import { Vehicle, collideVehicleWorld, collideVehicles } from './vehicle.js';
import { TrafficManager } from './traffic.js';
import { PedManager } from './peds.js';
import { Combat, Pickups, WEAPONS } from './combat.js';
import { Police } from './police.js';
import { Missions } from './missions.js';
import { HUD } from './hud.js';
import { AudioSys } from './audio.js';
import { formatMoney } from './util.js';

const SAVE_KEY = 'solano-heat-save-v1';
const SETTINGS_KEY = 'solano-heat-settings-v1';
const $ = (id) => document.getElementById(id);

const game = {
  state: 'loading',
  time: 0,
  camDir: new THREE.Vector3(0, 0, 1),
  vehicles: [],
  freezeControls: false,
  godMode: false,
};
window.game = game; // handy for debugging from the console

function loadSettings() {
  const def = { quality: 'medium', sensitivity: 1, invertY: false, master: 0.8, music: 0.6, sfx: 0.9 };
  try { return { ...def, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; } catch { return def; }
}
function saveSettings() { localStorage.setItem(SETTINGS_KEY, JSON.stringify(game.settings)); }

function setLoading(p, text) {
  $('load-fill').style.width = Math.round(p * 100) + '%';
  $('load-text').textContent = text;
  return new Promise((r) => setTimeout(r, 16));
}

async function init() {
  game.settings = loadSettings();
  const params = new URLSearchParams(location.search);
  if (params.get('q') && QUALITY[params.get('q')]) game.settings.quality = params.get('q');
  game.quality = QUALITY[game.settings.quality];
  const canvas = $('game');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: game.quality.antialias, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, game.quality.pixelRatio));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.55;
  renderer.shadowMap.enabled = game.quality.shadows > 0;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  game.renderer = renderer;
  const scene = new THREE.Scene();
  game.scene = scene;
  const camera = new THREE.PerspectiveCamera(66, innerWidth / innerHeight, 0.1, game.quality.far);
  game.camera = camera;

  game.input = new Input(canvas);
  if (params.has('debug')) game.input.allowUnlocked = true;

  await setLoading(0.1, 'Pouring concrete...');
  game.world = new World(scene);
  game.world.build(renderer.capabilities.getMaxAnisotropy());
  await setLoading(0.5, 'Painting the sky...');
  game.env = new Environment(game);
  game.effects = new Effects(scene, renderer);
  game.effects.resize(innerHeight);
  await setLoading(0.65, 'Waking up the locals...');
  game.combat = new Combat(game);
  game.pickups = new Pickups(game);
  game.player = new Player(game);
  game.cam = new CameraRig(game);
  game.peds = new PedManager(game);
  game.traffic = new TrafficManager(game);
  game.police = new Police(game);
  game.audio = new AudioSys(game);
  game.hud = new HUD(game);
  game.missions = new Missions(game);
  game.pickups.placeStatic();

  // player headlights: one fixed spotlight that follows the player's car
  game.headlight = new THREE.SpotLight(0xfff2d8, 0, 70, 0.55, 0.45, 1.4);
  scene.add(game.headlight, game.headlight.target);

  // post-processing
  game.composer = new EffectComposer(renderer);
  game.composer.addPass(new RenderPass(scene, camera));
  if (game.quality.bloom) {
    game.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.45, 0.6, 0.86);
    game.composer.addPass(game.bloom);
  }
  game.composer.addPass(new OutputPass());

  await setLoading(0.8, 'Fueling cars...');
  spawnPlayerAtStart();
  // warm the world: a few traffic cars and pedestrians right away
  for (let i = 0; i < 30; i++) { game.traffic.timer = 0; game.traffic.update(0.4); game.peds.timer = 0; game.peds.update(0.01); }
  // compile shaders up front to avoid hitches
  game.env.update(0.016, game.player.pos);
  game.cam.update(0.016);
  renderer.compile(scene, camera);
  await setLoading(1, 'Ready');

  addEventListener('resize', onResize);
  setupMenus();
  $('loading').classList.add('hidden');
  $('menu').classList.remove('hidden');
  game.state = 'menu';
  game.input.onLockChange = (locked) => {
    if (!locked && game.state === 'play' && !game.input.allowUnlocked && !game.hud.mapOpen && !game.shopOpen) pause(true);
  };
  if (params.has('autostart')) startGame(params.has('new'));
  requestAnimationFrame(loop);
}

function spawnPlayerAtStart() {
  const p = game.world.places.safehouse;
  game.player.pos.set(p.x, game.world.getGround(p.x, p.z), p.z + 1.2);
  game.player.heading = Math.PI;
  game.cam.yaw = Math.PI;
  // a car waiting outside the safehouse
  const b = game.world.blocks[p.bi][p.bj];
  const car = new Vehicle(game, 'muscle', b.cx - 8, b.z1 + 6.7, Math.PI / 2, { color: '#ff2e88' });
  game.vehicles.push(car);
  car.parked = true; car.owned = true; car.persistent = true;
}

function onResize() {
  game.renderer.setSize(innerWidth, innerHeight);
  game.composer.setSize(innerWidth, innerHeight);
  game.camera.aspect = innerWidth / innerHeight;
  game.camera.updateProjectionMatrix();
  game.effects.resize(innerHeight);
  if (game.hud.mapOpen) game.hud.drawFullMap();
}

// ------------------------------------------------------------------ save / load
game.save = function () {
  const P = game.player;
  const data = { money: P.money, weapons: P.weapons, grenades: P.grenades, armor: P.armor, mission: game.missions.index, hours: game.env.hours, day: game.env.day, stats: game.stats };
  localStorage.setItem(SAVE_KEY, JSON.stringify(data));
};
function loadSave() {
  try {
    const d = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    if (!d) return false;
    const P = game.player;
    P.money = d.money; P.weapons = d.weapons; P.grenades = d.grenades || 0; P.armor = d.armor || 0;
    game.missions.index = d.mission || 0;
    game.env.hours = d.hours ?? 17.5; game.env.day = d.day || 1;
    game.stats = d.stats || game.stats;
    P.setWeapon(P.weapons.pistol ? 'pistol' : 'fist');
    return true;
  } catch { return false; }
}

// ------------------------------------------------------------------ menus
function setupMenus() {
  const hasSave = !!localStorage.getItem(SAVE_KEY);
  $('btn-continue').style.display = hasSave ? '' : 'none';
  $('btn-new').onclick = () => startGame(true);
  $('btn-continue').onclick = () => startGame(false);
  $('btn-resume').onclick = () => resume();
  $('btn-save').onclick = () => { game.save(); game.hud.notify('Game saved', '#7dff6b'); $('btn-save').textContent = 'Saved ✓'; setTimeout(() => ($('btn-save').textContent = 'Save game'), 1500); };
  $('btn-quit').onclick = () => location.reload();
  for (const b of document.querySelectorAll('[data-open]')) b.onclick = () => openPanel(b.dataset.open);
  for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => closePanels();
  // settings
  const s = game.settings;
  const q = $('set-quality'); q.value = s.quality;
  q.onchange = () => { s.quality = q.value; saveSettings(); $('quality-note').textContent = 'Reload the page to apply quality changes.'; };
  const bind = (id, key, fmt = (v) => v) => { const el = $(id); el.value = s[key]; el.oninput = () => { s[key] = fmt(parseFloat(el.value)); saveSettings(); applyVolumes(); }; };
  bind('set-sens', 'sensitivity'); bind('set-master', 'master'); bind('set-music', 'music'); bind('set-sfx', 'sfx');
  const inv = $('set-invert'); inv.checked = s.invertY; inv.onchange = () => { s.invertY = inv.checked; saveSettings(); };
  $('game').addEventListener('click', () => { if (game.state === 'play' && !game.input.locked) game.input.lock(); });
  addEventListener('keydown', (e) => {
    if (game.state === 'play' && (e.code === 'Escape' || e.code === 'KeyP')) {
      if (game.hud.mapOpen) { game.hud.toggleMap(false); game.input.lock(); return; }
      if (game.shopOpen) { closeShop(); return; }
      if (e.code === 'KeyP') pause(true);
    } else if (game.state === 'paused' && e.code === 'KeyP') resume();
  });
}
function openPanel(id) { for (const p of document.querySelectorAll('.panel')) p.classList.add('hidden'); $(id).classList.remove('hidden'); }
function closePanels() { for (const p of document.querySelectorAll('.panel')) p.classList.add('hidden'); }
function applyVolumes() { const s = game.settings; game.audio.setVolumes(s.master, s.music, s.sfx); }

function startGame(fresh) {
  game.stats = { kills: 0, copsKilled: 0, carsStolen: 0, deaths: 0, arrests: 0 };
  if (fresh) { localStorage.removeItem(SAVE_KEY); game.player.give('pistol', 36); game.player.setWeapon('fist'); }
  else loadSave();
  game.audio.init();
  applyVolumes();
  $('menu').classList.add('hidden');
  $('hud').classList.remove('hidden');
  game.state = 'play';
  game.input.lock();
  game.hud.bigMessage('PORT SOLANO', 'Welcome home, Dani.', 3.5, 'mission');
  setTimeout(() => game.hud.help('<b>WASD</b> move · <b>Mouse</b> look · <b>Shift</b> sprint · <b>F</b> enter car · <b>M</b> map · <b>Esc</b> pause', 8), 3500);
}

function pause(on) {
  if (on) {
    game.state = 'paused';
    $('pause').classList.remove('hidden');
    closePanels();
    const P = game.player;
    $('pause-stats').innerHTML = `${formatMoney(P.money)} · Day ${game.env.day}, ${game.env.timeString()} · Story ${game.missions.index}/${game.missions.defs.length}`;
    game.input.unlock();
    if (game.audio.ctx) game.audio.ctx.suspend();
  }
}
function resume() {
  $('pause').classList.add('hidden');
  game.state = 'play';
  game.input.lock();
  if (game.audio.ctx) game.audio.ctx.resume();
}

// ------------------------------------------------------------------ shops & places
const SHOP_ITEMS = [
  { id: 'pistol', label: 'P9 Pistol', weapon: 'pistol' },
  { id: 'smg', label: 'Viper SMG', weapon: 'smg' },
  { id: 'shotgun', label: 'Pump Shotgun', weapon: 'shotgun' },
  { id: 'rifle', label: 'Carbine Rifle', weapon: 'rifle' },
  { id: 'grenade', label: 'Grenades x3', price: 600 },
  { id: 'armor', label: 'Body Armor', price: 500 },
];
function openShop() {
  game.shopOpen = true;
  game.input.unlock();
  const P = game.player;
  const list = $('shop-list');
  list.innerHTML = '';
  for (const it of SHOP_ITEMS) {
    const owned = it.weapon && P.weapons[it.weapon] && P.weapons[it.weapon].owned;
    const price = it.weapon ? (owned ? WEAPONS[it.weapon].ammoPrice : WEAPONS[it.weapon].price) : it.price;
    const label = it.weapon && owned ? `${it.label} ammo (+${WEAPONS[it.weapon].ammoPack})` : it.label;
    const b = document.createElement('button');
    b.className = 'shop-item';
    b.innerHTML = `<span>${label}</span><b>${formatMoney(price)}</b>`;
    b.disabled = P.money < price;
    b.onclick = () => {
      if (P.money < price) return;
      P.money -= price;
      if (it.weapon) { P.give(it.weapon, owned ? WEAPONS[it.weapon].ammoPack : WEAPONS[it.weapon].mag * 3); if (!owned) P.setWeapon(it.weapon); }
      else if (it.id === 'grenade') P.grenades += 3;
      else if (it.id === 'armor') P.armor = 100;
      game.audio.pickup();
      openShop();
    };
    list.appendChild(b);
  }
  $('shop-money').textContent = formatMoney(P.money);
  $('shop').classList.remove('hidden');
}
function closeShop() { game.shopOpen = false; $('shop').classList.add('hidden'); game.input.lock(); }
$('shop-close').onclick = closeShop;

function updatePlaces(dt) {
  const P = game.player, pl = game.world.places, hud = game.hud, inp = game.input;
  if (P.dead) return;
  const pos = P.vehicle ? P.vehicle.pos : P.pos;
  const near = (p, r) => Math.hypot(pos.x - p.x, pos.z - p.z) < r;
  if (!P.vehicle && near(pl.gunshop, 2.2)) {
    hud.help('Press <b>E</b> to shop at Iron Pelican Arms', 0.3);
    if (inp.hit('KeyE')) openShop();
  }
  if (!P.vehicle && near(pl.safehouse, 2.2) && !game.missions.active) {
    hud.help('Press <b>E</b> to save · <b>T</b> to sleep 6 hours', 0.3);
    if (inp.hit('KeyE')) { game.save(); hud.notify('Game saved', '#7dff6b'); }
    if (inp.hit('KeyT') && game.police.stars === 0) { game.env.hours = (game.env.hours + 6) % 24; P.health = P.maxHealth; game.save(); hud.bigMessage('6 HOURS LATER', game.env.timeString(), 2, 'mission'); }
  }
  if (P.vehicle && near(pl.paint, 6)) {
    const cost = 250;
    hud.help(`Fresh Coat spray shop — <b>E</b> to respray (${formatMoney(cost)}). Clears your wanted level.`, 0.3);
    if (inp.hit('KeyE') && P.money >= cost && !P.vehicle.isPolice) {
      P.money -= cost;
      const cols = ['#ff2e88', '#18c2c2', '#ffd400', '#1d3557', '#f2f2f2', '#151515', '#7a2cff', '#2ad17a', '#c0001a'];
      const v = P.vehicle;
      v.color = cols[Math.floor(Math.random() * cols.length)];
      v.paint = new THREE.MeshPhysicalMaterial({ color: v.color, metalness: 0.55, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.08 });
      v.bodyMesh.material = v.paint;
      v.health = 1000; v.burnT = 0;
      if (game.police.stars) game.police.clear();
      hud.bigMessage('RESPRAYED', 'Looking fresh. The cops lost your description.', 2.5, 'mission');
      game.audio.pickup();
    }
  }
  // enter-vehicle prompt
  if (!P.vehicle) {
    const v = P.nearestEnterable();
    if (v && !hud.el.help.classList.contains('show')) hud.help(`Press <b>F</b> to ${v.driver === 'ai' ? 'carjack' : 'enter'} the ${v.def.name}`, 0.2);
  }
}

// ------------------------------------------------------------------ game events
game.onPlayerDeath = () => {
  if (game.player.dead) return;
  game.player.dead = true;
  if (game.player.vehicle) game.player.exitVehicle();
  game.player.dead = true;
  game.stats.deaths++;
  game.missions.onPlayerDown('death');
  game.hud.bigMessage('FLATLINED', 'You will wake up at Solano General.', 4, 'dead');
  game.audio.jingle('dead');
  game.slowmo = 1;
  setTimeout(() => respawn('hospital'), 4500);
};
game.onArrested = () => {
  if (game.player.dead) return;
  game.player.dead = true;
  game.stats.arrests++;
  game.missions.onPlayerDown('arrest');
  game.hud.bigMessage('ARRESTED', 'Bail posted. Your guns were confiscated.', 4, 'dead');
  game.audio.jingle('fail');
  setTimeout(() => respawn('police'), 4000);
};
function respawn(where) {
  const P = game.player, p = game.world.places[where];
  P.dead = false; P.health = P.maxHealth; P.knock = null; P.vel.set(0, 0, 0);
  P.h.deadT = 0; P.h.root.rotation.x = 0; P.h.root.visible = true;
  const fee = Math.min(P.money, where === 'hospital' ? 500 : 800);
  P.money -= fee;
  if (where === 'police') { for (const k in P.weapons) if (k !== 'fist') delete P.weapons[k]; P.grenades = 0; P.setWeapon('fist'); }
  P.armor = 0;
  P.pos.set(p.x, game.world.getGround(p.x, p.z), p.z);
  P.heading = p.h;
  game.cam.yaw = p.h;
  game.police.clear();
  for (const ped of [...game.peds.list]) if (ped.kind === 'cop') game.peds.remove(ped);
  game.slowmo = 0;
  game.hud.notify(`-${formatMoney(fee)} ${where === 'hospital' ? 'hospital bill' : 'bail'}`, '#ff6b6b');
}
game.onPedKilled = (ped) => {
  game.stats.kills++;
  if (ped.kind === 'cop') { game.stats.copsKilled++; game.police.crime('killCop', ped.pos); }
  else if (ped.kind === 'civ') game.police.crime('kill', ped.pos);
  game.peds.alertAll(ped.pos, 40, 2);
};
game.onPedHitByPlayerCar = (ped) => { if (!ped.dead) game.police.crime('runover', ped.pos); };
game.onPlayerCarHit = (other, imp) => { if (other.isPolice && other.driver) game.police.crime('assaultCop', other.pos); };

// ------------------------------------------------------------------ main loop
let last = performance.now();
const fpsSamples = [];
function loop(now) {
  requestAnimationFrame(loop);
  let dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  fpsSamples.push(dt); if (fpsSamples.length > 60) fpsSamples.shift();
  if (game.state === 'menu') {
    // slow orbit over the city behind the title screen
    game.time += dt;
    const t = game.time * 0.05;
    game.camera.position.set(Math.cos(t) * 260, 120, Math.sin(t) * 260 + 40);
    game.camera.lookAt(80, 20, 0);
    game.env.update(dt, new THREE.Vector3(0, 0, 0));
    game.world.update(dt, game.time, game.env.night, game.env.rain);
    game.composer.render();
    return;
  }
  if (game.state !== 'play') { game.input.endFrame(); return; }
  if (game.slowmo) dt *= 0.35;
  game.time += dt;
  step(dt);
  game.composer.render();
  game.input.endFrame();
}

function step(dt) {
  const inp = game.input, P = game.player;
  if (inp.hit('KeyM')) { const open = !game.hud.mapOpen; game.hud.toggleMap(open); if (open) game.input.unlock(); else game.input.lock(); }
  if (game.hud.mapOpen || game.shopOpen) { game.hud.update(dt); return; }

  P.update(dt);
  // vehicles
  for (const v of game.vehicles) if (v.ai) v.ai.update(dt);
  const sub = 2, sdt = dt / sub;
  for (let s = 0; s < sub; s++) {
    for (const v of game.vehicles) { if (v.parked && v.speed < 0.01 && !v.burnT) continue; v.update(sdt); collideVehicleWorld(v, game); }
    for (let i = 0; i < game.vehicles.length; i++) for (let j = i + 1; j < game.vehicles.length; j++) collideVehicles(game.vehicles[i], game.vehicles[j], game);
  }
  game.traffic.update(dt);
  game.peds.update(dt);
  game.combat.update(dt);
  game.police.update(dt);
  game.missions.update(dt);
  game.pickups.update(dt);
  updatePlaces(dt);
  checkStunts(dt);

  // world & camera
  game.cam.update(dt);
  const focus = P.vehicle ? P.vehicle.pos : P.pos;
  game.env.update(dt, focus);
  game.world.update(dt, game.time, game.env.night, game.env.rain);
  game.effects.update(dt);
  if (game.bloom) game.bloom.strength = 0.28 + game.env.night * 0.22;
  // headlights
  const hv = P.vehicle;
  if (hv && hv.lightsOn) {
    const s = Math.sin(hv.heading), c = Math.cos(hv.heading);
    game.headlight.position.set(hv.pos.x + s * (hv.def.L / 2), hv.pos.y + 0.8, hv.pos.z + c * (hv.def.L / 2));
    game.headlight.target.position.set(hv.pos.x + s * 25, hv.pos.y, hv.pos.z + c * 25);
    game.headlight.intensity = 220;
  } else game.headlight.intensity = 0;
  game.audio.update(dt);
  game.hud.update(dt);
}

function checkStunts(dt) {
  const v = game.player.vehicle;
  if (!v) return;
  if (!v.grounded) {
    if (!game.stunt) game.stunt = { start: v.pos.clone(), t: 0 };
    game.stunt.t += dt;
  } else if (game.stunt) {
    const s = game.stunt; game.stunt = null;
    const dist = Math.hypot(v.pos.x - s.start.x, v.pos.z - s.start.z);
    if (s.t > 1.1 && dist > 22 && !v.destroyed) {
      const reward = Math.round(dist * 10);
      game.player.money += reward;
      game.hud.bigMessage('STUNT BONUS', `${Math.round(dist)} m · ${s.t.toFixed(1)} s airtime · ${formatMoney(reward)}`, 2.5, 'pass');
      game.audio.jingle('pass');
    }
  }
}

init().catch((e) => {
  console.error(e);
  $('load-text').textContent = 'Failed to start: ' + e.message;
});
