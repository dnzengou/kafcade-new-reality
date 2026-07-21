// sky.js — procedural day/dusk/night sky dome, sun/moon, stars,
// ACES-synced lighting rig, fog + SharedUniforms.uNight driver.

import * as THREE from 'three';
import { SharedUniforms } from './shared.js';
import { lerp, clamp, smoothstep } from './city/rng.js';

const SKY_VERT = `
varying vec3 vDir;
void main(){
  vDir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_Position.z = gl_Position.w; // pin to far plane
}`;

const SKY_FRAG = `
varying vec3 vDir;
uniform vec3 uSunDir;
uniform float uNight;   // 0 day → 1 night
uniform float uDusk;    // eclipse band strength
uniform float uTime;

float hash13(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash13(vec3(i, 1.0)), b = hash13(vec3(i + vec2(1, 0), 1.0));
  float c = hash13(vec3(i + vec2(0, 1), 1.0)), e = hash13(vec3(i + vec2(1, 1), 1.0));
  return mix(mix(a, b, f.x), mix(c, e, f.x), f.y);
}

void main(){
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -0.12, 1.0);
  vec3 sunD3 = normalize(uSunDir);

  // deep-space base with thin-atmosphere horizon tint
  vec3 zen = mix(vec3(0.010, 0.014, 0.045), vec3(0.004, 0.005, 0.018), uNight);
  vec3 hor = mix(vec3(0.10, 0.22, 0.38), vec3(0.015, 0.03, 0.07), uNight);
  hor = mix(hor, vec3(0.85, 0.35, 0.18), uDusk * (1.0 - uNight)); // eclipse horizon fire
  float grad = pow(1.0 - clamp(h, 0.0, 1.0), 2.6);
  vec3 col = mix(zen, hor, grad);

  // nebula veils (domain-warped value noise)
  vec2 nuv = d.xz / (0.35 + abs(d.y));
  float neb = vnoise(nuv * 2.1 + vec2(uTime * 0.004, 0.0));
  neb = neb * 0.55 + 0.45 * vnoise(nuv * 4.7 + neb * 1.8);
  float nebMask = smoothstep(0.45, 0.85, neb) * smoothstep(-0.05, 0.35, d.y);
  vec3 nebCol = mix(vec3(0.30, 0.08, 0.42), vec3(0.05, 0.28, 0.42), vnoise(nuv * 1.3 + 7.0));
  col += nebCol * nebMask * (0.35 + 0.65 * uNight) * 0.85;

  // starfield, two layers
  float starVis = 0.35 + 0.65 * uNight;
  for (int L = 0; L < 2; L++) {
    float sc = L == 0 ? 220.0 : 420.0;
    vec3 sp = floor(d * sc);
    float s = hash13(sp + float(L) * 17.0);
    float star = step(L == 0 ? 0.9975 : 0.9985, s) * starVis;
    float tw = 0.6 + 0.4 * sin(uTime * (2.0 + s * 6.0) + s * 90.0);
    col += vec3(0.9, 0.95, 1.0) * star * tw * smoothstep(0.0, 0.25, d.y) * (L == 0 ? 1.0 : 0.5);
  }

  // ringed gas giant, fixed low in the sky
  vec3 pdir = normalize(vec3(0.55, 0.28, -0.79));
  float pd = dot(d, pdir);
  float planetR = 0.9952; // ~5.6° angular radius
  if (pd > planetR - 0.012) {
    // ring: tilted ellipse band around planet
    vec3 tang = normalize(cross(pdir, vec3(0.0, 1.0, 0.0)));
    vec3 bit = cross(pdir, tang);
    vec2 lp = vec2(dot(d, tang), dot(d, bit));
    float rr = length(lp);
    float ring = smoothstep(0.012, 0.009, abs(rr - 0.0115)) * smoothstep(0.10, 0.995, pd);
    ring *= step(dot(lp, vec2(0.7)), 0.010); // ring fade behind planet limb
    col += vec3(0.65, 0.62, 0.55) * ring * (0.25 + 0.75 * max(dot(pdir, sunD3), 0.15));
    if (pd > planetR) {
      vec2 uv = lp * 95.0;
      float bands = sin(uv.y * 1.4 + vnoise(uv * 0.5) * 2.0);
      vec3 pcol = mix(vec3(0.72, 0.55, 0.38), vec3(0.85, 0.72, 0.55), bands * 0.5 + 0.5);
      pcol = mix(pcol, vec3(0.45, 0.32, 0.25), smoothstep(0.3, 0.9, vnoise(uv * 0.8)) * 0.4);
      float lit = clamp(dot(pdir, sunD3) * 0.5 + 0.62, 0.06, 1.0);
      float limb = smoothstep(planetR, planetR + 0.0008, pd);
      col = mix(col, pcol * lit, limb);
      col += vec3(0.3, 0.5, 0.8) * (1.0 - limb) * 0.0; // no-op guard
    }
  }

  // sun / eclipse corona
  float sunD = dot(d, sunD3);
  float disc = smoothstep(0.9993, 0.9998, sunD);
  float glow = pow(clamp(sunD, 0.0, 1.0), 24.0) * 0.6 + pow(clamp(sunD, 0.0, 1.0), 220.0) * 1.6;
  vec3 sunCol = mix(vec3(1.0, 0.95, 0.85), vec3(1.0, 0.5, 0.2), uDusk);
  float corona = pow(clamp(sunD, 0.0, 1.0), 60.0) * 2.2 * uDusk;
  col += sunCol * (disc * 2.4 * (1.0 - uDusk * 0.7) + glow * (0.3 + 0.5 * (1.0 - uNight)));
  col += vec3(1.0, 0.6, 0.3) * corona;

  // aurora veils (night-side, magnetosphere simulation glow)
  if (uNight > 0.25 && d.y > 0.12) {
    float wave = sin(d.x * 3.4 + uTime * 0.11 + sin(d.z * 2.6 + uTime * 0.07) * 1.4);
    float wave2 = sin(d.z * 2.9 - uTime * 0.09 + d.x * 1.7);
    float band = smoothstep(0.55, 0.95, wave * wave2);
    float alt = smoothstep(0.12, 0.4, d.y) * smoothstep(0.95, 0.5, d.y);
    vec3 aur = mix(vec3(0.05, 0.85, 0.45), vec3(0.25, 0.35, 0.9), wave2 * 0.5 + 0.5);
    col += aur * band * alt * uNight * (0.35 + 0.15 * sin(uTime * 0.5 + d.x * 9.0));
  }

  gl_FragColor = vec4(col, 1.0);
}`;

export class Sky {
  constructor(scene) {
    this.mode = 'dusk';
    this.cycleT = 0.30;         // fraction of day
    this.sunElev = 4;           // degrees above horizon
    this.sunAzim = -0.6;

    this.uniforms = {
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uNight: { value: 0.6 },
      uDusk: { value: 1 },
      uTime: SharedUniforms.uTime
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
      side: THREE.BackSide, depthWrite: false, fog: false
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(3400, 32, 16), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    scene.add(this.mesh);

    this.hemi = new THREE.HemisphereLight(0x8fa3ff, 0x1a1026, 0.5);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffd9a8, 1.4);
    this.sun.castShadow = false;
    this.sun.shadow.mapSize.set(1024, 1024);
    const sc = this.sun.shadow.camera;
    sc.near = 10; sc.far = 600;
    sc.left = -140; sc.right = 140; sc.top = 140; sc.bottom = -140;
    this.sun.shadow.bias = -0.0006;
    scene.add(this.sun, this.sun.target);

    this.fogColor = new THREE.Color();
    this._nightF = 0.6;
  }

  setMode(m) {
    this.mode = m;
    if (m === 'day') this.cycleT = 0.32;
    else if (m === 'dusk') this.cycleT = 0.485;
    else if (m === 'night') this.cycleT = 0.62;
  }

  // T key — advance to next distinct phase
  advance() {
    if (this.mode === 'cycle') { this.cycleT = (this.cycleT + 0.08) % 1; return this.mode; }
    const order = ['dusk', 'night', 'day'];
    const next = order[(order.indexOf(this.mode) + 1) % order.length];
    this.setMode(next);
    return next;
  }

  label() {
    const L = { day: 'ORBITAL DAY', dusk: 'ECLIPSE', night: 'NIGHT SIDE' };
    if (this.mode === 'cycle') {
      const e = this.sunElev;
      return e > 15 ? L.day : e > -4 ? L.dusk : L.night;
    }
    return L[this.mode] || 'ECLIPSE';
  }

  update(dt, playerPos, camera, shadowsOn) {
    if (this.mode === 'cycle') this.cycleT = (this.cycleT + dt / 600) % 1; // 10-min day
    // sun elevation from cycle time (peak at 0.33, midnight at 0.75)
    const ang = (this.cycleT - 0.0833) * Math.PI * 2;
    this.sunElev = this.mode === 'cycle' ? Math.sin(ang) * 62 :
      { day: 48, dusk: 3.5, night: -28 }[this.mode] ?? 3.5;

    const e = this.sunElev;
    const nightF = smoothstep(6, -7, e);
    const duskF = Math.exp(-Math.pow((e - 3) / 9, 2)) * (1 - nightF * 0.4);
    this._nightF = nightF;
    SharedUniforms.uNight.value = nightF * 0.9 + duskF * 0.35;
    this.uniforms.uNight.value = nightF;
    this.uniforms.uDusk.value = duskF;

    // sun/moon direction
    const er = THREE.MathUtils.degToRad(Math.max(e, -30));
    const az = this.sunAzim + this.cycleT * 1.2;
    const sd = this.uniforms.uSunDir.value;
    if (nightF > 0.6) sd.set(Math.cos(az + 2.4) * 0.6, 0.72, Math.sin(az + 2.4) * 0.6).normalize();
    else sd.set(Math.cos(az) * Math.cos(er), Math.sin(er), Math.sin(az) * Math.cos(er)).normalize();

    // lights
    const sunI = lerp(2.4, 0.0, nightF) * (1 - duskF * 0.35);
    const moonI = lerp(0.0, 0.35, nightF);
    this.sun.intensity = Math.max(sunI, moonI);
    this.sun.color.setHSL(lerp(0.10, 0.62, nightF), lerp(0.75, 0.3, nightF), lerp(0.62, 0.72, nightF));
    this.hemi.intensity = lerp(0.95, 0.38, nightF) * (1 - duskF * 0.2);
    this.hemi.color.setHSL(0.63, 0.5, lerp(0.62, 0.2, nightF));
    this.hemi.groundColor.setHSL(0.75, 0.45, lerp(0.25, 0.08, nightF));

    // keep sun shadow frustum on player
    if (playerPos) {
      this.sun.position.copy(playerPos).addScaledVector(sd, 260);
      this.sun.target.position.copy(playerPos);
      this.sun.target.updateMatrixWorld();
    }
    this.sun.castShadow = !!shadowsOn;

    // dome follows camera
    if (camera) this.mesh.position.copy(camera.position);

    // fog tint — thin colony atmosphere over dark regolith
    const dayF = new THREE.Color(0x3a4a6e), ngtF = new THREE.Color(0x05060f), dskF = new THREE.Color(0x2c1230);
    this.fogColor.copy(dayF).lerp(ngtF, nightF).lerp(dskF, duskF * 0.55);
    return this.fogColor;
  }
}
