// webs.js — curved, hand-originating web lines.
// Ribbon triangle-strip geometry updated per frame along a quadratic bezier:
// P0 = character hand (live), P2 = validated anchor on real geometry,
// P1 = mid + lateral curl + sag. Includes fire-extend and release-fade.

import * as THREE from 'three';

const SEG = 18;

export class WebSystem {
  constructor(scene) {
    this.scene = scene;
    this.lines = [];
    this._tmp = { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), d: new THREE.Vector3(), e: new THREE.Vector3() };
  }

  _makeLine() {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array((SEG + 1) * 2 * 3);
    const idx = [];
    for (let i = 0; i < SEG; i++) {
      const a = i * 2, b = i * 2 + 1, c = i * 2 + 2, d = i * 2 + 3;
      idx.push(a, b, c, b, d, c);
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.4, 1.5, 1.7), transparent: true, opacity: 0.9,
      side: THREE.DoubleSide, depthWrite: false
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.visible = false;

    // anchor impact flash
    const flash = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 8, 6),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 2.2, 2.6), transparent: true, opacity: 0.95 })
    );
    flash.visible = false;
    this.scene.add(mesh, flash);
    return { mesh, flash, active: false, t: 0, fade: 1, anchor: new THREE.Vector3(), fromFn: null, curl: 0, phase: 0 };
  }

  // fromFn(outVec3) → world hand position, called every frame
  fire(fromFn, anchor) {
    this.detach(); // single web at a time (Spider-style)
    const L = this._makeLine();
    L.active = true; L.t = 0; L.fade = 1; L.fromFn = fromFn;
    L.anchor.copy(anchor);
    L.curl = (Math.random() - 0.5) * 1.6;
    L.phase = Math.random() * 10;
    L.mesh.visible = true; L.flash.visible = true;
    L.flash.position.copy(anchor);
    this._prime(L);
    this.lines.push(L);
    return L;
  }

  // fill geometry immediately so the web never flashes from world origin
  _prime(L) {
    const a = this._tmp.a;
    L.fromFn(a);
    const arr = L.mesh.geometry.attributes.position.array;
    for (let s = 0; s <= SEG; s++) {
      const t = s / SEG;
      const o = s * 6;
      const x = a.x + (L.anchor.x - a.x) * t, y = a.y + (L.anchor.y - a.y) * t, z = a.z + (L.anchor.z - a.z) * t;
      arr[o] = arr[o + 3] = x; arr[o + 1] = arr[o + 4] = y; arr[o + 2] = arr[o + 5] = z;
    }
    L.mesh.geometry.attributes.position.needsUpdate = true;
  }

  detach() {
    for (const L of this.lines) if (L.active) { L.active = false; }
  }

  get active() { return this.lines.some(L => L.active); }

  update(dt, camera, time) {
    const { a, b, c, d, e } = this._tmp;
    for (let i = this.lines.length - 1; i >= 0; i--) {
      const L = this.lines[i];
      if (!L.active) {
        L.fade -= dt * 9;
        L.mesh.material.opacity = Math.max(0, L.fade) * 0.9;
        L.flash.material.opacity = Math.max(0, L.fade);
        if (L.fade <= 0) {
          this.scene.remove(L.mesh, L.flash);
          L.mesh.geometry.dispose(); L.mesh.material.dispose();
          L.flash.geometry.dispose(); L.flash.material.dispose();
          this.lines.splice(i, 1);
        } else if (L.fade < 0.6) { L.flash.visible = false; }
        continue;
      }
      L.t = Math.min(1, L.t + dt * 9); // extend speed
      L.fromFn(a);                       // hand world pos
      b.copy(L.anchor);
      // bezier control: mid + sag + lateral curl
      c.lerpVectors(a, b, 0.5);
      d.subVectors(b, a);
      const len = d.length();
      e.set(-d.z, 0, d.x).normalize();
      c.addScaledVector(e, L.curl * Math.min(2.5, len * 0.06) * Math.sin(time * 3 + L.phase) * 0.4);
      c.y -= Math.min(3, len * 0.05) * (1 - L.t); // sag while extending

      // extend: partial curve from hand toward anchor
      const reach = a.clone().lerp(b, L.t);
      const posAttr = L.mesh.geometry.attributes.position;
      const arr = posAttr.array;
      const camPos = camera.position;
      for (let s = 0; s <= SEG; s++) {
        const tt = s / SEG;
        // quadratic bezier a→c→reach
        const it = 1 - tt;
        const px = it * it * a.x + 2 * it * tt * c.x + tt * tt * reach.x;
        const py = it * it * a.y + 2 * it * tt * c.y + tt * tt * reach.y;
        const pz = it * it * a.z + 2 * it * tt * c.z + tt * tt * reach.z;
        // ribbon normal facing camera
        d.set(px - camPos.x, py - camPos.y, pz - camPos.z);
        e.set(-(it * (c.z - a.z) + tt * (reach.z - c.z)), 0, it * (c.x - a.x) + tt * (reach.x - c.x));
        const w = 0.028 / Math.max(0.35, d.length() * 0.06);
        const nx = e.x * w, ny = 0, nz = e.z * w;
        const o = s * 6;
        arr[o] = px - nx; arr[o + 1] = py - ny; arr[o + 2] = pz - nz;
        arr[o + 3] = px + nx; arr[o + 4] = py + ny; arr[o + 5] = pz + nz;
      }
      posAttr.needsUpdate = true;
      const pulse = 1 + Math.sin(time * 14) * 0.25;
      L.flash.scale.setScalar(pulse * (0.7 + (1 - L.t)));
    }
  }
}
