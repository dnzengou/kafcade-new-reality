// colliders.js — real collision geometry: AABB world + spatial hash + slab raycasts.
// Every rendered building/road/pillar registers its exact box here, so physics,
// anchors, zip targets, wall detection and camera obstruction all validate
// against the same geometry the player sees.

export class ColliderWorld {
  constructor(cellSize = 32) {
    this.cell = cellSize;
    this.map = new Map();      // "cx,cz" -> array of box indices
    this.boxes = [];           // {minX,minY,minZ,maxX,maxY,maxZ,tag}
    this.groundY = 0;          // base street level
  }

  _key(cx, cz) { return cx + ',' + cz; }

  addBox(minX, minY, minZ, maxX, maxY, maxZ, tag = 'building') {
    const b = { minX, minY, minZ, maxX, maxY, maxZ, tag };
    const idx = this.boxes.length;
    this.boxes.push(b);
    const c = this.cell;
    const x0 = Math.floor(minX / c), x1 = Math.floor(maxX / c);
    const z0 = Math.floor(minZ / c), z1 = Math.floor(maxZ / c);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const k = this._key(x, z);
      let arr = this.map.get(k);
      if (!arr) { arr = []; this.map.set(k, arr); }
      arr.push(idx);
    }
    return idx;
  }

  // Gather candidate box indices near a segment (cheap broadphase)
  _candidatesAlong(ox, oy, oz, dx, dy, dz, len, pad, out) {
    out.length = 0;
    const c = this.cell;
    const steps = Math.max(1, Math.ceil(len / c));
    const seen = this._seen || (this._seen = new Set());
    seen.clear();
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * len;
      const cx = Math.floor((ox + dx * t) / c), cz = Math.floor((oz + dz * t) / c);
      for (let x = cx - pad; x <= cx + pad; x++) for (let z = cz - pad; z <= cz + pad; z++) {
        const arr = this.map.get(this._key(x, z));
        if (arr) for (const idx of arr) if (!seen.has(idx)) { seen.add(idx); out.push(idx); }
      }
    }
    return out;
  }

  // Slab raycast vs all candidate boxes. Returns {t, nx,ny,nz, box} or null.
  raycast(ox, oy, oz, dx, dy, dz, maxDist) {
    const cand = this._candidatesAlong(ox, oy, oz, dx, dy, dz, maxDist, 1, this._cand || (this._cand = []));
    let bestT = maxDist, hit = null;
    const inv = { x: 1 / (dx || 1e-9), y: 1 / (dy || 1e-9), z: 1 / (dz || 1e-9) };
    for (let i = 0; i < cand.length; i++) {
      const b = this.boxes[cand[i]];
      let t1 = (b.minX - ox) * inv.x, t2 = (b.maxX - ox) * inv.x;
      let tmin = Math.min(t1, t2), tmax = Math.max(t1, t2), axis = 0, sign = inv.x > 0 ? -1 : 1;
      t1 = (b.minY - oy) * inv.y; t2 = (b.maxY - oy) * inv.y;
      let tymin = Math.min(t1, t2), tymax = Math.max(t1, t2);
      if (tymin > tmin) { tmin = tymin; axis = 1; sign = inv.y > 0 ? -1 : 1; }
      tmax = Math.min(tmax, tymax);
      t1 = (b.minZ - oz) * inv.z; t2 = (b.maxZ - oz) * inv.z;
      const tzmin = Math.min(t1, t2), tzmax = Math.max(t1, t2);
      if (tzmin > tmin) { tmin = tzmin; axis = 2; sign = inv.z > 0 ? -1 : 1; }
      tmax = Math.min(tmax, tzmax);
      if (tmax >= tmin && tmin >= 0 && tmin < bestT) {
        bestT = tmin;
        hit = { t: tmin, nx: 0, ny: 0, nz: 0, box: b };
        if (axis === 0) hit.nx = sign; else if (axis === 1) hit.ny = sign; else hit.nz = sign;
      }
    }
    return hit;
  }

  // Ground height below point (highest top surface under x,z beneath fromY), plus ground at y=0
  groundBelow(x, z, fromY, maxDrop = 400) {
    let best = this.groundY;
    const hit = this.raycast(x, fromY, z, 0, -1, 0, maxDrop);
    if (hit) best = fromY - hit.t;
    return best;
  }

  // Is point inside any solid box?
  pointInside(x, y, z) {
    const c = this.cell;
    const arr = this.map.get(this._key(Math.floor(x / c), Math.floor(z / c)));
    if (!arr) return false;
    for (const idx of arr) {
      const b = this.boxes[idx];
      if (x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY && z >= b.minZ && z <= b.maxZ) return b;
    }
    return null;
  }

  // Push a sphere (x,y,z,r) out of all intersecting boxes. Returns corrected position + hit normals.
  resolveSphere(p, r) {
    const out = { x: p.x, y: p.y, z: p.z, nx: 0, ny: 0, nz: 0, collided: false, ground: false };
    const c = this.cell;
    const cx = Math.floor(p.x / c), cz = Math.floor(p.z / c);
    for (let ix = cx - 1; ix <= cx + 1; ix++) for (let iz = cz - 1; iz <= cz + 1; iz++) {
      const arr = this.map.get(this._key(ix, iz));
      if (!arr) continue;
      for (const idx of arr) {
        const b = this.boxes[idx];
        // closest point on box to sphere center
        const qx = Math.max(b.minX, Math.min(out.x, b.maxX));
        const qy = Math.max(b.minY, Math.min(out.y, b.maxY));
        const qz = Math.max(b.minZ, Math.min(out.z, b.maxZ));
        let dx = out.x - qx, dy = out.y - qy, dz = out.z - qz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > r * r) continue;
        out.collided = true;
        if (d2 > 1e-9) {
          const d = Math.sqrt(d2), push = (r - d) / d;
          out.x += dx * push; out.y += dy * push; out.z += dz * push;
          out.nx += dx / d; out.ny += dy / d; out.nz += dz / d;
          if (dy / d > 0.6) out.ground = true;
        } else {
          // center inside box: push out along smallest penetration axis
          const px = Math.min(out.x - b.minX, b.maxX - out.x);
          const py = Math.min(out.y - b.minY, b.maxY - out.y);
          const pz = Math.min(out.z - b.minZ, b.maxZ - out.z);
          if (py <= px && py <= pz) {
            const top = b.maxY - out.y < out.y - b.minY;
            out.y = top ? b.maxY + r : b.minY - r;
            out.ny += top ? 1 : -1; if (top) out.ground = true;
          } else if (px <= pz) {
            const posX = b.maxX - out.x < out.x - b.minX;
            out.x = posX ? b.maxX + r : b.minX - r; out.nx += posX ? 1 : -1;
          } else {
            const posZ = b.maxZ - out.z < out.z - b.minZ;
            out.z = posZ ? b.maxZ + r : b.minZ - r; out.nz += posZ ? 1 : -1;
          }
        }
      }
    }
    return out;
  }

  // Five-probe grounding: center + 4 offsets. Returns {height, ny, hits} of best support under feet.
  probeGround(x, y, z, radius = 0.35, maxDrop = 2.0) {
    const o = radius;
    let height = -Infinity, hits = 0;
    const probes = [[0, 0], [o, 0], [-o, 0], [0, o], [0, -o]];
    for (const [px, pz] of probes) {
      const h = this.raycast(x + px, y + 0.1, z + pz, 0, -1, 0, maxDrop + 0.1);
      if (h) { hits++; const gy = y + 0.1 - h.t; if (gy > height) height = gy; }
    }
    if (hits === 0) {
      // street plane fallback
      if (y - this.groundY <= maxDrop) { height = this.groundY; }
    }
    return { height, hits };
  }
}
