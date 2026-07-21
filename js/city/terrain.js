// terrain.js — DEM-style terrain ring around the colony (deck: "Digital
// Elevation Models provide terrain height data"). Value-noise dunes + craters.
// Visual mesh + coarse AABB colliders so players can land and walk on dunes.

import * as THREE from 'three';
import { hash2, lerp, clamp, smoothstep } from './rng.js';

const SIZE = 5200;        // full span of terrain mesh
const SEGS = 150;
const INNER = 880;        // flat apron under the city
const OUTER = 1450;       // dunes reach full height here

function vnoise(x, z, seed) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const sx = xf * xf * (3 - 2 * xf), sz = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi, seed), b = hash2(xi + 1, zi, seed);
  const c = hash2(xi, zi + 1, seed), d = hash2(xi + 1, zi + 1, seed);
  return lerp(lerp(a, b, sx), lerp(c, d, sx), sz);
}

const CRATERS = [];
for (let i = 0; i < 7; i++) {
  const a = hash2(i, 1, 77) * Math.PI * 2;
  const r = 1150 + hash2(i, 2, 77) * 1100;
  CRATERS.push({
    x: Math.cos(a) * r, z: Math.sin(a) * r,
    radius: 70 + hash2(i, 3, 77) * 90, depth: 7 + hash2(i, 4, 77) * 6
  });
}

export function terrainHeight(x, z) {
  const r = Math.hypot(x, z);
  const ramp = smoothstep(INNER, OUTER, r);
  if (ramp <= 0) return 0;
  const n1 = vnoise(x * 0.004, z * 0.004, 11) * 30;
  const n2 = vnoise(x * 0.013, z * 0.013, 23) * 10;
  const n3 = vnoise(x * 0.045, z * 0.045, 37) * 3.5;
  let h = ramp * (n1 + n2 + n3);
  for (const c of CRATERS) {
    const d = Math.hypot(x - c.x, z - c.z) / c.radius;
    if (d < 1.0) h -= c.depth * Math.cos(d * Math.PI * 0.5) * ramp;      // bowl
    else if (d < 1.25) h += c.depth * 0.45 * (1 - (d - 1) / 0.25) * ramp; // rim
  }
  return Math.max(h, -9);
}

export function buildTerrain(colliders) {
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEGS, SEGS);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cRock = new THREE.Color(0x4a4e5c), cReg = new THREE.Color(0x6d7281);
  const cDust = new THREE.Color(0x7d6a5c), cRim = new THREE.Color(0x8d93a5);
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = terrainHeight(x, z);
    pos.setY(i, h - 0.25);
    const r = Math.hypot(x, z);
    const t = clamp(h / 34, 0, 1);
    tmp.copy(cReg).lerp(cRock, t);
    const dust = vnoise(x * 0.008, z * 0.008, 51);
    tmp.lerp(cDust, dust * 0.35);
    if (h < 1.5 && r > INNER) tmp.lerp(cRim, 0.3); // bright crater floors/rims
    colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1.0, metalness: 0.0
  }));
  mesh.matrixAutoUpdate = false;

  // coarse walkable colliders for dune cells within reach
  const CELL = 32, REACH = 1750;
  for (let x = -REACH; x <= REACH; x += CELL) {
    for (let z = -REACH; z <= REACH; z += CELL) {
      if (Math.hypot(x, z) < INNER - CELL) continue;
      if (Math.hypot(x, z) > REACH) continue;
      const h = terrainHeight(x + CELL / 2, z + CELL / 2);
      if (h > 2.5) colliders.addBox(x, -9, z, x + CELL, h, z + CELL, 'terrain');
    }
  }
  return mesh;
}
