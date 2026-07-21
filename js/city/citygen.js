// citygen.js — builds the entire city from layout data.
// Instancing, merged batches, procedural windows, neon, metro, elevated roads,
// vehicles, rooftop props — all geometry registered 1:1 with ColliderWorld.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CITY } from '../config.js';
import { DISTRICT } from './layout.js';
import { mulberry32, hash2, lerp, clamp } from './rng.js';
import { SharedUniforms } from '../shared.js';

const V = THREE.Vector3;

// ---------- canvas texture helpers ----------
function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeGroundTexture() {
  const pitchPx = 256;
  const t = canvasTexture(pitchPx, pitchPx, (g, w, h) => {
    const lot = CITY.block / CITY.pitch; // 0.71
    const m = (1 - lot) / 2 * w;
    // street asphalt
    g.fillStyle = '#1b1f2e'; g.fillRect(0, 0, w, h);
    // lot
    g.fillStyle = '#111424'; g.fillRect(m, m, w - 2 * m, h - 2 * m);
    // sidewalk rim
    g.strokeStyle = '#1e2230'; g.lineWidth = 5;
    g.strokeRect(m, m, w - 2 * m, h - 2 * m);
    // lane dashes
    g.strokeStyle = '#3a3f52'; g.lineWidth = 2; g.setLineDash([14, 18]);
    g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2, m); g.moveTo(w / 2, h - m); g.lineTo(w / 2, h);
    g.moveTo(0, h / 2); g.lineTo(m, h / 2); g.moveTo(w - m, h / 2); g.lineTo(w, h / 2); g.stroke();
    g.setLineDash([]);
    // grime noise
    for (let i = 0; i < 300; i++) {
      g.fillStyle = `rgba(${20 + Math.random() * 30 | 0},${22 + Math.random() * 30 | 0},${34 + Math.random() * 40 | 0},0.25)`;
      g.fillRect(Math.random() * w, Math.random() * h, 3 + Math.random() * 8, 3 + Math.random() * 8);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

const NEON_TEXTS = [
  ['LUNAR DOCKS', '#22e6ff'], ['DEEPTECHX', '#ff2bd6'], ['ORBITAL HAB', '#ff9f1c'],
  ['O₂ FARM', '#7dff9b'], ['SPACEPORT 07', '#22e6ff'], ['MARS LINK', '#ff5da2'],
  ['新地球 COLONY', '#ffd166'], ['EARTH·VIEW', '#22e6ff'], ['ZERO-G GYM', '#ff2bd6'],
  ['ROVER RENTAL', '#ffb347'], ['DUST BAR 砂塵', '#ff9f1c'], ['NOVA MOTEL', '#ff5da2']
];

function makeSignTexture(text, color) {
  return canvasTexture(512, 192, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.font = `bold ${text.length > 8 ? 56 : 84}px "Segoe UI", "Microsoft YaHei", sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = color; g.shadowBlur = 34;
    g.fillStyle = color;
    g.fillText(text, w / 2, h / 2);
    g.shadowBlur = 10; g.fillStyle = '#ffffff';
    g.globalAlpha = 0.85; g.fillText(text, w / 2, h / 2);
  });
}

function makeGlowTexture() {
  const t = canvasTexture(128, 128, (g, w, h) => {
    const r = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    r.addColorStop(0, 'rgba(255,190,120,0.85)');
    r.addColorStop(0.5, 'rgba(255,140,60,0.25)');
    r.addColorStop(1, 'rgba(255,120,40,0)');
    g.fillStyle = r; g.fillRect(0, 0, w, h);
  });
  return t;
}

function makeAdTexture(lines, color) {
  return canvasTexture(512, 512, (g, w, h) => {
    g.fillStyle = '#070a18'; g.fillRect(0, 0, w, h);
    g.strokeStyle = color; g.lineWidth = 10; g.strokeRect(12, 12, w - 24, h - 24);
    g.font = 'bold 92px "Segoe UI","Microsoft YaHei",sans-serif';
    g.textAlign = 'center';
    lines.forEach((ln, i) => {
      g.shadowColor = color; g.shadowBlur = 30; g.fillStyle = color;
      g.fillText(ln, w / 2, 150 + i * 130);
      g.shadowBlur = 6; g.fillStyle = '#fff'; g.globalAlpha = 0.8;
      g.fillText(ln, w / 2, 150 + i * 130); g.globalAlpha = 1;
    });
  });
}

// ---------- building shader (procedural lit windows, merged geometry) ----------
function makeBuildingMaterial() {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, vertexColors: true, roughness: 0.82, metalness: 0.25
  });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = SharedUniforms.uTime;
    sh.uniforms.uNight = SharedUniforms.uNight;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aSeed; attribute vec3 aWin; attribute vec3 aLocal; attribute vec3 aSize;
        varying float vSeed; varying vec3 vWin; varying vec3 vLocal; varying vec3 vSize; varying vec3 vWN; varying float vDist;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSeed = aSeed; vWin = aWin; vLocal = aLocal; vSize = aSize; vWN = normal;
        vDist = length((modelViewMatrix * vec4(transformed, 1.0)).xyz);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime; uniform float uNight;
        varying float vSeed; varying vec3 vWin; varying vec3 vLocal; varying vec3 vSize; varying vec3 vWN; varying float vDist;
        float winHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      {
        vec3 wn = normalize(vWN);
        vec3 em = vec3(0.0);
        if (abs(wn.y) < 0.5) {
          float u = abs(wn.x) > 0.5 ? vLocal.z : vLocal.x;
          float colW = 2.7, floorH = 3.4;
          float cu = u / colW + (abs(wn.x) > 0.5 ? 0.0 : 47.31);
          float cv = vLocal.y / floorH;
          vec2 cell = vec2(floor(cu), floor(cv));
          vec2 f = vec2(fract(cu), fract(cv));
          float win = step(0.16, f.x) * step(f.x, 0.84) * step(0.24, f.y) * step(f.y, 0.78);
          float h1 = winHash(cell + vSeed);
          float lit = step(1.0 - vWin.x * vWin.z, h1);
          vec3 warm = vec3(1.0, 0.52, 0.18); vec3 cool = vec3(0.45, 0.78, 1.0);
          vec3 wc = mix(warm, cool, step(0.55, fract(h1 * 7.31 + vWin.y)));
          wc *= 0.7 + 0.6 * fract(h1 * 13.7); // per-window brightness variation
          float flick = 0.85 + 0.15 * sin(uTime * (0.6 + h1 * 2.0) + h1 * 40.0);
          em = wc * win * lit * (0.26 + uNight * 1.55) * flick;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.045, 0.09), win * (1.0 - lit) * 0.75);
          // corner trim neon
          float ex = min(vLocal.x + vSize.x * 0.5, vSize.x * 0.5 - vLocal.x);
          float ez = min(vLocal.z + vSize.z * 0.5, vSize.z * 0.5 - vLocal.z);
          float corner = (1.0 - step(0.4, ex)) * (1.0 - step(0.4, ez));
          vec3 trimCol = mix(vec3(1.0, 0.17, 0.84), vec3(0.13, 0.9, 1.0), step(0.5, fract(vSeed * 0.617)));
          if (fract(vSeed * 0.733) > 0.72) trimCol = vec3(1.0, 0.62, 0.15);
          em += trimCol * corner * (0.25 + uNight * 1.5) * vWin.z;
          float rim = step(vSize.y - 0.9, vLocal.y);
          em += trimCol * rim * (0.25 + uNight * 0.9) * vWin.z;
        }
        // ground-level fake AO
        diffuseColor.rgb *= 0.45 + 0.55 * smoothstep(0.0, 26.0, vLocal.y);
        // distance de-moiré: fade window detail into soft glow far away
        em *= 0.30 + 0.70 * (1.0 - smoothstep(220.0, 650.0, vDist));
        totalEmissiveRadiance += em;
      }`);
  };
  return mat;
}

const DISTRICT_COLORS = {
  [DISTRICT.DOWNTOWN]:  [0x2a3245, 0x232b3d, 0x313a52],
  [DISTRICT.MIDTOWN]:   [0x323748, 0x3a3f52, 0x2b3040],
  [DISTRICT.OUTER]:     [0x3c3a44, 0x45424e, 0x36343e],
  [DISTRICT.SLUMS]:     [0x4a3a30, 0x54443a, 0x3e332c],
  [DISTRICT.INDUSTRIAL]:[0x3a4440, 0x424e48, 0x353e3a]
};

// ---------- main build ----------
export function buildCity(layout, colliders) {
  const group = new THREE.Group();
  const rng = mulberry32(CITY.seed ^ 0x5f3759df);
  const pitch = CITY.pitch, N = CITY.blocks, half = (N - 1) / 2;
  const bounds = layout.bounds;

  // ===== buildings merged per 4x4-block chunk =====
  const buildingMat = makeBuildingMaterial();
  const chunks = []; // {mesh, cx, cz}
  const chunkMap = new Map();
  const tmpColor = new THREE.Color();

  const getChunk = (bx, bz) => {
    const k = bx + ',' + bz;
    let c = chunkMap.get(k);
    if (!c) { c = { geos: [], cx: bx * 4 * pitch - 2 * pitch, cz: bz * 4 * pitch - 2 * pitch }; chunkMap.set(k, c); }
    return c;
  };

  for (const b of layout.buildings) {
    const g = new THREE.BoxGeometry(b.w, b.h, b.d);
    g.translate(0, b.h / 2, 0);
    const n = g.attributes.position.count;
    const seed = (b.seed % 1000) / 100;
    const aSeed = new Float32Array(n).fill(seed);
    const aWin = new Float32Array(n * 3);
    const aLocal = new Float32Array(n * 3);
    const aSize = new Float32Array(n * 3);
    const color = new Float32Array(n * 3);
    const palette = DISTRICT_COLORS[b.district];
    tmpColor.setHex(palette[(b.seed % palette.length)]);
    tmpColor.offsetHSL(0, 0, (hash2(b.seed, 3) - 0.5) * 0.06);
    const litRatio = b.district === DISTRICT.SLUMS ? 0.35 : b.district === DISTRICT.DOWNTOWN ? 0.62 : 0.5;
    const dens = b.district === DISTRICT.DOWNTOWN ? 1 : 0.55 + hash2(b.seed, 5) * 0.45;
    const pos = g.attributes.position;
    for (let i = 0; i < n; i++) {
      aWin[i * 3] = litRatio; aWin[i * 3 + 1] = hash2(b.seed, 7); aWin[i * 3 + 2] = dens;
      aLocal[i * 3] = pos.getX(i); aLocal[i * 3 + 1] = pos.getY(i); aLocal[i * 3 + 2] = pos.getZ(i);
      aSize[i * 3] = b.w; aSize[i * 3 + 1] = b.h; aSize[i * 3 + 2] = b.d;
      color[i * 3] = tmpColor.r; color[i * 3 + 1] = tmpColor.g; color[i * 3 + 2] = tmpColor.b;
    }
    g.setAttribute('aSeed', new THREE.BufferAttribute(aSeed, 1));
    g.setAttribute('aWin', new THREE.BufferAttribute(aWin, 3));
    g.setAttribute('aLocal', new THREE.BufferAttribute(aLocal, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(aSize, 3));
    g.setAttribute('color', new THREE.BufferAttribute(color, 3));
    g.translate(b.x, 0, b.z);
    const bi = Math.floor((b.x / pitch + half) / 4), bj = Math.floor((b.z / pitch + half) / 4);
    getChunk(bi, bj).geos.push(g);
    colliders.addBox(b.x - b.w / 2, 0, b.z - b.d / 2, b.x + b.w / 2, b.h, b.z + b.d / 2, 'building');
  }

  for (const c of chunkMap.values()) {
    const merged = mergeGeometries(c.geos, false);
    c.geos.forEach(g => g.dispose());
    const mesh = new THREE.Mesh(merged, buildingMat);
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    chunks.push({ mesh, cx: c.cx, cz: c.cz });
  }

  // ===== ground =====
  const groundTex = makeGroundTexture();
  const groundSize = (N + 8) * pitch; // integer multiple of pitch → streets align
  groundTex.repeat.set(N + 8, N + 8);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(groundSize, groundSize),
    new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.94, metalness: 0.05, color: 0xaab4d8 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = 0;
  group.add(ground);

  // ===== emissive curb strips along streets =====
  {
    const geos = [];
    const cols = [];
    const palette = [[0.13, 0.9, 1.0], [1.0, 0.17, 0.84], [1.0, 0.62, 0.15]];
    const len = bounds + 120;
    for (let i = 0; i <= N; i++) {
      const c = (i - half - 0.5) * pitch;
      const col = palette[i % 3];
      for (const off of [-CITY.street / 2 + 0.6, CITY.street / 2 - 0.6]) {
        const gx = new THREE.BoxGeometry(0.35, 0.14, len);
        gx.translate(c + off, 0.07, 0); geos.push(gx);
        const gz = new THREE.BoxGeometry(len, 0.14, 0.35);
        gz.translate(0, 0.071, c + off); geos.push(gz);
        for (let k = 0; k < 2; k++) cols.push(col);
      }
    }
    const merged = mergeGeometries(geos, false);
    geos.forEach(g => g.dispose());
    const n = merged.attributes.position.count;
    const colAttr = new Float32Array(n * 3);
    // colors per source box (24 verts each)
    let v = 0;
    for (let i = 0; i < cols.length; i++) {
      for (let k = 0; k < 24; k++) {
        colAttr[v * 3] = cols[i][0]; colAttr[v * 3 + 1] = cols[i][1]; colAttr[v * 3 + 2] = cols[i][2]; v++;
      }
    }
    merged.setAttribute('color', new THREE.BufferAttribute(colAttr, 3));
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: true });
    m.color.setScalar(1.6);
    const mesh = new THREE.Mesh(merged, m);
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }

  // ===== elevated highway ring + spokes =====
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x232733, roughness: 0.9, metalness: 0.1 });
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x2c3140, roughness: 0.85 });
  const railGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 1.4, 1.6) });
  {
    const roadGeos = [], pillarGeos = [], railGeos = [];
    const R = layout.elev.ring.radius, Y = layout.elev.ring.y, W = layout.elev.ring.width;
    const SEG = 64;
    const segLen = 2 * Math.PI * R / SEG + 1.2;
    const addRotCollider = (cx, cy, cz, l, h, w, rot) => {
      const cs = Math.abs(Math.cos(rot)), sn = Math.abs(Math.sin(rot));
      const ex = (l / 2) * cs + (w / 2) * sn, ez = (l / 2) * sn + (w / 2) * cs;
      colliders.addBox(cx - ex, cy - h / 2, cz - ez, cx + ex, cy + h / 2, cz + ez, 'road');
    };
    for (let i = 0; i < SEG; i++) {
      const a = i / SEG * Math.PI * 2;
      const x = Math.cos(a) * R, z = Math.sin(a) * R;
      const rot = -a + Math.PI / 2;
      const g = new THREE.BoxGeometry(segLen, 1.4, W);
      g.rotateY(rot); g.translate(x, Y, z); roadGeos.push(g);
      addRotCollider(x, Y, z, segLen, 1.4, W, rot);
      // edge glow rails
      for (const side of [-1, 1]) {
        const rg = new THREE.BoxGeometry(segLen, 0.22, 0.22);
        rg.translate(0, 0.85, side * (W / 2 - 0.3));
        rg.rotateY(rot); rg.translate(x, Y, z); railGeos.push(rg);
      }
      if (i % 2 === 0) {
        const pg = new THREE.BoxGeometry(3, Y, 3);
        pg.translate(x, Y / 2, z); pillarGeos.push(pg);
        colliders.addBox(x - 1.5, 0, z - 1.5, x + 1.5, Y, z + 1.5, 'pillar');
      }
    }
    // spokes (axis-aligned → exact colliders)
    for (const s of layout.elev.spokes) {
      const dirx = Math.round(Math.cos(s.angle)), dirz = Math.round(Math.sin(s.angle));
      const mid = (s.fromR + s.toR) / 2, L = s.toR - s.fromR;
      const cx = dirx * mid, cz = dirz * mid;
      const g = new THREE.BoxGeometry(dirx !== 0 ? L : s.width, 1.4, dirx !== 0 ? s.width : L);
      g.translate(cx, s.y, cz); roadGeos.push(g);
      colliders.addBox(cx - (dirx !== 0 ? L : s.width) / 2, s.y - 0.7, cz - (dirx !== 0 ? s.width : L) / 2,
                       cx + (dirx !== 0 ? L : s.width) / 2, s.y + 0.7, cz + (dirx !== 0 ? s.width : L) / 2, 'road');
      const nP = Math.floor(L / 30);
      for (let p = 1; p < nP; p++) {
        const px = dirx * (s.fromR + p * 30), pz = dirz * (s.fromR + p * 30);
        const pg = new THREE.BoxGeometry(2.6, s.y, 2.6);
        pg.translate(px, s.y / 2, pz); pillarGeos.push(pg);
        colliders.addBox(px - 1.3, 0, pz - 1.3, px + 1.3, s.y, pz + 1.3, 'pillar');
      }
    }
    const addMerged = (geos, mat) => {
      const mg = mergeGeometries(geos, false);
      geos.forEach(g => g.dispose());
      const mesh = new THREE.Mesh(mg, mat);
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
      return mesh;
    };
    addMerged(roadGeos, roadMat);
    addMerged(pillarGeos, pillarMat);
    addMerged(railGeos, railGlowMat);
  }

  // ===== metro ring + train =====
  const train = { cars: null, glow: null, angle: 0 };
  {
    const trackGeos = [], gantryGeos = [];
    const R = layout.metro.radius, Y = layout.metro.y;
    const SEG = 48;
    const segLen = 2 * Math.PI * R / SEG + 0.8;
    for (let i = 0; i < SEG; i++) {
      const a = i / SEG * Math.PI * 2;
      const x = Math.cos(a) * R, z = Math.sin(a) * R;
      const rot = -a + Math.PI / 2;
      const g = new THREE.BoxGeometry(segLen, 0.9, 4.6);
      g.rotateY(rot); g.translate(x, Y, z); trackGeos.push(g);
      const cs = Math.abs(Math.cos(rot)), sn = Math.abs(Math.sin(rot));
      const ex = (segLen / 2) * cs + 2.3 * sn, ez = (segLen / 2) * sn + 2.3 * cs;
      colliders.addBox(x - ex, Y - 0.45, z - ez, x + ex, Y + 0.45, z + ez, 'metro');
      if (i % 3 === 0) {
        for (const side of [-1, 1]) {
          const px = x + Math.cos(a) * side * 3.4, pz = z + Math.sin(a) * side * 3.4;
          const pg = new THREE.BoxGeometry(0.9, Y, 0.9);
          pg.translate(px, Y / 2, pz); gantryGeos.push(pg);
          colliders.addBox(px - 0.45, 0, pz - 0.45, px + 0.45, Y, pz + 0.45, 'pillar');
        }
        const beam = new THREE.BoxGeometry(0.7, 0.7, 7.6);
        beam.rotateY(Math.PI / 2 - a); beam.translate(x, Y + 1.2, z);
        gantryGeos.push(beam);
      }
    }
    const addMerged = (geos, mat) => {
      const mg = mergeGeometries(geos, false);
      geos.forEach(g => g.dispose());
      const mesh = new THREE.Mesh(mg, mat);
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    };
    addMerged(trackGeos, new THREE.MeshStandardMaterial({ color: 0x2a2f3e, roughness: 0.8, metalness: 0.4 }));
    addMerged(gantryGeos, pillarMat);

    // train: 6 cars + warm window strip
    const carGeo = new THREE.BoxGeometry(13, 3.1, 3.2);
    const glowGeo = new THREE.BoxGeometry(12.6, 1.0, 3.35);
    train.cars = new THREE.InstancedMesh(carGeo, new THREE.MeshStandardMaterial({ color: 0x39415c, roughness: 0.5, metalness: 0.7 }), 6);
    train.glow = new THREE.InstancedMesh(glowGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.1, 0.55) }), 6);
    train.cars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    train.glow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(train.cars, train.glow);
  }

  // ===== vehicles (instanced, lane-driven) =====
  const vehicles = { meshes: [], items: [] };
  {
    const carGeo = new THREE.BoxGeometry(3.8, 1.15, 1.9);
    const flyGeo = new THREE.BoxGeometry(4.6, 0.8, 1.7);
    const carMat = new THREE.MeshBasicMaterial({ toneMapped: true });
    const flyMat = new THREE.MeshBasicMaterial({ toneMapped: true });
    const counts = [70, 70, 60, 60, 50];
    const palette = [
      [2.2, 0.4, 1.6], [0.3, 1.8, 2.2], [2.2, 1.4, 0.4], [1.8, 1.9, 2.0], [2.0, 0.3, 0.4]
    ];
    layout.lanes.forEach((lane, li) => {
      const isFly = lane.kind === 'flyer';
      const mesh = new THREE.InstancedMesh(isFly ? flyGeo : carGeo, isFly ? flyMat : carMat, counts[li]);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      const items = [];
      for (let i = 0; i < counts[li]; i++) {
        items.push({ a0: rng() * Math.PI * 2, lane: li, jitter: (rng() - 0.5) * 1.6 });
        const c = palette[(rng() * palette.length) | 0];
        mesh.setColorAt(i, new THREE.Color(c[0], c[1], c[2]));
      }
      mesh.instanceColor.needsUpdate = true;
      group.add(mesh);
      vehicles.meshes.push(mesh);
      vehicles.items.push(items);
    });
  }

  // ===== neon signs (instanced per texture) =====
  const signMeshes = [];
  {
    const signMats = [];
    const signGeos = NEON_TEXTS.map(([text, color], i) => {
      const tex = makeSignTexture(text, color);
      const mat = makeSignMaterial(tex);
      signMats.push(mat);
      return { mat, placements: [] };
    });
    const srng = mulberry32(CITY.seed ^ 0xabcdef);
    for (const b of layout.buildings) {
      for (let s = 0; s < b.signs; s++) {
        const idx = (srng() * NEON_TEXTS.length) | 0;
        const face = (srng() * 4) | 0; // 0:+x 1:-x 2:+z 3:-z
        const sw = lerp(4, Math.min(13, (face < 2 ? b.d : b.w) * 0.85), srng());
        const sh = sw * 0.375;
        const sy = lerp(6, Math.max(8, Math.min(b.h - sh / 2 - 1, 46)), srng());
        if (sy + sh / 2 > b.h - 0.5) continue;
        let x = b.x, z = b.z, rotY = 0;
        if (face === 0) { x += b.w / 2 + 0.15; rotY = Math.PI / 2; }
        else if (face === 1) { x -= b.w / 2 + 0.15; rotY = -Math.PI / 2; }
        else if (face === 2) { z += b.d / 2 + 0.15; rotY = 0; }
        else { z -= b.d / 2 + 0.15; rotY = Math.PI; }
        signGeos[idx].placements.push({ x, y: sy, z, rotY, sw, sh, phase: srng() * 10 });
      }
    }
    const dummy = new THREE.Object3D();
    for (const sg of signGeos) {
      if (!sg.placements.length) continue;
      const geo = new THREE.PlaneGeometry(1, 1);
      const mesh = new THREE.InstancedMesh(geo, sg.mat, sg.placements.length);
      const phases = new Float32Array(sg.placements.length);
      sg.placements.forEach((p, i) => {
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.rotY, 0);
        dummy.scale.set(p.sw, p.sh, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        phases[i] = p.phase;
      });
      geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
      mesh.instanceMatrix.needsUpdate = true;
      group.add(mesh);
      signMeshes.push(mesh);
    }
  }

  // ===== rooftop props (instanced) =====
  {
    const towerGeo = makeWaterTowerGeo();
    const acGeo = new THREE.BoxGeometry(1.6, 0.9, 1.6);
    const antGeo = makeAntennaGeo();
    const placements = { tower: [], ac: [], ant: [] };
    const prng = mulberry32(CITY.seed ^ 0x1234abcd);
    for (const b of layout.buildings) {
      for (let p = 0; p < b.roofProps; p++) {
        const px = b.x + (prng() - 0.5) * (b.w - 4), pz = b.z + (prng() - 0.5) * (b.d - 4);
        const t = prng();
        const rec = { x: px, y: b.h, z: pz, rot: prng() * Math.PI * 2, s: 0.8 + prng() * 0.5 };
        if (t < 0.3 && b.h < 120) { placements.tower.push(rec); colliders.addBox(px - 1.4, b.h, pz - 1.4, px + 1.4, b.h + 5.4 * rec.s, pz + 1.4, 'prop'); }
        else if (t < 0.75) placements.ac.push(rec);
        else placements.ant.push(rec);
      }
    }
    const dummy = new THREE.Object3D();
    const addInst = (geo, mat, list) => {
      if (!list.length) return null;
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((p, i) => {
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.rot, 0);
        dummy.scale.setScalar(p.s);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      group.add(mesh);
      return mesh;
    };
    addInst(towerGeo, new THREE.MeshStandardMaterial({ color: 0x5a4a3a, roughness: 0.8 }), placements.tower);
    addInst(acGeo, new THREE.MeshStandardMaterial({ color: 0x4a5060, roughness: 0.7, metalness: 0.4 }), placements.ac);
    addInst(antGeo, new THREE.MeshStandardMaterial({ color: 0x30364a, roughness: 0.6, metalness: 0.6 }), placements.ant);
  }

  // ===== streetlights =====
  const glowUniforms = { map: { value: makeGlowTexture() } };
  let glowMat;
  {
    const poleGeo = new THREE.BoxGeometry(0.22, 7, 0.22);
    const headGeo = new THREE.BoxGeometry(0.9, 0.18, 0.3);
    const poles = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ color: 0x252a38, roughness: 0.7 }), layout.lights.length);
    const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.8, 1.3, 0.7) }), layout.lights.length);
    const dummy = new THREE.Object3D();
    layout.lights.forEach((l, i) => {
      dummy.position.set(l.x, 3.5, l.z); dummy.rotation.set(0, l.rot, 0); dummy.scale.setScalar(1);
      dummy.updateMatrix(); poles.setMatrixAt(i, dummy.matrix);
      dummy.position.set(l.x + Math.sin(l.rot) * 0.0 + 0.55, 6.9, l.z + Math.cos(l.rot) * 0.0);
      dummy.updateMatrix(); heads.setMatrixAt(i, dummy.matrix);
    });
    group.add(poles, heads);

    // warm light pools (additive decals, fade in at night)
    glowMat = new THREE.ShaderMaterial({
      uniforms: {
        map: glowUniforms.map,
        uNight: SharedUniforms.uNight
      },
      vertexShader: `
        varying vec2 vUv;
        void main(){
          vUv = uv;
          vec4 wp = instanceMatrix * vec4(position,1.0);
          gl_Position = projectionMatrix * modelViewMatrix * wp;
        }`,
      fragmentShader: `
        uniform sampler2D map; uniform float uNight; varying vec2 vUv;
        void main(){
          vec4 c = texture2D(map, vUv);
          gl_FragColor = vec4(c.rgb * uNight * 0.8, c.a * uNight);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    });
    const glowGeo = new THREE.PlaneGeometry(9, 9);
    const glows = new THREE.InstancedMesh(glowGeo, glowMat, layout.lights.length);
    layout.lights.forEach((l, i) => {
      dummy.position.set(l.x + 0.55, 0.05, l.z);
      dummy.rotation.set(-Math.PI / 2, 0, 0);
      dummy.updateMatrix();
      glows.setMatrixAt(i, dummy.matrix);
    });
    group.add(glows);
  }

  // ===== slum hanging wires =====
  if (layout.wires.length) {
    const pts = [];
    for (const w of layout.wires) {
      const SEG = 10;
      for (let i = 0; i < SEG; i++) {
        const t0 = i / SEG, t1 = (i + 1) / SEG;
        const sag = (tt) => Math.sin(tt * Math.PI) * 2.2;
        pts.push(
          lerp(w.x1, w.x2, t0), lerp(w.y1, w.y2, t0) - sag(t0), lerp(w.z1, w.z2, t0),
          lerp(w.x1, w.x2, t1), lerp(w.y1, w.y2, t1) - sag(t1), lerp(w.z1, w.z2, t1)
        );
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x0c0e18 }));
    group.add(lines);
  }

  // ===== big animated billboards on downtown towers =====
  const adMeshes = [];
  {
    const ads = [
      makeAdTexture(['DEEPTECHX', '新地球'], '#22e6ff'),
      makeAdTexture(['NEW', 'REALITY'], '#ff2bd6'),
      makeAdTexture(['KAFCADE', 'SECTOR 7'], '#ffb347')
    ];
    const tall = layout.buildings.filter(b => b.district === DISTRICT.DOWNTOWN && b.h > 120).slice(0, 3);
    tall.forEach((b, i) => {
      const tex = ads[i % ads.length];
      tex.wrapS = THREE.RepeatWrapping;
      const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: true });
      mat.color.setScalar(1.5);
      const w = Math.min(b.w * 0.9, 30);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, w), mat);
      const face = i % 2 ? 1 : -1;
      mesh.position.set(b.x + face * (b.w / 2 + 0.3), b.h * 0.72, b.z);
      mesh.rotation.y = face > 0 ? Math.PI / 2 : -Math.PI / 2;
      group.add(mesh);
      mesh.userData.adTex = tex;
      mesh.userData.adSpeed = 0.02 + i * 0.013;
      adMeshes.push(mesh);
    });
  }

  // ===== clutter (slums/industrial street props) =====
  if (layout.clutter.length) {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x4a4238, roughness: 0.9 }), layout.clutter.length);
    const dummy = new THREE.Object3D();
    layout.clutter.forEach((c, i) => {
      dummy.position.set(c.x, c.y + c.h / 2, c.z);
      dummy.scale.set(c.w, c.h, c.d);
      dummy.rotation.set(0, hash2(i, 9) * Math.PI, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    group.add(mesh);
  }

  // ===== landing pads (geotagged shard sites) =====
  const pads = [];
  {
    const padRng = mulberry32(CITY.seed ^ 0x77aa11);
    const candidates = layout.buildings.filter(b => b.h > 26 && b.h < 130 && b.w > 12 && b.d > 12);
    const ringGeo = new THREE.TorusGeometry(3.4, 0.16, 8, 28);
    ringGeo.rotateX(Math.PI / 2);
    const discGeo = new THREE.CircleGeometry(3.1, 24);
    discGeo.rotateX(-Math.PI / 2);
    const picked = [];
    for (let i = 0; i < candidates.length && picked.length < 18; i += 3) {
      const b = candidates[i];
      if (padRng() < 0.45) picked.push(b);
    }
    const rings = new THREE.InstancedMesh(ringGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 1.6, 1.8) }), picked.length);
    const discs = new THREE.InstancedMesh(discGeo, new THREE.MeshStandardMaterial({ color: 0x1a2233, roughness: 0.6, metalness: 0.6 }), picked.length);
    const dummy2 = new THREE.Object3D();
    picked.forEach((b, i) => {
      dummy2.position.set(b.x, b.h + 0.12, b.z);
      dummy2.rotation.set(0, 0, 0); dummy2.scale.setScalar(1);
      dummy2.updateMatrix();
      rings.setMatrixAt(i, dummy2.matrix);
      discs.setMatrixAt(i, dummy2.matrix);
      pads.push({ x: b.x, y: b.h + 0.4, z: b.z });
    });
    group.add(rings, discs);
  }

  // ===== per-frame update =====
  const dummy = new THREE.Object3D();
  const updateState = { cullTimer: 0 };

  function update(dt, t, playerPos, fogFar, chunkCull) {
    // train
    train.angle += dt * 16 / layout.metro.radius;
    for (let i = 0; i < 6; i++) {
      const a = train.angle - i * 0.045;
      const x = Math.cos(a) * layout.metro.radius, z = Math.sin(a) * layout.metro.radius;
      dummy.position.set(x, layout.metro.y + 2.1, z);
      dummy.rotation.set(0, -a + Math.PI / 2 + Math.PI, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      train.cars.setMatrixAt(i, dummy.matrix);
      train.glow.setMatrixAt(i, dummy.matrix);
    }
    train.cars.instanceMatrix.needsUpdate = true;
    train.glow.instanceMatrix.needsUpdate = true;

    // vehicles
    for (let li = 0; li < vehicles.meshes.length; li++) {
      const lane = layout.lanes[li], mesh = vehicles.meshes[li], items = vehicles.items[li];
      const n = mesh.count;
      for (let i = 0; i < n; i++) {
        const it = items[i];
        const a = it.a0 + (t * lane.speed / lane.radius) * lane.dir;
        const r = lane.radius + it.jitter;
        dummy.position.set(Math.cos(a) * r, lane.y, Math.sin(a) * r);
        dummy.rotation.set(0, -a - Math.PI / 2 + (lane.dir > 0 ? 0 : Math.PI), 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }

    // billboard scroll
    for (const o of adMeshes) o.userData.adTex.offset.x = (t * o.userData.adSpeed) % 1;

    // chunk distance culling (throttled)
    updateState.cullTimer -= dt;
    if (updateState.cullTimer <= 0) {
      updateState.cullTimer = 0.25;
      const maxD = fogFar * chunkCull;
      for (const c of chunks) {
        const dx = c.cx - playerPos.x, dz = c.cz - playerPos.z;
        c.mesh.visible = (dx * dx + dz * dz) < maxD * maxD;
      }
    }
  }

  function setVehicleDensity(f) {
    for (const mesh of vehicles.meshes) {
      mesh.count = Math.max(4, Math.floor(mesh.instanceMatrix.count * f));
    }
  }

  return { group, update, setVehicleDensity, chunks, buildingMat, pads };
}

// ---------- helpers ----------
function makeSignMaterial(tex) {
  const m = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      { map: { value: null }, uTime: { value: 0 }, uFlash: { value: 1 }, uNight: { value: 1 } }
    ]),
    vertexShader: `
      #include <common>
      #include <fog_pars_vertex>
      attribute float aPhase;
      varying vec2 vUv; varying float vPhase;
      void main(){
        vUv = uv; vPhase = aPhase;
        #ifdef USE_INSTANCING
          vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position,1.0);
        #else
          vec4 mvPosition = modelViewMatrix * vec4(position,1.0);
        #endif
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      #include <common>
      #include <fog_pars_fragment>
      uniform sampler2D map; uniform float uTime, uFlash, uNight;
      varying vec2 vUv; varying float vPhase;
      void main(){
        vec4 c = texture2D(map, vUv);
        if (c.a < 0.06) discard;
        float fl = 0.78 + 0.22 * sin(uTime * (5.0 + fract(vPhase) * 4.0) + vPhase * 23.0);
        float drop = step(0.08, fract(sin(floor(uTime * 0.6 + vPhase) * 12.99) * 78.23));
        float flick = mix(1.0, fl * drop, uFlash);
        vec3 col = c.rgb * flick * (0.5 + 1.1 * uNight) * 2.1;
        gl_FragColor = vec4(col, c.a);
        #include <fog_fragment>
      }`,
    transparent: true, side: THREE.DoubleSide, fog: true, depthWrite: true
  });
  m.uniforms.map.value = tex;
  return m;
}

function makeWaterTowerGeo() {
  const parts = [];
  const tank = new THREE.CylinderGeometry(1.5, 1.5, 2.4, 10);
  tank.translate(0, 3.6, 0); parts.push(tank);
  const roof = new THREE.ConeGeometry(1.65, 1.0, 10);
  roof.translate(0, 5.3, 0); parts.push(roof);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + Math.PI / 4;
    const leg = new THREE.BoxGeometry(0.22, 2.6, 0.22);
    leg.translate(Math.cos(a) * 1.15, 1.3, Math.sin(a) * 1.15);
    parts.push(leg);
  }
  const g = mergeGeometries(parts, false);
  parts.forEach(p => p.dispose());
  return g;
}

function makeAntennaGeo() {
  const parts = [];
  const mast = new THREE.CylinderGeometry(0.06, 0.12, 7, 5);
  mast.translate(0, 3.5, 0); parts.push(mast);
  const cross = new THREE.BoxGeometry(1.6, 0.08, 0.08);
  cross.translate(0, 5.2, 0); parts.push(cross);
  const cross2 = new THREE.BoxGeometry(1.0, 0.08, 0.08);
  cross2.translate(0, 6.2, 0); parts.push(cross2);
  const g = mergeGeometries(parts, false);
  parts.forEach(p => p.dispose());
  return g;
}

// patch: sign materials need shared uniforms bound post-merge (merge clones values)
export function bindSignUniforms(city) {
  city.group.traverse(o => {
    if (o.material && o.material.uniforms && o.material.uniforms.uTime) {
      o.material.uniforms.uTime = SharedUniforms.uTime;
      o.material.uniforms.uNight = SharedUniforms.uNight;
      o.material.uniforms.uFlash = SharedUniforms.uFlash;
    }
  });
}
