// main.js — boot, strict phase machine, render/sim loop, error containment.
// Phases: BOOT → MENU → STARTING → PLAY ⇄ PAUSE, FAULT terminal.
// No game input is processed outside PLAY; no menu input outside MENU/PAUSE.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

import { PHASES, TRANSITIONS, Settings, SKY_LABEL, GRAVITY_MODES } from './config.js';
import { Loader, LOAD_TIPS } from './loader.js';
import { generateLayout } from './city/layout.js';
import { ColliderWorld } from './city/colliders.js';
import { buildCity, bindSignUniforms } from './city/citygen.js';
import { buildTerrain } from './city/terrain.js';
import { ARM } from './meta/arm.js';
import { WorldLayer } from './meta/world.js';
import { KafCade, ENTITY } from './meta/kafcade.js';
import { KafCa, TOPIC } from './meta/kafca.js';
import { Chain, OnChainAdapter } from './meta/chain.js';
import { EvoMetaClaw } from './meta/evometaclaw.js';
import { LandTenure } from './meta/land.js';
import { MissionControl } from './meta/mission_control.js';
import { Sky } from './sky.js';
import { createCharacter } from './characters/rig.js';
import { Animator } from './characters/anim.js';
import { Player, ST } from './player/physics.js';
import { WebSystem } from './player/webs.js';
import { Camera } from './camera.js';
import { Input } from './input.js';
import { HUD } from './ui/hud.js';
import { Menus } from './ui/menus.js';
import { Quality } from './quality.js';
import { AudioSys } from './audio.js';
import { SharedUniforms } from './shared.js';
import { clamp } from './city/rng.js';

// ================= error containment =================
const Game = {
  phase: PHASES.BOOT,
  errors: [],
  setPhase(next) {
    const legal = TRANSITIONS[this.phase] || [];
    if (!legal.includes(next)) {
      console.error(`[phase] illegal transition ${this.phase} → ${next}`);
      return false;
    }
    console.info(`[phase] ${this.phase} → ${next}`);
    this.phase = next;
    return true;
  }
};
window.__GAME__ = Game;

function pushError(msg) {
  Game.errors.push(String(msg));
  console.error('[game-error]', msg);
}
window.addEventListener('error', (e) => {
  pushError(e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno);
  if (Game.phase === PHASES.BOOT) showFatal(e.message);
});
window.addEventListener('unhandledrejection', (e) => {
  pushError('unhandled: ' + (e.reason && e.reason.message || e.reason));
  if (Game.phase === PHASES.BOOT) showFatal(e.reason && e.reason.message || e.reason);
});
function showFatal(msg) {
  const m = $('errorbox');
  $('error-text').textContent = String(msg).slice(0, 1200);
  m.classList.add('visible');
}
const $ = (id) => document.getElementById(id);

// ================= module state =================
let renderer, composer, bloomPass, scene, camera3, sky, city, colliders, layout;
let player, webs, cam, input, hud, menus, quality, audio, arm, world;
let cade, kafca, chain, evo, land, mc;
let chars = [], anims = [], previewRig = null;
let sessionT = 0, startT = 0, fps = 60, fpsCount = 0, fpsT = 0;
let showFps = false;
const FIXED = 1 / 120;
let acc = 0, lastT = performance.now();
let menuCamAngle = 0;

// ================= boot =================
async function boot() {
  const tip = LOAD_TIPS[(Math.random() * LOAD_TIPS.length) | 0];
  $('loadtip').textContent = tip;

  const loader = new Loader((p, label) => menus && menus.setLoading(p, label) || setLoad(p, label));
  const setLoad = (p, label) => { $('loadbar').style.width = Math.round(p * 100) + '%'; if (label) $('loadstatus').textContent = label; };

  Settings.load();
  input = new Input($('gl'));
  hud = new HUD();
  audio = new AudioSys(Settings.data);

  const handlers = {
    core: () => {
      const canvas = $('gl');
      try {
        renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
      } catch (e) { throw new Error('WebGL unavailable: ' + e.message); }
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.setSize(window.innerWidth, window.innerHeight);
      canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); $('ctxlost').classList.add('visible'); });
      canvas.addEventListener('webglcontextrestored', () => { $('ctxlost').classList.remove('visible'); });
      scene = new THREE.Scene();
      scene.fog = new THREE.Fog(0x3d1f3a, 60, 1200);
      cam = new Camera(new ColliderWorld(), Settings.data); // colliders swapped in 'layout'
      camera3 = cam.cam;
      onResize();
    },
    layout: () => {
      layout = generateLayout();
      colliders = new ColliderWorld(32);
      cam.colliders = colliders;
    },
    geometry: () => { city = buildCity(layout, colliders); },
    transit: () => {
      bindSignUniforms(city);
      scene.add(city.group);
      scene.add(buildTerrain(colliders)); // DEM ring around the colony
    },
    sky: () => {
      sky = new Sky(scene);
      sky.setMode(Settings.data.sky);
      composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, camera3));
      bloomPass = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.55, 0.42, 0.88);
      composer.addPass(bloomPass);
      quality = new Quality(renderer, composer, scene, city, Settings.data);
      quality.setBloomPass(bloomPass);
      quality.onDowngrade = (name) => hud.notify(`AUTO QUALITY → ${name.toUpperCase()} (fps guard)`, 'warn');
      quality.apply(Settings.data.quality === 'auto' ? 'high' : Settings.data.quality);
      quality.markGrace(10);
    },
    character: () => {
      chars = [createCharacter(0), createCharacter(1)];
      anims = chars.map(c => { const a = new Animator(c); a.setState('menu'); return a; });
      previewRig = chars[0];
      scene.add(previewRig.group);
      previewRig.group.position.set(layout.spawn.x + 5.5, layout.spawn.y, layout.spawn.z + 1.5);
    },
    player: () => {
      player = new Player(colliders, layout.spawn);
      webs = new WebSystem(scene);
      menus = new Menus(menuActions, Settings);
      menus.syncSettings();
      // ---- Metaverse economy: ARM ----
      arm = new ARM();
      arm.buildShards(city, layout, scene);
      // ---- KafCade (world registry) + KafCa (streaming) + Chain (economic) ----
      cade = new KafCade();
      kafca = new KafCa();
      chain = new Chain();
      // one-time boot sync so chain balance mirrors career credits
      if (chain.credits(chain.address()) < arm.profile.credits) {
        chain.earn(arm.profile.credits - chain.credits(chain.address()));
      }
      // seed cade with baseline entities (transient; regenerated per boot)
      for (const s of arm.shards.items) cade.register({ kind: ENTITY.SHARD, x: s.x, z: s.z, y: s.y, durable: false });
      // event bus: ARM lifts into KafCa topics + UI/audio
      arm.onEvent = (kind, payload) => {
        if (kafca) {
          if (kind === 'shard') kafca.publish(TOPIC.SHARD, { at: player.pos.toArray() });
          else if (kind === 'mission') kafca.publish(TOPIC.MISSION, payload);
        }
        if (chain && (kind === 'shard' || kind === 'mission' || kind === 'levelup' || kind === 'onboarded')) {
          const bonus = kind === 'onboarded' ? 50 : kind === 'mission' ? payload.reward : kind === 'levelup' ? 20 : 12;
          chain.earn(bonus);
        }
        if (kind === 'shard') { hud.notify(`DATA SHARD SECURED · +12⬡ +15XP`); audio.ui(); }
        else if (kind === 'mission') { hud.notify(`MISSION COMPLETE — ${payload.label} · +${payload.reward}⬡`, 'info', 5000); audio.zip(); }
        else if (kind === 'levelup') { hud.notify(`LEVEL UP — OPERATIVE LV ${payload}`, 'info', 5000); audio.walljump(); }
        else if (kind === 'onboarded') { hud.notify(`ONBOARDING COMPLETE · +50⬡ — WELCOME TO NEW MERIDIA`, 'info', 6000); audio.zip(); }
      };
      menus.setARM(arm);
      arm.applyEquipped(chars);
      world = new WorldLayer(scene, layout, colliders, arm);
      // register world entities in KafCade
      for (const m of world.monuments) cade.register({ kind: ENTITY.MONUMENT, x: m.x, z: m.z, y: 0.1, mType: m.kind, durable: false });
      for (const p of world.pods.items) cade.register({ kind: ENTITY.POD, x: p.x, z: p.z, y: p.y, durable: false });
      world.onEvent = (kind, payload) => {
        if (kafca) {
          if (kind === 'pod') kafca.publish(TOPIC.POD, { at: player.pos.toArray() });
          else if (kind === 'scan') kafca.publish(TOPIC.SCAN, { text: payload });
        }
        if (chain) chain.earn(kind === 'pod' ? 10 : 20);
        if (kind === 'pod') { hud.notify(`BIO POD RESTORED · +10⬡ +12XP`); audio.walljump(); }
        else if (kind === 'scan') { hud.notify(payload, 'info', 6500); audio.zip(); }
      };
      // ---- Strategic moat: EvoMetaClaw self-evolving agent fleet ----
      evo = new EvoMetaClaw(scene, layout, cade, kafca);
      evo.spawnFleet(8);
      // ---- Use case A: Virtual Land Tenure & Governance ----
      land = new LandTenure(scene, layout, cade, chain, kafca, arm);
      land.onEvent = (kind, zoneId) => {
        if (kind === 'claim') { hud.notify(`ZONE ${zoneId} CLAIMED · MINTED LAND-${zoneId}`, 'info', 4500); audio.thwip && audio.thwip(); }
      };
      // ---- Use case B: AI-Collaborative Mission Control ----
      mc = new MissionControl(scene, layout, kafca, evo, chain, arm);
      mc.onEvent = (kind, plan) => {
        if (kind === 'commit') { hud.notify(`MC — ${plan.mission} COMMITTED · +25⬡`, 'info', 5200); audio.walljump(); }
      };
      audio.initMusic('./assets/audio/trailer.mp3', Settings.data.music);
      applySettings();
    },
    warmup: () => {
      // position menu camera & pre-compile all shaders before reveal
      camera3.position.set(layout.spawn.x + 4, layout.spawn.y + 2.4, layout.spawn.z + 4);
      camera3.lookAt(layout.spawn.x, layout.spawn.y + 1.2, layout.spawn.z);
      sky.update(0.016, previewRig.group.position, camera3, quality.preset.shadows);
      renderer.compile(scene, camera3);
      renderFrame();
    }
  };

  try {
    await loader.run(handlers);
  } catch (e) {
    pushError('boot: ' + e.message);
    $('loadstatus').textContent = 'FAULT: ' + e.message;
    $('loadbar').style.background = '#ff4040';
    showFatal('Boot failed — ' + e.message);
    Game.setPhase(PHASES.FAULT);
    return;
  }

  if (!Game.setPhase(PHASES.MENU)) return;
  menus.loadingDone();
  hud.show(false);
  hud.notify('CITY LINK ESTABLISHED', 'info', 2200);
  requestAnimationFrame(loop);
  const params = new URLSearchParams(location.search);
  if (params.has('sky')) { const m = params.get('sky'); if (['dusk', 'night', 'day', 'cycle'].includes(m)) sky.setMode(m); }
  if (params.has('test')) {
    import('./test.js').then(m => m.runTests(Game, api)).catch(e => pushError('test: ' + e.message));
  } else if (params.has('demo')) {
    // scripted swing for screenshots/QA: auto-start, leap off, attach mid-air
    const street = params.get('demo') === 'street';
    setTimeout(() => menuActions.start(0), 400);
    setTimeout(() => {
      if (street) { player.pos.set(93, 0.2, 0); player.vel.set(0, 0, 0); cam.yaw = Math.PI / 2; cam.pitch = 0.12; }
      else { player.pos.set(31, 95, 0); player.vel.set(14, 2, 0); player.state = ST.AIR; }
    }, 2200);
    setTimeout(() => {
      const h = player.headPos();
      for (let el = 0.45; el < 1.4; el += 0.15) {
        let done = false;
        for (let az = 0; az < Math.PI * 2; az += Math.PI / 10) {
          const dx = Math.cos(az) * Math.cos(el), dy = Math.sin(el), dz = Math.sin(az) * Math.cos(el);
          if (player.trySwing(h.x, h.y, h.z, dx, dy, dz)) { done = true; break; }
        }
        if (done) break;
      }
      input.keys.add('KeyW');
    }, 3400);
  }
}

// ================= menu actions =================
const menuActions = {
  start(charId) {
    if (Game.phase !== PHASES.MENU) return;
    audio.resume(); audio.ui();
    audio.startMusic();
    input.requestLock(); // inside the user gesture — lock survives into PLAY
    arm.startSession(player.stats);
    if (!Game.setPhase(PHASES.STARTING)) return;
    // swap preview rig for player rig
    if (previewRig) { scene.remove(previewRig.group); previewRig = null; }
    const c = chars[charId];
    if (!c.group.parent) scene.add(c.group);
    anims[charId].setState('idle');
    Game.charId = charId;
    player.respawn();
    player.state = ST.GROUND;
    cam.yaw = Math.PI * 0.75; cam.pitch = -0.08;
    cam.initialized = false;
    menus.hideAll();
    startT = performance.now();
    setTimeout(() => {
      if (Game.phase !== PHASES.STARTING) return;
      if (Game.setPhase(PHASES.PLAY)) {
        hud.show(true); hud.showHints();
        input.enabled = true;
        input.requestLock();
        sessionT = 0;
      }
    }, 900);
  },
  resume() {
    if (Game.phase !== PHASES.PAUSE) return;
    audio.ui();
    if (Game.setPhase(PHASES.PLAY)) {
      menus.hideAll(); hud.show(true);
      input.enabled = true; input.requestLock();
    }
  },
  respawn() {
    if (Game.phase !== PHASES.PAUSE && Game.phase !== PHASES.PLAY) return;
    player.respawn();
    webs.detach();
    menuActions.resume();
  },
  quit() {
    if (Game.phase !== PHASES.PAUSE) return;
    audio.ui();
    input.enabled = false; input.releaseLock();
    webs.detach();
    const c = chars[Game.charId ?? 0];
    if (c && c.group.parent) scene.remove(c.group);
    previewRig = c;
    c.group.position.set(layout.spawn.x + 5.5, layout.spawn.y, layout.spawn.z + 1.5);
    c.group.rotation.set(0, 0, 0);
    scene.add(c.group);
    anims[Game.charId ?? 0].setState('menu');
    hud.show(false);
    if (Game.setPhase(PHASES.MENU)) menus.show('menu');
  },
  applySettings() { applySettings(); },
  applyUnlocks() { arm.applyEquipped(chars); },
  setMusicPaused(p) { audio.setMusicPaused(p); },
  musicPaused() { return audio.musicPaused; },
  notify(msg, kind) { hud.notify(msg, kind); },
  previewChar(cid) {
    if (Game.phase !== PHASES.MENU || !previewRig) return;
    if (previewRig.id === cid) return;
    const pos = previewRig.group.position.clone();
    scene.remove(previewRig.group);
    previewRig = chars[cid];
    previewRig.group.position.copy(pos);
    anims[cid].setState('menu');
    scene.add(previewRig.group);
    audio.ui();
  }
};

function applySettings() {
  const s = Settings.data;
  if (quality) quality.apply(s.quality === 'auto' ? (quality.current || 'high') : s.quality);
  if (sky && s.sky !== sky.mode) sky.setMode(s.sky);
  if (hud) hud.setBigCross(s.bigCross);
  SharedUniforms.uFlash.value = s.flash ? 1 : 0;
  if (audio) {
    audio.setVolume(s.volume);
    audio.setMusicMode(s.music);
    audio.setMute(s.muteAll);
  }
  if (player) player.gMult = (GRAVITY_MODES[s.gravity] || GRAVITY_MODES.orbital).mult;
}

// ================= pause =================
function pause() {
  if (Game.phase !== PHASES.PLAY) return;
  if (Game.setPhase(PHASES.PAUSE)) {
    input.enabled = false;
    input.releaseLock();
    hud.show(false);
    menus.pauseStats(player, sessionT);
    menus.show('pause');
  }
}

// ================= global keys =================
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' || e.code === 'KeyP') {
    if (Game.phase === PHASES.PLAY) pause();
    else if (Game.phase === PHASES.PAUSE && e.code === 'KeyP') menuActions.resume();
  }
  if (e.code === 'KeyM' && (Game.phase === PHASES.PLAY || Game.phase === PHASES.PAUSE || Game.phase === PHASES.MENU)) {
    Settings.set('muteAll', !Settings.data.muteAll);
    applySettings();
    menus.syncSettings();
    hud.notify(Settings.data.muteAll ? 'AUDIO MUTED' : 'AUDIO ON');
  }
  if (e.code === 'KeyN' && (Game.phase === PHASES.PLAY || Game.phase === PHASES.PAUSE || Game.phase === PHASES.MENU)) {
    audio.setMusicPaused(!audio.musicPaused);
    menus.syncSettings();
    hud.notify(audio.musicPaused ? 'MUSIC PAUSED' : 'MUSIC RESUMED');
  }
});
// pointer-lock exit while playing → auto-pause (Esc pressed in lock)
document.addEventListener('pointerlockchange', () => {
  if (Game.phase === PHASES.PLAY && !document.pointerLockElement && !input.lockFailed) {
    // brief delay: re-lock attempts (e.g. respawn) shouldn't instantly pause
    setTimeout(() => {
      if (Game.phase === PHASES.PLAY && !document.pointerLockElement) pause();
    }, 120);
  }
});
window.addEventListener('blur', () => { if (Game.phase === PHASES.PLAY) pause(); });
window.addEventListener('resize', onResize);
function onResize() {
  if (!renderer) return;
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h);
  if (composer) composer.setSize(w, h);
  if (camera3) { camera3.aspect = w / h; camera3.updateProjectionMatrix(); }
}

// ================= per-frame =================
const _aimDir = new THREE.Vector3();
const _head = new THREE.Vector3();

function ctl() {
  const md = input.consumeMouse();
  cam.onMouse(md.x, md.y);
  return {
    axis: input.axis(),
    jump: input.hit('Space'),
    swingHit: input.btnHit(0),
    swingHeld: input.btn(0),
    zipHit: input.btnHit(2),
    zipHeld: input.btn(2),
    diveHeld: input.down('ShiftLeft') || input.down('ShiftRight'),
    toggleSwing: Settings.data.toggleSwing,
    camYaw: cam.camYaw,
    camDir: cam.aimDir(_aimDir)
  };
}

function stepPlay(dt) {
  const c = ctl();
  // hotkeys
  if (input.hit('KeyR')) { player.respawn(); webs.detach(); }
  if (input.hit('KeyT')) { const m = sky.advance(); hud.notify('SKY → ' + m.toUpperCase()); }
  if (input.hit('F3')) { showFps = !showFps; }

  acc += dt;
  let steps = 0;
  while (acc >= FIXED && steps < 6) {
    player.update(FIXED, c);
    acc -= FIXED; steps++;
    // consume one-frame edges after first substep
    c.jump = false; c.swingHit = false; c.zipHit = false;
  }
  if (steps === 6) acc = 0;

  // character transform first — web anchors read live hand positions
  const rig = chars[Game.charId ?? 0];
  rig.group.position.copy(player.pos);
  rig.group.rotation.set(0, player.heading, 0);

  // player events → webs / audio / camera
  for (const ev of player.events) {
    if (ev.type === 'attach' || ev.type === 'zipattach') {
      const hand = ev.hand;
      const rig = chars[Game.charId ?? 0];
      webs.fire((out) => rig.handWorld(hand, out), ev.anchor);
      if (ev.type === 'attach') audio.thwip(); else audio.zip();
    } else if (ev.type === 'detach') { webs.detach(); audio.detach(); }
    else if (ev.type === 'land') { audio.land(); cam.addTrauma(0.12); }
    else if (ev.type === 'roll') { audio.land(); cam.addTrauma(0.3); }
    else if (ev.type === 'heavy') { audio.heavyLand(); cam.addTrauma(0.7); }
    else if (ev.type === 'walljump') { audio.walljump(); cam.addTrauma(0.15); }
    else if (ev.type === 'jump') { cam.addTrauma(0.05); }
    else if (ev.type === 'respawn') { webs.detach(); }
  }
  player.events.length = 0; // consumed
  if (!player.rope.active && !player.zip.active && webs.active) webs.detach();

  // character pose
  const anim = anims[Game.charId ?? 0];
  const s = player.state;
  const animState =
    s === ST.GROUND ? (player.hSpeed > 1 ? 'run' : 'idle') :
    s === ST.AIR ? (player.vel.y > 2 ? 'jump' : 'air') :
    s === ST.SWING ? 'swing' :
    s === ST.ZIP ? 'zip' :
    s === ST.WALLRUN ? 'wallrun' :
    s === ST.DIVE ? 'dive' :
    s === ST.LAND ? 'land' :
    s === ST.ROLL ? 'roll' :
    s === ST.RECOVER ? 'recover' : 'idle';
  anim.setState(animState, animState === 'land' ? 0.08 : 0.16);
  // body pitch for dive, roll spin
  if (s === ST.DIVE) {
    const v = player.vel, hs = player.hSpeed;
    rig.group.rotation.x = clamp(Math.atan2(-v.y, Math.max(hs, 4)) * 0.7, -0.2, 1.25);
  } else if (s === ST.ROLL) {
    rig.group.rotation.x = (player.stateT / 0.55) * Math.PI * 2;
  } else if (s === ST.SWING) {
    rig.group.rotation.x = clamp(-player.vel.y * 0.012, -0.35, 0.4);
  }
  // swing hand elevation for the pose
  let swingElev = 0.8;
  if (player.rope.active) {
    _head.copy(player.rope.anchor).sub(player.pos);
    swingElev = Math.atan2(_head.y, Math.hypot(_head.x, _head.z) + 0.01);
  }
  anim.update(dt, {
    speed01: clamp(player.hSpeed / 16, 0, 1),
    vy: player.vel.y,
    swing: { active: player.rope.active || player.zip.active, hand: player.rope.active ? player.rope.hand : player.zip.hand, elev: swingElev },
    wallSide: player.wall.side,
    grounded: player.grounded,
    landK: player.landK,
    t: sessionT
  });

  cam.update(dt, player);
  const nowSec = performance.now() / 1000;
  arm.update(dt, player, nowSec, hud);
  world.update(dt, player, nowSec, input.down('KeyE'), sky._nightF);
  const near = world.nearMonument(player);
  hud.prompt(near ? near.scanT / 1.2 : null);

  // ---- Metaverse stack: EvoMetaClaw · Land Tenure · Mission Control ----
  if (evo) evo.update(dt, player, sky);
  if (land) land.update(dt, nowSec);
  if (mc) mc.update(dt, nowSec);
  // publish player trajectory at 1Hz (moat data — self-evolving agents key off this)
  if (kafca && Math.floor(nowSec) !== Math.floor(nowSec - dt)) {
    kafca.publish(TOPIC.TRAJECTORY, {
      p: 'you', x: +player.pos.x.toFixed(1), y: +player.pos.y.toFixed(1), z: +player.pos.z.toFixed(1),
      s: player.state, spd: +player.speed.toFixed(1)
    });
  }
  // diegetic action prompts (land + mission control)
  const zoneInfo = land && land.status(player.pos);
  const inMC = mc && mc.isInRoom(player.pos);
  hud.action(inMC ? 'MISSION CONTROL — [G] COMMIT PLAN' :
             zoneInfo && !zoneInfo.claim ? `ZONE ${zoneInfo.zoneId} · UNCLAIMED · ${zoneInfo.cost}⬡  [C] CLAIM` :
             zoneInfo && zoneInfo.mine ? `ZONE ${zoneInfo.zoneId} · YOURS` : null);
  hud.setChain(chain);
  // input actions
  if (input.hit('KeyC') && zoneInfo && !zoneInfo.claim) {
    const r = land.claim(player.pos);
    if (!r.ok) hud.notify(r.msg, 'warn');
  }
  if (input.hit('KeyG') && inMC) {
    const plan = mc.proposePlan();
    mc.commitPlan(plan);
  }

  sessionT += dt;
  audio.setWind(clamp(player.speed / 46, 0, 1));
}

let menuLights = null;
function ensureMenuLights() {
  if (menuLights) return;
  const key = new THREE.PointLight(0xffd9b0, 68, 14, 1.8);
  const rim = new THREE.PointLight(0x22e6ff, 55, 12, 1.8);
  menuLights = { key, rim };
  scene.add(key, rim);
}

function stepMenu(dt) {
  ensureMenuLights();
  menuCamAngle += dt * 0.14;
  const s = layout.spawn;
  const fx = s.x + 5.5, fz = s.z + 1.5; // operative anchor
  const r = 4.4;
  const sway = 2.4 + Math.sin(menuCamAngle * 0.5) * 0.3; // gentle sway, no full orbit
  const px = fx + Math.cos(sway) * r, pz = fz + Math.sin(sway) * r;
  camera3.position.set(px, s.y + 1.35 + Math.sin(menuCamAngle * 0.6) * 0.2, pz);
  // shift look target camera-left so the operative sits right-of-center in the UI gap
  const fwx = fx - px, fwz = fz - pz;
  const fwLen = Math.hypot(fwx, fwz) || 1;
  const rightX = -fwz / fwLen, rightZ = fwx / fwLen;
  camera3.lookAt(fx - rightX * 1.3, s.y + 0.85, fz - rightZ * 1.3);
  if (menuLights) {
    menuLights.key.visible = menuLights.rim.visible = true;
    menuLights.key.position.set(camera3.position.x, camera3.position.y + 1.5, camera3.position.z);
    menuLights.rim.position.set(fx - Math.cos(sway) * 3, s.y + 2.6, fz - Math.sin(sway) * 3);
  }
  if (previewRig) {
    previewRig.group.rotation.y = Math.atan2(px - fx, pz - fz); // face the camera
    const anim = anims[previewRig.id];
    anim.update(dt, { speed01: 0, vy: 0, swing: {}, wallSide: 0, grounded: true, landK: 1, t: sessionT });
  }
  menuUiT += dt;
  if (menuUiT > 1 && menus) { menuUiT = 0; menus.renderProfile(); }
  sessionT += dt;
}
let menuUiT = 0;

function renderFrame() {
  if (quality && quality.useBloom && composer) composer.render();
  else renderer.render(scene, camera3);
}

function loop(now) {
  requestAnimationFrame(loop);
  let dt = Math.min(0.1, (now - lastT) / 1000);
  lastT = now;
  fpsCount++; fpsT += dt;
  if (fpsT >= 0.5) { fps = fpsCount / fpsT; fpsCount = 0; fpsT = 0; }

  try {
    const t = now / 1000;
    SharedUniforms.uTime.value = t;

    if (menuLights && Game.phase === PHASES.PLAY) { menuLights.key.visible = menuLights.rim.visible = false; }
    if (Game.phase === PHASES.PLAY) {
      stepPlay(dt);
      input.endFrame();
    } else if (Game.phase === PHASES.MENU || Game.phase === PHASES.STARTING) {
      stepMenu(dt);
      input.endFrame();
    } else if (Game.phase === PHASES.PAUSE) {
      input.endFrame(); // world frozen; still render (paused backdrop)
    }

    const anchorPos = Game.phase === PHASES.PLAY ? player.pos : (previewRig ? previewRig.group.position : camera3.position);
    city.update(dt, t, anchorPos, scene.fog.far, quality.preset.chunkCull);
    const fogColor = sky.update(dt, anchorPos, camera3, quality.preset.shadows);
    scene.fog.color.copy(fogColor);
    webs.update(dt, camera3, t);

    renderFrame();

    // HUD
    if (Game.phase === PHASES.PLAY) {
      player.headPos(_head);
      const aim = player.aim(_head.x, _head.y, _head.z, cam.aimDir(_aimDir).x, _aimDir.y, _aimDir.z);
      hud.update(dt, player, aim, sky.label(), fps, showFps, arm);
    }
    if (audio) {
      audio.duckMusic(Game.phase === PHASES.PLAY);
      audio.updateMusic(dt, Settings.data.volume);
    }
    quality.update(dt, fps);
  } catch (e) {
    pushError('loop: ' + (e.message || e));
    if (Game.errors.length > 30) { showFatal('Repeated runtime faults: ' + e.message); Game.setPhase(PHASES.FAULT); }
  }
}

// expose test API
const api = { menuActions, pause, applySettings, get: () => ({ player, cam, sky, quality, city, colliders, hud, webs, input, chars, anims, menus, renderer, arm, audio, world, sessionT: () => sessionT }) };

boot();
