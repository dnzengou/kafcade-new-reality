// layout.js — data-driven city plan. Pure data, no rendering: every mesh in
// citygen is generated from these arrays. Deterministic from CITY.seed.

import { CITY } from '../config.js';
import { mulberry32, hash2, lerp, clamp } from './rng.js';

export const DISTRICT = Object.freeze({ DOWNTOWN: 0, MIDTOWN: 1, OUTER: 2, SLUMS: 3, INDUSTRIAL: 4 });

export function generateLayout() {
  const rng = mulberry32(CITY.seed);
  const N = CITY.blocks, pitch = CITY.pitch, block = CITY.block;
  const half = (N - 1) / 2;

  const buildings = [];   // {x,z,w,d,h,district,seed,signs,roofProps}
  const clutter = [];     // slum/prop boxes {x,z,w,d,h,y}
  const wires = [];       // hanging wire endpoints {x1,y1,z1,x2,y2,z2}

  const districtAt = (ix, iz) => {
    const dx = ix - half, dz = iz - half;
    const cheb = Math.max(Math.abs(dx), Math.abs(dz));
    if (dx > 5 && dz < -1 && cheb > 5) return DISTRICT.SLUMS;
    if (dx < -5 && dz > 1 && cheb > 5) return DISTRICT.INDUSTRIAL;
    if (cheb <= 4) return DISTRICT.DOWNTOWN;
    if (cheb <= 8) return DISTRICT.MIDTOWN;
    return DISTRICT.OUTER;
  };

  for (let ix = 0; ix < N; ix++) {
    for (let iz = 0; iz < N; iz++) {
      const district = districtAt(ix, iz);
      const cx = (ix - half) * pitch, cz = (iz - half) * pitch;
      const r = mulberry32((ix * 73856093 ^ iz * 19349663 ^ CITY.seed) >>> 0);

      // Skip lots under the metro ring plaza & central spawn tower block
      const isSpawn = (ix === Math.round(half) && iz === Math.round(half));

      if (district === DISTRICT.DOWNTOWN || district === DISTRICT.MIDTOWN) {
        // 1 landmark tower per block (downtown) or 2 (midtown)
        const count = isSpawn ? 1 : (district === DISTRICT.DOWNTOWN ? (r() < 0.25 ? 2 : 1) : 2);
        for (let b = 0; b < count; b++) {
          const w = count === 1 ? lerp(26, block - 4, r()) : lerp(14, 20, r());
          const d = count === 1 ? lerp(26, block - 4, r()) : lerp(14, 20, r());
          const ox = count === 1 ? 0 : (b === 0 ? -1 : 1) * (block / 4 + r() * 3);
          const oz = count === 1 ? 0 : (r() - 0.5) * 10;
          let h;
          const nearSpawn = Math.max(Math.abs(ix - half), Math.abs(iz - half)) <= 1.5;
          if (isSpawn) h = 78; // spawn rooftop plaza
          else if (nearSpawn && district === DISTRICT.DOWNTOWN) h = lerp(34, 58, r()); // open sightlines around spawn
          else if (district === DISTRICT.DOWNTOWN) {
            const t = 1 - Math.max(Math.abs(ix - half), Math.abs(iz - half)) / 5;
            h = lerp(90, 225, Math.pow(r(), 1.6)) * (0.55 + 0.45 * t);
          } else h = lerp(38, 115, r());
          buildings.push({
            x: cx + ox, z: cz + oz, w, d, h, district,
            seed: (r() * 1e9) | 0,
            signs: district === DISTRICT.DOWNTOWN ? 2 + (r() * 3 | 0) : 1 + (r() * 2 | 0),
            roofProps: h < 140 ? 1 + (r() * 3 | 0) : (r() < 0.4 ? 1 : 0)
          });
        }
      } else if (district === DISTRICT.SLUMS) {
        // dense low irregular stacks
        const count = 3 + (r() * 3 | 0);
        for (let b = 0; b < count; b++) {
          const w = lerp(7, 16, r()), d = lerp(7, 16, r()), h = lerp(5, 20, Math.pow(r(), 1.4));
          buildings.push({
            x: cx + (r() - 0.5) * (block - w), z: cz + (r() - 0.5) * (block - d),
            w, d, h, district, seed: (r() * 1e9) | 0,
            signs: r() < 0.6 ? 1 : 0, roofProps: r() < 0.7 ? 1 + (r() * 2 | 0) : 0
          });
        }
        // clutter crates & shacks in gaps
        for (let c = 0; c < 6; c++) {
          clutter.push({
            x: cx + (r() - 0.5) * block, z: cz + (r() - 0.5) * block,
            w: lerp(1, 3.4, r()), d: lerp(1, 3.4, r()), h: lerp(0.8, 3.2, r()), y: 0
          });
        }
        // hanging wires between stacks
        if (r() < 0.75) {
          wires.push({
            x1: cx - block * 0.3, y1: lerp(6, 14, r()), z1: cz + (r() - 0.5) * block,
            x2: cx + block * 0.3, y2: lerp(6, 14, r()), z2: cz + (r() - 0.5) * block
          });
        }
      } else if (district === DISTRICT.INDUSTRIAL) {
        const count = 1 + (r() * 2 | 0);
        for (let b = 0; b < count; b++) {
          const w = lerp(18, block - 6, r()), d = lerp(18, block - 6, r()), h = lerp(14, 42, r());
          buildings.push({
            x: cx + (r() - 0.5) * 8, z: cz + (r() - 0.5) * 8,
            w, d, h, district, seed: (r() * 1e9) | 0,
            signs: r() < 0.5 ? 1 : 0, roofProps: 1 + (r() * 3 | 0)
          });
        }
        for (let c = 0; c < 4; c++) {
          clutter.push({
            x: cx + (r() - 0.5) * block, z: cz + (r() - 0.5) * block,
            w: lerp(1.4, 4, r()), d: lerp(1.4, 4, r()), h: lerp(1, 3.6, r()), y: 0
          });
        }
      } else { // OUTER
        const count = 2 + (r() * 2 | 0);
        for (let b = 0; b < count; b++) {
          const w = lerp(12, 24, r()), d = lerp(12, 24, r()), h = lerp(16, 52, r());
          buildings.push({
            x: cx + (r() - 0.5) * (block - w), z: cz + (r() - 0.5) * (block - d),
            w, d, h, district, seed: (r() * 1e9) | 0,
            signs: r() < 0.7 ? 1 : 0, roofProps: r() < 0.5 ? 1 : 0
          });
        }
      }
    }
  }

  // ---- Elevated highway ring + spokes (y=14) ----
  const elev = { ring: { radius: 8 * pitch, y: 14, width: 12 }, spokes: [] };
  for (let a = 0; a < 4; a++) {
    const ang = a * Math.PI / 2 + Math.PI / 4;
    elev.spokes.push({ angle: ang, fromR: 2.2 * pitch, toR: 8 * pitch, y: 14, width: 9 });
  }
  // ---- Metro ring (y=24) with gantry + train path ----
  const metro = { radius: 5.2 * pitch, y: 24 };

  // ---- Vehicle lanes ----
  const lanes = [
    { type: 'ring', radius: elev.ring.radius - 2.4, y: 14.9, speed: 26, dir: 1, kind: 'car' },
    { type: 'ring', radius: elev.ring.radius + 2.4, y: 14.9, speed: 30, dir: -1, kind: 'car' },
    { type: 'ring', radius: 300, y: 95, speed: 40, dir: 1, kind: 'flyer' },
    { type: 'ring', radius: 430, y: 135, speed: 48, dir: -1, kind: 'flyer' },
    { type: 'ring', radius: 200, y: 160, speed: 55, dir: 1, kind: 'flyer' }
  ];

  // ---- Spawn point: rooftop of central tower (block 12,12 → world 31,31) ----
  const spawn = { x: 31, z: 31, y: 78 };

  // ---- Streetlights along street grid (sampled) ----
  const lights = [];
  for (let i = 0; i <= N; i += 1) {
    const c = (i - half - 0.5) * pitch;
    for (let j = 0; j < N; j += 2) {
      const along = (j - half) * pitch;
      if (hash2(i, j, 7) < 0.8) lights.push({ x: c + 7.4, z: along, rot: Math.PI });
      if (hash2(j, i, 13) < 0.8) lights.push({ x: along, z: c - 7.4, rot: 0 });
    }
  }

  return { buildings, clutter, wires, elev, metro, lanes, spawn, lights, bounds: N * pitch };
}
