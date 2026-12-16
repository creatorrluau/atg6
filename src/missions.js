// Original story missions for Solano Heat. Protagonist: Dani Cruz, back in Port Solano after six years away.
import * as THREE from 'three';
import { roadPos, PIER, ISLAND } from './config.js';
import { Vehicle } from './vehicle.js';
import { DriverAI } from './traffic.js';
import { formatMoney } from './util.js';

function makeMarker(scene, color = 0xffd23f, r = 1.3, h = 1.8) {
  const g = new THREE.Group();
  const c = new THREE.Color(color);
  const cyl = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 32, 1, true), new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(1.6), transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
  cyl.position.y = h / 2;
  const ring = new THREE.Mesh(new THREE.RingGeometry(r * 0.85, r, 32), new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(2), transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.06;
  const chev = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.6, 4), new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(2) }));
  chev.rotation.x = Math.PI; chev.position.y = h + 1.2;
  g.add(cyl, ring, chev);
  g.userData.chev = chev;
  scene.add(g);
  return g;
}

function makeGate(scene, color = 0x3ff2ff) {
  const g = new THREE.Group();
  const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2), transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(6, 0.25, 8, 40), m);
  ring.position.y = 5;
  g.add(ring);
  scene.add(g);
  return g;
}

export class Missions {
  constructor(game) {
    this.game = game;
    this.index = 0;
    this.active = null;
    this.startMarker = null;
    this.cooldown = 0;
    this.defs = buildDefs(game);
  }

  get next() { return this.defs[this.index] || null; }

  blips() {
    const out = [];
    if (this.active) { for (const b of this.active.blips || []) out.push(b); }
    else if (this.next) { const p = this.next.at(); out.push({ x: p.x, z: p.z, color: '#ffd23f', label: this.next.giver[0], big: true }); }
    return out;
  }

  routeTarget() {
    if (this.active) { const r = (this.active.blips || []).find((b) => b.route); return r || null; }
    return null;
  }

  update(dt) {
    const g = this.game, P = g.player;
    this.cooldown -= dt;
    if (!this.active) {
      const n = this.next;
      if (!n) { if (this.startMarker) { g.scene.remove(this.startMarker); this.startMarker = null; } return; }
      const p = n.at();
      if (!this.startMarker) { this.startMarker = makeMarker(g.scene); }
      this.startMarker.position.set(p.x, g.world.getGround(p.x, p.z), p.z);
      this.startMarker.userData.chev.position.y = 3 + Math.sin(g.time * 3) * 0.2;
      this.startMarker.userData.chev.rotation.y += dt * 2;
      const d = Math.hypot(P.pos.x - p.x, P.pos.z - p.z);
      if (d < 1.6 && !P.vehicle && !P.dead && this.cooldown <= 0 && g.state === 'play') {
        if (g.police.stars > 0) { g.hud.help('Lose the cops before starting a mission.'); return; }
        this.begin(n);
      } else if (d < 25 && !P.vehicle) g.hud.help(`Mission: ${n.title} — step into the yellow marker.`, 0.2);
      return;
    }
    const m = this.active;
    m.t += dt;
    if (m.timer != null) {
      m.timer -= dt;
      g.hud.timer(m.timer);
      if (m.timer <= 0) { this.fail('You ran out of time.'); return; }
    }
    for (const mk of m.markers) { mk.userData.chev && (mk.userData.chev.rotation.y += dt * 2); }
    const r = m.def.update(m, dt);
    if (r === 'pass') this.pass();
    else if (typeof r === 'string' && r.startsWith('fail:')) this.fail(r.slice(5));
  }

  begin(def) {
    const g = this.game;
    if (this.startMarker) { g.scene.remove(this.startMarker); this.startMarker = null; }
    const m = { def, t: 0, step: 0, timer: null, blips: [], markers: [], peds: [], vehicles: [], data: {} };
    m.marker = (x, z, color, r, h) => { const mk = makeMarker(g.scene, color, r, h); mk.position.set(x, g.world.getGround(x, z), z); m.markers.push(mk); return mk; };
    m.gate = (x, z) => { const mk = makeGate(g.scene); mk.position.set(x, g.world.getGround(x, z), z); m.markers.push(mk); return mk; };
    m.clearMarkers = () => { for (const mk of m.markers) g.scene.remove(mk); m.markers = []; };
    m.objective = (t) => g.hud.objective(t);
    m.say = (lines) => { g.hud.dialogueQ = []; g.hud.dialogueT = 0; g.hud.dialogue(lines); };
    this.active = m;
    g.hud.bigMessage(def.title.toUpperCase(), def.giver === 'Dani' ? 'A new job' : 'Mission for ' + def.giver, 3, 'mission');
    g.audio && g.audio.jingle('start');
    def.start(m);
  }

  cleanup() {
    const g = this.game, m = this.active;
    if (!m) return;
    m.clearMarkers();
    for (const p of m.peds) p.mission = null;
    for (const v of m.vehicles) { v.mission = null; if (v.ai && v.ai.mode === 'race') { v.ai.mode = 'traffic'; v.ai.wps = []; const n = g.world.nearestNode(v.pos.x, v.pos.z); v.ai.to = n; v.ai.dir = [1, 0]; } }
    m.def.cleanup && m.def.cleanup(m);
    g.hud.objective('');
    g.hud.timer(null);
    g.freezeControls = false;
    this.active = null;
    this.cooldown = 4;
  }

  pass() {
    const g = this.game, def = this.active.def;
    this.cleanup();
    g.player.money += def.reward;
    g.hud.bigMessage('MISSION PASSED', formatMoney(def.reward), 4, 'pass');
    g.audio && g.audio.jingle('pass');
    this.index++;
    g.save();
    if (!this.next) setTimeout(() => g.hud.bigMessage('PORT SOLANO IS YOURS', 'Story complete — keep exploring, the city never sleeps.', 6, 'mission'), 5000);
  }

  fail(reason) {
    const g = this.game;
    if (!this.active) return;
    this.cleanup();
    g.hud.bigMessage('MISSION FAILED', reason, 4, 'fail');
    g.audio && g.audio.jingle('fail');
  }

  onPlayerDown(kind) { if (this.active) this.fail(kind === 'arrest' ? 'You were arrested.' : 'You were flatlined.'); }
}

function buildDefs(game) {
  const W = game.world, pl = W.places;
  const node = (i, j) => ({ x: roadPos(i), z: roadPos(j) });
  return [
    // ------------------------------------------------------------ 1
    {
      id: 'fresh', title: 'Fresh Start', giver: 'Marco', reward: 1500,
      at: () => pl.garage,
      start(m) {
        const b = W.blocks[8][8];
        const car = new Vehicle(game, 'sports', b.x1 + 6.7, b.cz + 10, Math.PI, { color: '#18c2c2' });
        car.mission = true; m.vehicles.push(car); game.vehicles.push(car);
        m.data.car = car;
        m.data.dest = { x: W.blocks[1][8].cx, z: roadPos(9) - 5 };
        m.say([['Marco', 'Dani! Six years and you still look like trouble.'], ['Marco', 'I got a Vesper GT that needs to reach a buyer in Dockside. Not one scratch, okay?'], ['Dani', 'Easy money. Keys.']]);
        m.objective('Get in the <b>Vesper GT</b>.');
      },
      update(m) {
        const P = game.player, car = m.data.car;
        if (car.destroyed || car.sinking > 0.5) return 'fail:The car was wrecked.';
        if (m.step === 0) {
          m.blips = [{ x: car.pos.x, z: car.pos.z, color: '#3fb6ff', label: '🚗', route: true }];
          if (P.vehicle === car) {
            m.step = 1; m.timer = 150;
            m.objective('Deliver the car to the buyer in <b>Dockside</b>. Keep it in one piece.');
            m.marker(m.data.dest.x, m.data.dest.z, 0xffd23f, 3, 1.5);
          }
        } else if (m.step === 1) {
          m.blips = [{ x: m.data.dest.x, z: m.data.dest.z, color: '#ffd23f', label: '★', route: true }];
          if (P.vehicle !== car) { m.objective('Get back in the <b>Vesper GT</b>.'); m.blips.push({ x: car.pos.x, z: car.pos.z, color: '#3fb6ff', label: '🚗' }); }
          else m.objective('Deliver the car to the buyer in <b>Dockside</b>. Damage: ' + Math.round((1 - car.health / 1000) * 100) + '%');
          const d = Math.hypot(car.pos.x - m.data.dest.x, car.pos.z - m.data.dest.z);
          if (d < 4 && car.speed < 2 && P.vehicle === car) {
            if (car.health < 500) return 'fail:The buyer won\'t take a wreck.';
            P.exitVehicle(); car.mission = false; car.persistent = false; P.lastVehicle = null;
            game.hud.dialogue([['Buyer', 'Clean ride. Tell Marco we\'re square.']]);
            return 'pass';
          }
        }
      },
    },
    // ------------------------------------------------------------ 2
    {
      id: 'packages', title: 'Package Run', giver: 'Rosa', reward: 2500,
      at: () => pl.rosa,
      start(m) {
        m.say([['Tía Rosa', 'Mija, my couriers got spooked and dropped my packages all over town.'], ['Tía Rosa', 'Four of them. Bring them back before anyone gets curious. Four minutes.'], ['Dani', 'You never change, Tía.']]);
        const spots = [
          { x: ISLAND + 12, z: -300 },
          { x: (PIER.plat.x0 + PIER.plat.x1) / 2, z: PIER.plat.z0 + 4 },
          { x: W.blocks[7][2].cx + 18, z: W.blocks[7][2].cz - 18 },
          { x: W.blocks[0][3].x1 - 2, z: W.blocks[0][3].cz },
        ];
        m.data.pk = spots.map((s) => ({ ...s, got: false, mk: m.marker(s.x, s.z, 0x3fff8a, 1.0, 1.2) }));
        m.timer = 240;
        m.objective('Collect the <b>4 packages</b> (green).');
      },
      update(m) {
        const P = game.player, pos = P.vehicle ? P.vehicle.pos : P.pos;
        if (m.step === 0) {
          let left = 0;
          m.blips = [];
          for (const p of m.data.pk) {
            if (p.got) continue;
            if (Math.hypot(pos.x - p.x, pos.z - p.z) < 3 && Math.abs(pos.y - game.world.getGround(p.x, p.z)) < 3) {
              p.got = true; game.scene.remove(p.mk); game.audio && game.audio.pickup(); game.hud.notify('Package collected', '#3fff8a');
              continue;
            }
            left++;
            m.blips.push({ x: p.x, z: p.z, color: '#3fff8a', label: '■' });
          }
          if (left) {
            m.objective(`Collect the <b>packages</b> (green): ${4 - left}/4`);
            let best = null, bd = 1e9;
            for (const b of m.blips) { const d = Math.hypot(b.x - pos.x, b.z - pos.z); if (d < bd) { bd = d; best = b; } }
            if (best) best.route = true;
          } else {
            m.step = 1; m.objective('Bring the packages back to <b>Tía Rosa</b>.');
            m.data.ret = m.marker(pl.rosa.x, pl.rosa.z);
          }
        } else {
          m.blips = [{ x: pl.rosa.x, z: pl.rosa.z, color: '#ffd23f', label: 'R', route: true }];
          if (Math.hypot(pos.x - pl.rosa.x, pos.z - pl.rosa.z) < 3) { game.hud.dialogue([['Tía Rosa', 'All four. You were always my favorite.']]); return 'pass'; }
        }
      },
    },
    // ------------------------------------------------------------ 3
    {
      id: 'loose', title: 'Loose Ends', giver: 'Vic', reward: 4000,
      at: () => pl.vic,
      start(m) {
        m.say([['Vic', 'The Tiburones crew is moving product on our side of town.'], ['Vic', 'Their boss, Nico Varga, is holed up at a yard in Dockside. Make him go away.'], ['Dani', 'And after that, you and me are even.']]);
        const b = W.blocks[2][9];
        const cx = b.cx, cz = b.z0 + 8;
        const target = game.peds.spawn(cx, cz, { kind: 'gang', weapon: 'pistol', state: 'guard', look: { shirt: '#f4f4f4', pants: '#111', hat: null }, health: 160 });
        target.mission = true; target.name = 'Nico Varga'; m.peds.push(target); m.data.target = target;
        const gw = ['smg', 'pistol', 'shotgun', 'pistol', 'smg'];
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2;
          const p = game.peds.spawn(cx + Math.cos(a) * 6, cz + Math.sin(a) * 5 + 3, { kind: 'gang', weapon: gw[k], state: 'guard' });
          p.mission = true; m.peds.push(p);
        }
        m.objective('Go to <b>Dockside</b> and take out <b>Nico Varga</b>.');
      },
      update(m) {
        const P = game.player, T = m.data.target;
        const pos = P.vehicle ? P.vehicle.pos : P.pos;
        if (m.step === 0) {
          m.blips = [{ x: T.pos.x, z: T.pos.z, color: '#ff4040', label: '☠', route: true }];
          for (const p of m.peds) if (!p.dead) m.blips.push({ x: p.pos.x, z: p.pos.z, color: '#ff4040', label: '' , small: true });
          // gang wakes up when the player gets close or starts shooting
          const near = Math.hypot(pos.x - T.pos.x, pos.z - T.pos.z) < 38 || game.time - P.lastShotT < 1;
          if (near) for (const p of m.peds) if (!p.dead && p.state === 'guard') { p.hostile = true; p.state = 'combat'; }
          if (T.dead) {
            m.step = 1;
            game.police.setWanted(2);
            m.objective('Nico is down. <b>Lose the cops.</b>');
            game.hud.dialogue([['Dani', 'That\'s for Vic. Now get out of here...']]);
          }
        } else if (m.step === 1) {
          m.blips = [];
          if (game.police.stars === 0) return 'pass';
        }
      },
    },
    // ------------------------------------------------------------ 4
    {
      id: 'race', title: 'Coastline Sprint', giver: 'Kiko', reward: 3000,
      at: () => ({ x: roadPos(10) + 9.5, z: roadPos(1) + 30 }),
      start(m) {
        m.say([['Kiko', 'You\'re the one Marco keeps talking about? Let\'s see if you can drive.'], ['Kiko', 'One lap around town. Winner takes the pot.']]);
        const route = [[10, 4], [10, 8], [7, 8], [7, 5], [3, 5], [3, 2], [8, 2], [8, 1], [10, 1]].map(([i, j]) => node(i, j));
        m.data.cps = route;
        const sx = roadPos(10), sz = roadPos(1) + 28;
        const car = new Vehicle(game, 'sports', sx - 1.75, sz, 0, { color: '#ff2e88' });
        car.mission = true; game.vehicles.push(car); m.vehicles.push(car); m.data.car = car;
        // move player into the car
        if (game.player.vehicle) game.player.exitVehicle();
        game.player.pos.set(car.pos.x, car.pos.y, car.pos.z);
        game.player.enterVehicle(car);
        m.data.racers = [];
        const slots = [[-5.25, 0], [1.75, -7], [-5.25, -7]];
        const cols = ['#ffd400', '#7a2cff', '#2ad17a'];
        for (let k = 0; k < 3; k++) {
          const v = new Vehicle(game, k === 1 ? 'muscle' : 'sports', sx + slots[k][0], sz + slots[k][1], 0, { color: cols[k] });
          v.mission = true; v.driver = 'ai'; v.setDriverVisible(true);
          v.ai = new DriverAI(v, game, 'race'); v.ai.checkpoints = route; v.ai.raceSpeed = 36 + k * 2.5; v.ai.raceOff = (k - 1) * 2;
          game.vehicles.push(v); m.vehicles.push(v); m.data.racers.push(v);
        }
        m.data.cp = 0; m.data.countdown = 4;
        game.freezeControls = true;
        m.objective('Get ready...');
        m.data.gate = m.gate(route[0].x, route[0].z);
      },
      update(m, dt) {
        const P = game.player, car = m.data.car, cps = m.data.cps;
        if (m.data.countdown > 0) {
          const before = Math.ceil(m.data.countdown);
          m.data.countdown -= dt;
          const now = Math.ceil(m.data.countdown);
          for (const r of m.data.racers) { r.input.throttle = 0; r.input.handbrake = true; r.vx = r.vz = 0; }
          if (now !== before && now > 0) { game.hud.bigMessage(String(now), '', 0.8, 'count'); game.audio && game.audio.beep(600); }
          if (m.data.countdown <= 0) { game.freezeControls = false; game.hud.bigMessage('GO!', '', 0.8, 'count'); game.audio && game.audio.beep(1200); }
          else return;
        }
        if (car.destroyed) return 'fail:Your car was wrecked.';
        if (P.vehicle !== car) { m.data.outT = (m.data.outT || 0) + dt; if (m.data.outT > 10) return 'fail:You abandoned the race.'; m.objective('Get back in your car!'); }
        else m.data.outT = 0;
        const cp = cps[m.data.cp];
        if (Math.hypot(car.pos.x - cp.x, car.pos.z - cp.z) < 12) {
          m.data.cp++;
          game.audio && game.audio.beep(900);
          game.scene.remove(m.data.gate);
          if (m.data.cp >= cps.length) {
            const beat = m.data.racers.some((r) => r.ai && r.ai.cpIndex >= cps.length);
            return beat ? 'fail:You lost the race.' : 'pass';
          }
          const n = cps[m.data.cp];
          m.data.gate = m.gate(n.x, n.z);
        }
        // positions
        const prog = (cpi, pos) => cpi * 10000 - Math.hypot(pos.x - (cps[cpi] || cps[cps.length - 1]).x, pos.z - (cps[cpi] || cps[cps.length - 1]).z);
        const me = prog(m.data.cp, car.pos);
        let place = 1;
        for (const r of m.data.racers) if (r.ai && prog(r.ai.cpIndex, r.pos) > me) place++;
        if (P.vehicle === car) m.objective(`Race! Checkpoint <b>${m.data.cp + 1}/${cps.length}</b> &nbsp; Position <b>${place}/4</b>`);
        const n = cps[m.data.cp];
        m.blips = [{ x: n.x, z: n.z, color: '#3ff2ff', label: '◎', route: true }];
        const n2 = cps[m.data.cp + 1];
        if (n2) m.blips.push({ x: n2.x, z: n2.z, color: '#1a8a90', label: '' });
        for (const r of m.data.racers) m.blips.push({ x: r.pos.x, z: r.pos.z, color: '#ff9a3d', label: '', small: true });
        if (m.data.racers.some((r) => r.ai && r.ai.cpIndex >= cps.length) && !m.data.warned) { m.data.warned = true; game.hud.notify('A rival crossed the line!', '#ff6b6b'); }
      },
      cleanup(m) { if (m.data.gate) game.scene.remove(m.data.gate); },
    },
    // ------------------------------------------------------------ 5
    {
      id: 'lastcall', title: 'Last Call', giver: 'Dani', reward: 6000,
      at: () => pl.safehouse,
      start(m) {
        m.say([['Dani', 'One last score and I\'m out.'], ['Dani', 'Seaside Mart keeps a fat register on Fridays. In, out, lose the heat, come home.']]);
        const s = pl.store;
        m.data.mk = m.marker(s.x, s.z, 0xff5a5a, 1.4, 1.8);
        const clerk = game.peds.spawn(s.x + 4, s.z, { kind: 'civ', state: 'idle', look: { shirt: '#2a9df4' } });
        clerk.mission = true; m.peds.push(clerk); m.data.clerk = clerk;
        m.data.hold = 0;
        m.objective('Go to the <b>Seaside Mart</b>. Have a gun ready.');
      },
      update(m, dt) {
        const P = game.player, s = pl.store;
        if (m.step === 0) {
          m.blips = [{ x: s.x, z: s.z, color: '#ff5a5a', label: '$', route: true }];
          const d = Math.hypot(P.pos.x - s.x, P.pos.z - s.z);
          if (d < 1.8 && !P.vehicle) {
            if (P.weapon === 'fist') { game.hud.help('Draw a gun (1-5) to rob the store.'); m.data.hold = 0; }
            else {
              m.data.hold += dt;
              m.data.clerk.state = 'hands'; m.data.clerk.handsT = 2;
              game.hud.progress(m.data.hold / 6, 'Emptying the register...');
              if (m.data.hold >= 6) {
                game.hud.progress(null);
                m.step = 1; game.police.crime('robbery', P.pos); game.police.setWanted(3);
                game.scene.remove(m.data.mk);
                game.player.money += 1200; game.hud.notify('+$1,200 from the register', '#36d26b');
                m.objective('Got the cash. <b>Lose the cops!</b>');
                game.hud.dialogue([['Clerk', 'Take it! Just take it!'], ['Dani', 'Thanks for your business.']]);
                m.data.clerk.alert(P.pos, 3);
              }
            }
          } else { if (m.data.hold > 0) game.hud.progress(null); m.data.hold = 0; }
        } else if (m.step === 1) {
          m.blips = [];
          if (game.police.stars === 0) { m.step = 2; m.objective('Head back to the <b>safehouse</b>.'); m.data.home = m.marker(pl.safehouse.x, pl.safehouse.z); }
        } else if (m.step === 2) {
          m.blips = [{ x: pl.safehouse.x, z: pl.safehouse.z, color: '#7dff6b', label: '⌂', route: true }];
          if (game.police.stars > 0) { m.objective('<b>Lose the cops</b> before going home.'); return; }
          m.objective('Head back to the <b>safehouse</b>.');
          const pos = P.vehicle ? P.vehicle.pos : P.pos;
          if (Math.hypot(pos.x - pl.safehouse.x, pos.z - pl.safehouse.z) < 3) return 'pass';
        }
      },
    },
  ];
}
