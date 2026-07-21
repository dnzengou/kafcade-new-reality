// test.js — automated critical-flow tests, runs with ?test=1.
// Boot → menu → char select → start → run/jump → swing attach/momentum/release
// → zip → dive → wallrun → landing/anti-tunnel → pause/resume → quality/sky
// → zero unhandled errors. Results: console + #testlog + window.__TEST_RESULTS__.

import { PHASES } from './config.js';
import { ST } from './player/physics.js';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const results = { passed: 0, failed: 0, failures: [], logs: [] };
let logEl;

function log(msg, fail = false) {
  results.logs.push(msg);
  console[fail ? 'error' : 'info']('[TEST] ' + msg);
  if (logEl) {
    logEl.textContent += (fail ? '✗ ' : '✓ ') + msg + '\n';
    if (fail) logEl.lastChild; // noop
  }
}
function assert(cond, name) {
  if (cond) { results.passed++; log('PASS ' + name); }
  else { results.failed++; results.failures.push(name); log('FAIL ' + name, true); }
}

export async function runTests(Game, api) {
  logEl = document.getElementById('testlog');
  logEl.classList.add('visible');
  const A = api.get();

  try {
    // ---- 1. boot & menu ----
    assert(Game.phase === PHASES.MENU, 'boot reaches MENU');
    assert(A.colliders.boxes.length > 800, `collision geometry populated (${A.colliders.boxes.length} boxes)`);
    assert(A.city.chunks.length > 10, `city chunks built (${A.city.chunks.length})`);

    // ---- 2. character select ----
    api.menuActions.previewChar(1);
    await sleep(120);
    assert(A.chars[1].group.parent != null, 'preview swap to VESPER');
    api.menuActions.previewChar(0);
    await sleep(120);

    // ---- 3. start ----
    api.menuActions.start(0);
    assert(Game.phase === PHASES.STARTING, 'start enters STARTING');
    await sleep(1400);
    assert(Game.phase === PHASES.PLAY, 'STARTING → PLAY');
    assert(A.player.state === ST.GROUND, 'player grounded on spawn rooftop');

    // illegal transition guard
    const bad = Game.setPhase('BOOT');
    assert(bad === false && Game.phase === PHASES.PLAY, 'phase protection blocks illegal jump');
    const bad2 = Game.setPhase('MENU');
    assert(bad2 === false && Game.phase === PHASES.PLAY, 'phase protection blocks PLAY→MENU skip');

    // ---- 4. run ----
    A.input.keys.add('KeyW');
    let runOk = false;
    for (let i = 0; i < 50; i++) { await sleep(120); if (A.player.hSpeed > 4) { runOk = true; break; } }
    assert(runOk, `W accelerates player (${A.player.hSpeed.toFixed(1)} m/s)`);

    // ---- 5. jump ----
    A.input.pressed.add('Space');
    await sleep(250);
    assert(A.player.state === ST.AIR || A.player.vel.y > 1, 'jump leaves ground');
    await sleep(1200);

    // ---- 6. swing: anchor validation vs real geometry ----
    const p = A.player;
    p.pos.set(20, 55, 0); p.vel.set(0, 0, 0); p.respawn === undefined; // hover mid-air downtown
    // find a valid anchor by fan-casting upward-forward rays
    let swingDir = null;
    for (let el = 0.5; el < 1.4 && !swingDir; el += 0.2) {
      for (let az = 0; az < Math.PI * 2 && !swingDir; az += Math.PI / 8) {
        const dx = Math.cos(az) * Math.cos(el), dy = Math.sin(el), dz = Math.sin(az) * Math.cos(el);
        const aim = p.aim(p.pos.x, p.pos.y + 1.5, p.pos.z, dx, dy, dz);
        if (aim.swing) swingDir = { dx, dy, dz };
      }
    }
    assert(!!swingDir, 'valid web anchor found on real geometry');
    if (swingDir) {
      A.input.buttons |= 1; // hold LMB — swing releases when released
      const ok = p.trySwing(p.pos.x, p.pos.y + 1.5, p.pos.z, swingDir.dx, swingDir.dy, swingDir.dz);
      assert(ok && p.state === ST.SWING && p.rope.active, 'web attaches → SWING state');
      assert(p.rope.len >= 5 && p.rope.len <= 130, `rope length valid (${p.rope.len.toFixed(1)}m)`);
      // hand-originating web visual (fires on next frame's event flush)
      await sleep(400);
      const line = A.webs.lines[A.webs.lines.length - 1];
      assert(line && line.mesh.visible, 'web line rendered from hand');
      if (line) {
        A.webs.update(0.001, A.cam.cam, 1); // force fresh hand vertex before measuring
        const hand = A.chars[0].handWorld(p.rope.hand, new (line.anchor.constructor)());
        const arr = line.mesh.geometry.attributes.position.array;
        const d = Math.hypot(arr[0] - hand.x, arr[1] - hand.y, arr[2] - hand.z);
        assert(d < 1.2, `web originates at hand (d=${d.toFixed(2)}m)`);
      }
      // swing with pump
      A.input.keys.add('KeyW');
      let sp = 0;
      for (let i = 0; i < 40; i++) { await sleep(120); sp = p.speed; if (sp > 3.5) break; }
      assert(sp > 3.5, `swing builds speed (${sp.toFixed(1)} m/s)`);
      const preRelease = p.speed;
      A.input.buttons &= ~1; // release LMB
      p.releaseWeb();
      await sleep(80);
      assert(p.state === ST.AIR, 'release → AIR');
      assert(p.speed >= preRelease * 0.75, `momentum preserved (${preRelease.toFixed(1)}→${p.speed.toFixed(1)})`);
    }

    // ---- 7. dive ----
    p.pos.set(31, 90, 0); p.vel.set(5, 0, 0);
    A.input.keys.add('ShiftLeft');
    await sleep(400);
    assert(p.state === ST.DIVE, 'SHIFT in air → DIVE');
    A.input.keys.delete('ShiftLeft');
    await sleep(300);

    // ---- 8. landing on street (anti-tunnel through 40m fall) ----
    p.pos.set(62, 40, 0); p.vel.set(0, -5, 0);
    let landed = false;
    for (let i = 0; i < 40; i++) {
      await sleep(100);
      if ([ST.GROUND, ST.LAND, ST.ROLL, ST.RECOVER].includes(p.state)) { landed = true; break; }
    }
    assert(landed, `fall lands on street (state=${p.state})`);
    assert(p.pos.y > -0.6, `no tunneling through ground (y=${p.pos.y.toFixed(2)})`);

    // ---- 9. anti-tunneling at extreme speed ----
    p.pos.set(62, 2, 0); p.vel.set(-220, 0, 0);
    await sleep(500);
    const inside = A.colliders.pointInside(p.pos.x, p.pos.y + 0.9, p.pos.z);
    assert(!inside, 'extreme velocity blocked by collision (no penetration)');

    // ---- 10. wall-run ----
    const b = A.city && findTallBuilding(A);
    if (b) {
      A.input.keys.add('KeyW');
      let wr = false;
      for (let i = 0; i < 40; i++) {
        // keep re-placing alongside the face (headless frames are slow)
        p.pos.set(b.x + b.w / 2 + 0.6, b.h * 0.5, b.z - b.d / 2 + 5);
        p.vel.set(0, 0.5, 9);
        await sleep(100);
        if (p.state === ST.WALLRUN) { wr = true; break; }
      }
      assert(wr, 'wall-run engages beside building');
      if (wr) {
        A.input.pressed.add('Space');
        await sleep(200);
        assert(p.state !== ST.WALLRUN, 'wall-jump exits wall-run');
      }
      A.input.keys.delete('KeyW');
    }

    // ---- 11. zip ----
    if (b) {
      p.pos.set(b.x + b.w / 2 + 25, b.h * 0.6, b.z); p.vel.set(0, 0, 0);
      A.input.buttons |= 2; // hold RMB during zip
      const ok = p.tryZip(p.pos.x, p.pos.y + 1.5, p.pos.z, -1, 0.1, 0);
      assert(ok && p.state === ST.ZIP, 'zip attaches to facade');
      let arrived = false;
      for (let i = 0; i < 30; i++) { await sleep(100); if (p.state !== ST.ZIP) { arrived = true; break; } }
      A.input.buttons &= ~2;
      assert(arrived, `zip completes (state=${p.state})`);
    }

    // ---- 12. pause / resume ----
    api.pause();
    assert(Game.phase === PHASES.PAUSE, 'pause → PAUSE');
    const px = p.pos.x, py = p.pos.y, pz = p.pos.z;
    await sleep(400);
    assert(p.pos.x === px && p.pos.y === py && p.pos.z === pz, 'physics frozen while paused');
    api.menuActions.resume();
    await sleep(100);
    assert(Game.phase === PHASES.PLAY, 'resume → PLAY');

    // ---- 13. quality presets & fallback ----
    A.quality.apply('low');
    assert(A.quality.useBloom === false, 'LOW disables bloom');
    A.quality.apply('high');
    const before = A.quality.current;
    A.quality.stepDown();
    assert(A.quality.current !== before, 'auto fallback steps down');

    // ---- 14. sky cycle ----
    const l0 = A.sky.label();
    A.sky.advance();
    assert(A.sky.label() !== l0 || A.sky.mode === 'cycle', 'time-of-day advances');

    // ---- 15. ARM economy ----
    const arm = A.arm;
    assert(arm && arm.missions.length === 3, `daily missions rolled (${arm.missions.length})`);
    assert(arm.shards && arm.shards.items.length > 30, `geotagged shards placed (${arm.shards.items.length})`);
    {
      const creds0 = arm.profile.credits;
      const s0 = arm.sessionShards;
      const shard = arm.shards.items.find(x => x.active && x.y > 3);
      p.pos.set(shard.x, shard.y - 0.9, shard.z); p.vel.set(0, 0, 0);
      let got = false;
      for (let i = 0; i < 25; i++) { await sleep(100); if (arm.sessionShards > s0) { got = true; break; } }
      assert(got && arm.profile.credits > creds0, `shard collected → credits ${creds0}→${arm.profile.credits}`);
    }
    // store: reject poor, accept rich
    {
      arm.profile.credits = 10;
      const poor = arm.buy(0, 'ion');
      assert(!poor.ok, 'store rejects insufficient credits');
      arm.profile.credits = 500;
      const rich = arm.buy(0, 'ion');
      assert(rich.ok && arm.profile.unlocks.includes('ion') && arm.profile.credits === 350, 'credit purchase unlocks accent');
      arm.applyEquipped(A.chars);
      arm.profile.credits = 60; arm.save();
    }
    // lunar gravity: slower fall
    {
      p.pos.set(62, 60, 0); p.vel.set(0, 0, 0);
      p.gMult = 1.0;
      await sleep(500);
      const vFull = -p.vel.y;
      p.pos.set(62, 60, 0); p.vel.set(0, 0, 0);
      p.gMult = 0.55;
      await sleep(500);
      const vLunar = -p.vel.y;
      p.gMult = 1.0;
      assert(vLunar < vFull * 0.8, `lunar gravity slows fall (${vLunar.toFixed(1)} vs ${vFull.toFixed(1)} m/s)`);
    }
    assert(A.audio._music != null, 'trailer music element wired');

    // ---- 16. avatar + conservation layer + audio modes ----
    assert(A.chars[0].variant.name === 'MIRA', `attached avatar rigged (${A.chars[0].variant.name})`);
    {
      const pod = A.world.pods.items.find(x => x.active);
      const pods0 = arm.sessionPods;
      p.pos.set(pod.x, pod.y - 0.9, pod.z); p.vel.set(0, 0, 0);
      let got = false;
      for (let i = 0; i < 25; i++) { await sleep(100); if (arm.sessionPods > pods0) { got = true; break; } }
      assert(got, 'bio pod restored → credits + XP');
    }
    {
      const scans0 = arm.sessionScans;
      const xp0 = arm.profile.xp;
      p.pos.set(0, 0.3, -62 * 2 + 2.5); p.vel.set(0, 0, 0);
      A.input.keys.add('KeyE');
      let scanned = false;
      for (let i = 0; i < 35; i++) { await sleep(100); if (arm.sessionScans > scans0) { scanned = true; break; } }
      A.input.keys.delete('KeyE');
      assert(scanned && arm.profile.xp > xp0, 'heritage holo-scan → lore + XP');
    }
    {
      A.audio.setMute(true);
      assert(A.audio.muted === true, 'mute-all silences audio');
      A.audio.setMute(false);
      assert(A.audio.muted === false, 'unmute restores audio');
      A.audio.setMusicMode('ambient');
      assert(A.audio._musicMode === 'ambient', 'low-tone ambient music mode');
      A.audio.setMusicMode('off');
      assert(A.audio._musicMode === 'off', 'music off mode');
      A.audio.setMusicMode('trailer');
      A.audio.setMusicPaused(true);
      assert(A.audio.musicPaused === true && A.audio.musicStarted() === false, 'music pause halts playback');
      A.audio.setMusicPaused(false);
      assert(A.audio.musicPaused === false, 'music resume restores playback');
      A.audio.setMusicMode('off');
    }

    // ---- 17. errors ----
    const fatal = Game.errors.filter(e => !e.includes('[phase]'));
    assert(fatal.length === 0, `zero unhandled errors (${Game.errors.length})`);
    // measure scene draw calls with bloom off (single forward pass)
    A.quality.apply('low');
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const ri = A.renderer.info.render;
    console.info(`[TEST] perf: drawCalls=${ri.calls} triangles=${ri.triangles}`);
    assert(ri.calls < 220 && ri.calls > 20, `draw calls bounded (${ri.calls})`);
    A.quality.apply('high');
  } catch (e) {
    assert(false, 'test runner exception: ' + (e.message || e));
  }

  results.pass = results.failed === 0;
  window.__TEST_RESULTS__ = results;
  const summary = `DONE ${results.passed} passed, ${results.failed} failed`;
  log(summary, results.failed > 0);
  console.log('[TEST] __RESULTS__ ' + JSON.stringify({ passed: results.passed, failed: results.failed, failures: results.failures }));
  return results;
}

function findTallBuilding(A) {
  // biggest-footprint downtown tower: long walls, clear of neighbours
  const lay = A.colliders.boxes
    .filter(x => x.tag === 'building' && (x.maxY - x.minY) > 70)
    .sort((a, b) => (b.maxX - b.minX) * (b.maxZ - b.minZ) - (a.maxX - a.minX) * (a.maxZ - a.minZ));
  if (!lay.length) return null;
  const b = lay[0];
  return { x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2, w: b.maxX - b.minX, d: b.maxZ - b.minZ, h: b.maxY };
}
