// world.js — conservation & atmosphere layer (metaverse use cases):
// · heritage conservation: holographic monument scans (digital-twin archive)
// · climate/environment: bio-pod restoration sites on the DEM terrain
// · atmosphere: aurora-ready shard beacons, drifting dust motes, night meteors

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, hash2 } from '../city/rng.js';
import { terrainHeight } from '../city/terrain.js';

const LORE = {
  pagoda: 'PAGODA ARCHIVE — Timber-tower schematics, 7C Terra. Preserved by the DEEPTECHX digital-twin program.',
  torii: 'TORII GATE — Threshold marker of Terra shrine culture. Climate-resilient replica, New Meridia plaza.',
  obelisk: 'OBELISK OF MERIDIAN — Survey monument of the colony\'s first DEM scan, 2088.',
  column: 'COLUMN OF ORIGINS — Classical order, Terra Mediterranean heritage vault. Scan verified.'
};

function holoMat(color = 0x35d8ff, opacity = 0.30) {
  return new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide, fog: false
  });
}

function buildMonument(kind) {
  const parts = [];
  const bx = (w, h, d, x, y, z) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); parts.push(g); };
  if (kind === 'pagoda') {
    bx(4.4, 0.5, 4.4, 0, 0.25, 0);
    for (let t = 0; t < 3; t++) {
      const s = 3.2 - t * 0.7, y = 1.1 + t * 1.5;
      bx(s, 1.0, s, 0, y, 0);
      bx(s + 1.2, 0.18, s + 1.2, 0, y + 0.6, 0); // eaves
    }
    bx(0.2, 1.0, 0.2, 0, 5.4, 0);
  } else if (kind === 'torii') {
    bx(0.5, 4.6, 0.5, -2.1, 2.3, 0);
    bx(0.5, 4.6, 0.5, 2.1, 2.3, 0);
    bx(6.4, 0.5, 0.7, 0, 4.9, 0);
    bx(5.0, 0.35, 0.5, 0, 3.9, 0);
  } else if (kind === 'obelisk') {
    bx(1.4, 0.5, 1.4, 0, 0.25, 0);
    bx(0.9, 5.2, 0.9, 0, 2.85, 0);
    const tip = new THREE.ConeGeometry(0.65, 0.9, 4);
    tip.translate(0, 5.9, 0); parts.push(tip);
  } else { // column
    bx(2.2, 0.4, 2.2, 0, 0.2, 0);
    const col = new THREE.CylinderGeometry(0.55, 0.65, 4.6, 12);
    col.translate(0, 2.7, 0); parts.push(col);
    bx(1.6, 0.4, 1.6, 0, 5.2, 0);
  }
  const g = mergeGeometries(parts, false);
  parts.forEach(p => p.dispose());
  return g;
}

export class WorldLayer {
  constructor(scene, layout, colliders, arm) {
    this.scene = scene;
    this.arm = arm;
    this.onEvent = null;
    this.scanned = new Set();
    this.monuments = [];
    this._dummy = new THREE.Object3D();

    // ---- heritage holo-monuments at plazas near the core ----
    const spots = [
      { kind: 'pagoda', x: 62 * 2, z: 0 },
      { kind: 'torii', x: -62 * 2, z: 62 },
      { kind: 'obelisk', x: 0, z: -62 * 2 },
      { kind: 'column', x: -62 * 3, z: -62 }
    ];
    for (const s of spots) {
      const mesh = new THREE.Mesh(buildMonument(s.kind), holoMat());
      mesh.position.set(s.x, 0.1, s.z);
      scene.add(mesh);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.4, 0.25, 20),
        new THREE.MeshStandardMaterial({ color: 0x1c2438, roughness: 0.5, metalness: 0.6 }));
      base.position.set(s.x, 0.12, s.z);
      scene.add(base);
      colliders.addBox(s.x - 3.2, 0, s.z - 3.2, s.x + 3.2, 0.4, s.z + 3.2, 'heritage');
      this.monuments.push({ kind: s.kind, mesh, x: s.x, z: s.z, scanT: 0 });
    }

    // ---- bio pods (environment restoration) on dunes + rooftops ----
    const prng = mulberry32(4242);
    const podSpots = [];
    for (let i = 0; i < 12; i++) {
      const a = prng() * Math.PI * 2, r = 960 + prng() * 420;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      podSpots.push({ x, y: terrainHeight(x, z) + 1.2, z });
    }
    const roofs = layout.buildings.filter(b => b.h > 12 && b.h < 60);
    for (let i = 0; i < 12; i++) {
      const b = roofs[(prng() * roofs.length) | 0];
      podSpots.push({ x: b.x + (prng() - 0.5) * b.w * 0.5, y: b.h + 1.1, z: b.z + (prng() - 0.5) * b.d * 0.5 });
    }
    const podGeo = new THREE.IcosahedronGeometry(0.5, 0);
    this.pods = {
      mesh: new THREE.InstancedMesh(podGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 2.2, 0.9), toneMapped: true }), podSpots.length),
      items: podSpots.map((s, i) => ({ ...s, active: true, respawnAt: 0, phase: hash2(i, 8, 3) * 10 }))
    };
    this.pods.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.pods.mesh);

    // ---- shard beacon light pillars (wayfinding, metaverse-style) ----
    if (arm.shards) {
      const beamGeo = new THREE.CylinderGeometry(0.35, 0.55, 26, 8, 1, true);
      beamGeo.translate(0, 13, 0);
      const beams = new THREE.InstancedMesh(beamGeo, holoMat(0x27b8e6, 0.10), arm.shards.items.length);
      arm.shards.items.forEach((s, i) => {
        this._dummy.position.set(s.x, s.y - 0.8, s.z);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.setScalar(1);
        this._dummy.updateMatrix();
        beams.setMatrixAt(i, this._dummy.matrix);
      });
      scene.add(beams);
    }

    // ---- dust motes around the player (atmosphere depth) ----
    {
      const N = 320;
      const pos = new Float32Array(N * 3);
      for (let i = 0; i < N; i++) {
        pos[i * 3] = (Math.random() - 0.5) * 60;
        pos[i * 3 + 1] = Math.random() * 30;
        pos[i * 3 + 2] = (Math.random() - 0.5) * 60;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
      this.motes = new THREE.Points(g, new THREE.PointsMaterial({
        color: 0x8fb8d8, size: 0.055, transparent: true, opacity: 0.5,
        blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true
      }));
      this.motes.frustumCulled = false;
      scene.add(this.motes);
    }

    // ---- meteors (night-side sky life) ----
    {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3).setUsage(THREE.DynamicDrawUsage));
      this.meteor = new THREE.Line(g, new THREE.LineBasicMaterial({
        color: 0xbfe8ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, fog: false
      }));
      this.meteor.frustumCulled = false;
      scene.add(this.meteor);
      this.meteorState = { t: -1, next: 6, from: new THREE.Vector3(), dir: new THREE.Vector3(), len: 0 };
    }
  }

  // returns prompt text when near unscanned heritage
  nearMonument(player) {
    for (const m of this.monuments) {
      if (this.scanned.has(m.kind)) continue;
      const dx = player.pos.x - m.x, dz = player.pos.z - m.z;
      if (dx * dx + dz * dz < 20 && player.pos.y < 8) return m;
    }
    return null;
  }

  update(dt, player, t, scanHeld, nightF) {
    const d = this._dummy;

    // monuments: slow rotation + scan channel
    for (const m of this.monuments) {
      m.mesh.rotation.y = t * 0.25;
      m.mesh.position.y = 0.1 + Math.sin(t * 0.8) * 0.15;
      const done = this.scanned.has(m.kind);
      m.mesh.material.opacity = done ? 0.12 : 0.30 + Math.sin(t * 2.2) * 0.06;
    }
    const near = this.nearMonument(player);
    if (near && scanHeld) {
      near.scanT += dt;
      if (near.scanT > 1.2) {
        this.scanned.add(near.kind);
        this.arm.sessionScans++;
        this.arm.earn(20, 30);
        this.arm.save();
        this.onEvent && this.onEvent('scan', LORE[near.kind]);
      }
    } else if (near) {
      near.scanT = Math.max(0, near.scanT - dt * 2);
    }

    // bio pods
    this.pods.items.forEach((s, i) => {
      if (!s.active) {
        if (t > s.respawnAt) s.active = true;
        else { d.scale.setScalar(0.001); d.position.set(s.x, -60, s.z); d.updateMatrix(); this.pods.mesh.setMatrixAt(i, d.matrix); return; }
      }
      d.position.set(s.x, s.y + Math.sin(t * 1.6 + s.phase) * 0.3, s.z);
      d.rotation.set(0, t * 1.2 + s.phase, 0);
      d.scale.setScalar(1 + Math.sin(t * 3 + s.phase) * 0.08);
      d.updateMatrix();
      this.pods.mesh.setMatrixAt(i, d.matrix);
      const dx = player.pos.x - s.x, dy = player.pos.y + 0.9 - s.y, dz = player.pos.z - s.z;
      if (dx * dx + dy * dy + dz * dz < 4.8) {
        s.active = false;
        s.respawnAt = t + 240;
        this.arm.sessionPods++;
        this.arm.earn(10, 12);
        this.arm.save();
        this.onEvent && this.onEvent('pod', this.arm.sessionPods);
      }
    });
    this.pods.mesh.instanceMatrix.needsUpdate = true;

    // dust motes drift with the player
    {
      const pos = this.motes.geometry.attributes.position;
      const arr = pos.array;
      const px = player.pos.x, py = player.pos.y, pz = player.pos.z;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i] += Math.sin(t * 0.3 + i) * 0.004;
        arr[i + 1] += 0.9 * dt * (0.3 + (i % 7) * 0.06);
        arr[i + 2] += Math.cos(t * 0.25 + i) * 0.004;
        // wrap around player
        if (arr[i + 1] > py + 28) arr[i + 1] = py - 4;
        else if (arr[i + 1] < py - 6) arr[i + 1] += 34;
        if (arr[i] < px - 30) arr[i] += 60; else if (arr[i] > px + 30) arr[i] -= 60;
        if (arr[i + 2] < pz - 30) arr[i + 2] += 60; else if (arr[i + 2] > pz + 30) arr[i + 2] -= 60;
      }
      pos.needsUpdate = true;
    }

    // meteors at night
    const M = this.meteorState;
    if (nightF > 0.35) {
      if (M.t < 0 && t > M.next) {
        M.t = 0;
        M.len = 0.9 + Math.random() * 0.8;
        M.from.set((Math.random() - 0.5) * 1600 + player.pos.x, 500 + Math.random() * 350, (Math.random() - 0.5) * 1600 + player.pos.z);
        M.dir.set(Math.random() - 0.5, -0.4 - Math.random() * 0.3, Math.random() - 0.5).normalize();
      }
      if (M.t >= 0) {
        M.t += dt;
        const k = M.t / M.len;
        const arr = this.meteor.geometry.attributes.position.array;
        const hx = M.from.x + M.dir.x * k * 900, hy = M.from.y + M.dir.y * k * 900, hz = M.from.z + M.dir.z * k * 900;
        arr[0] = hx; arr[1] = hy; arr[2] = hz;
        arr[3] = hx - M.dir.x * 90; arr[4] = hy - M.dir.y * 90; arr[5] = hz - M.dir.z * 90;
        this.meteor.geometry.attributes.position.needsUpdate = true;
        this.meteor.material.opacity = Math.sin(Math.min(1, k) * Math.PI) * 0.8;
        if (k >= 1) { M.t = -1; M.next = t + 4 + Math.random() * 10; this.meteor.material.opacity = 0; }
      }
    } else if (this.meteor.material.opacity > 0) {
      this.meteor.material.opacity = 0;
      M.t = -1;
    }
  }
}
