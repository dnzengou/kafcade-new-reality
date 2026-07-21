// rig.js — two procedurally built, fully jointed operative rigs.
// No external assets: each character is a named-joint hierarchy (a real rig)
// driven by the animation system in anim.js.

import * as THREE from 'three';

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color, roughness: opts.rough ?? 0.55, metalness: opts.metal ?? 0.35,
    emissive: opts.em ?? 0x000000, emissiveIntensity: opts.emi ?? 1
  });
}

function capsule(r, len, m) {
  const g = new THREE.CapsuleGeometry(r, len, 4, 10);
  return new THREE.Mesh(g, m);
}
function box(w, h, d, m) { return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); }

const VARIANTS = {
  0: { // MIRA "Field Scout" — casual metaverse scout (attached design)
    style: 'casual',
    skin: 0x8a5a3b, hoodie: 0x9aa1b0, jeans: 0x262833,
    shoes: 0xe8e8ea, hair: 0x171310, glasses: 0x1c1c22,
    trim: 0x22e6ff, trimI: 2.4, bulk: 0.96, name: 'MIRA'
  },
  1: { // VESPER "Orbital Wraith"
    style: 'armored',
    suit: 0xb8c2d8, suit2: 0x8f9ab5, armor: 0xd9e2f2,
    trim: 0xff9f1c, trimI: 2.2, eyes: 0xff5da2,
    skin: 0x6a7590, bulk: 0.92, name: 'VESPER'
  }
};

// shared skeleton — identical joint names/offsets so one pose library fits all
function makeSkeleton(group) {
  const J = {};
  const mk = (name, parent, x, y, z) => {
    const j = new THREE.Object3D();
    j.position.set(x, y, z);
    if (parent) parent.add(j);
    J[name] = j;
    return j;
  };
  const B = 1;
  mk('root', group, 0, 0.98, 0);
  mk('spine', J.root, 0, 0.14, 0);
  mk('chest', J.spine, 0, 0.18, 0);
  mk('neck', J.chest, 0, 0.26, 0);
  mk('head', J.neck, 0, 0.09, 0);
  for (const { s, pre } of [{ s: -1, pre: 'L' }, { s: 1, pre: 'R' }]) {
    mk('shoulder' + pre, J.chest, s * 0.21 * B, 0.20, 0);
    mk('upperArm' + pre, J['shoulder' + pre], s * 0.02, -0.02, 0);
    mk('forearm' + pre, J['upperArm' + pre], 0, -0.26, 0);
    mk('hand' + pre, J['forearm' + pre], 0, -0.25, 0);
    mk('hip' + pre, J.root, s * 0.11 * B, -0.04, 0);
    mk('thigh' + pre, J['hip' + pre], 0, 0, 0);
    mk('shin' + pre, J['thigh' + pre], 0, -0.40, 0);
    mk('foot' + pre, J['shin' + pre], 0, -0.40, 0);
  }
  return J;
}

// MIRA: gray hoodie, dark jeans, white sneakers, glasses, braided ponytail
function buildCasual(id, v) {
  const B = v.bulk;
  const mSkin = mat(v.skin, { rough: 0.65, metal: 0.0 });
  const mHood = mat(v.hoodie, { rough: 0.85, metal: 0.02 });
  const mJeans = mat(v.jeans, { rough: 0.9, metal: 0.0 });
  const mShoe = mat(v.shoes, { rough: 0.6, metal: 0.0 });
  const mHair = mat(v.hair, { rough: 0.55, metal: 0.05 });
  const mGlass = mat(v.glasses, { rough: 0.3, metal: 0.6 });
  const mTrim = mat(v.trim, { em: v.trim, emi: v.trimI, rough: 0.4 });

  const group = new THREE.Group();
  const J = makeSkeleton(group);
  const attach = (joint, mesh, x = 0, y = 0, z = 0) => {
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    joint.add(mesh);
    return mesh;
  };

  // hips + legs: jeans
  attach(J.root, box(0.30 * B, 0.17, 0.20 * B, mJeans), 0, 0.02, 0);
  attach(J.root, box(0.30 * B, 0.03, 0.21 * B, mGlass), 0, 0.11, 0); // belt line
  for (const { s, pre } of [{ s: -1, pre: 'L' }, { s: 1, pre: 'R' }]) {
    attach(J['thigh' + pre], capsule(0.066 * B, 0.30, mJeans), 0, -0.18, 0);
    attach(J['shin' + pre], capsule(0.055 * B, 0.28, mJeans), 0, -0.18, 0);
    // white sneakers — chunky sole
    attach(J['foot' + pre], box(0.10 * B, 0.075, 0.23 * B, mShoe), 0, -0.035, 0.055);
    attach(J['foot' + pre], box(0.10 * B, 0.025, 0.24 * B, mGlass), 0, -0.005, 0.055);
  }

  // hoodie torso
  attach(J.spine, box(0.30 * B, 0.17, 0.20 * B, mHood), 0, 0.07, 0);
  attach(J.chest, box(0.36 * B, 0.26, 0.24 * B, mHood), 0, 0.09, 0);
  attach(J.chest, box(0.20 * B, 0.14, 0.06, mHood), 0, -0.02, 0.12 * B); // kangaroo pocket
  attach(J.chest, box(0.012, 0.07, 0.012, mShoe), -0.03, 0.16, 0.125 * B); // drawstrings
  attach(J.chest, box(0.012, 0.07, 0.012, mShoe), 0.03, 0.16, 0.125 * B);
  attach(J.neck, new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.032, 8, 14, Math.PI), mHood), 0, 0.02, -0.05) // hood roll
    .rotation.x = -Math.PI / 2.4;

  // head: skin + hair + glasses
  attach(J.head, new THREE.Mesh(new THREE.SphereGeometry(0.11 * B, 18, 14), mSkin), 0, 0.06, 0).scale.set(0.94, 1.04, 0.96);
  const hairCap = attach(J.head, new THREE.Mesh(new THREE.SphereGeometry(0.118 * B, 18, 14), mHair), 0, 0.085, -0.022);
  hairCap.scale.set(0.98, 0.95, 1.0);
  // braided ponytail — stacked tapering beads down the back
  let py = 0.06, pz = -0.115, pr = 0.042;
  for (let i = 0; i < 4; i++) {
    attach(J.head, new THREE.Mesh(new THREE.SphereGeometry(pr * B, 10, 8), mHair), 0, py, pz);
    py -= 0.062; pz -= 0.012; pr *= 0.85;
  }
  attach(J.head, box(0.02, 0.02, 0.02, mTrim), 0, py + 0.03, pz + 0.02); // hair tie glow
  // glasses: rims + bridge + arms
  const rimL = attach(J.head, new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.006, 6, 12), mGlass), -0.048, 0.07, 0.098);
  const rimR = attach(J.head, new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.006, 6, 12), mGlass), 0.048, 0.07, 0.098);
  attach(J.head, box(0.036, 0.006, 0.006, mGlass), 0, 0.07, 0.098);
  attach(J.head, box(0.006, 0.006, 0.09, mGlass), -0.085, 0.07, 0.05);
  attach(J.head, box(0.006, 0.006, 0.09, mGlass), 0.085, 0.07, 0.05);

  // arms: hoodie sleeves + skin hands + wrist tether unit
  for (const { s, pre } of [{ s: -1, pre: 'L' }, { s: 1, pre: 'R' }]) {
    attach(J['shoulder' + pre], new THREE.Mesh(new THREE.SphereGeometry(0.072 * B, 10, 8), mHood), 0, 0, 0);
    attach(J['upperArm' + pre], capsule(0.055 * B, 0.20, mHood), 0, -0.12, 0);
    attach(J['forearm' + pre], capsule(0.05 * B, 0.18, mHood), 0, -0.11, 0);
    attach(J['forearm' + pre], box(0.055, 0.045, 0.075, mTrim), 0, -0.205, 0.03); // tether-shooter
    attach(J['hand' + pre], box(0.055, 0.085, 0.05, mSkin), 0, -0.03, 0);
  }

  group.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return finishRig(id, v, group, J, mTrim);
}

function finishRig(id, v, group, J, mTrim) {
  const _hw = new THREE.Vector3();
  return {
    id, group, joints: J, height: 1.8, variant: v,
    handWorld(hand, out) {
      const j = J[hand === 'left' ? 'handL' : 'handR'];
      j.getWorldPosition(out ?? _hw);
      return out ?? _hw;
    },
    headWorld(out) { J.head.getWorldPosition(out); return out; },
    setTrimVisible(on) { mTrim.emissiveIntensity = on ? v.trimI : v.trimI * 0.4; },
    setTrim(hex) { mTrim.color.setHex(hex); mTrim.emissive.setHex(hex); },
    resetTrim() { mTrim.color.setHex(v.trim); mTrim.emissive.setHex(v.trim); }
  };
}

export function createCharacter(id) {
  const v = VARIANTS[id] ?? VARIANTS[0];
  if (v.style === 'casual') return buildCasual(id, v);
  const mSuit = mat(v.suit, { rough: 0.6, metal: 0.3 });
  const mSuit2 = mat(v.suit2, { rough: 0.5, metal: 0.45 });
  const mArmor = mat(v.armor, { rough: 0.35, metal: 0.7 });
  const mTrim = mat(v.trim, { em: v.trim, emi: v.trimI, rough: 0.4 });
  const mEyes = mat(v.eyes, { em: v.eyes, emi: 3.2 });
  const B = v.bulk;

  const J = {}; // joints
  const mk = (name, parent, x, y, z) => {
    const j = new THREE.Object3D();
    j.position.set(x, y, z);
    if (parent) parent.add(j);
    J[name] = j;
    return j;
  };
  const attach = (joint, mesh, x = 0, y = 0, z = 0) => {
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    joint.add(mesh);
    return mesh;
  };

  const group = new THREE.Group();
  // root at hip height
  mk('root', group, 0, 0.98, 0);
  // pelvis mesh
  attach(J.root, box(0.30 * B, 0.16, 0.19 * B, mSuit2), 0, 0.02, 0);
  attach(J.root, box(0.32 * B, 0.05, 0.21 * B, mTrim), 0, 0.10, 0); // belt glow

  mk('spine', J.root, 0, 0.14, 0);
  attach(J.spine, box(0.28 * B, 0.16, 0.18 * B, mSuit), 0, 0.08, 0);
  mk('chest', J.spine, 0, 0.18, 0);
  attach(J.chest, box(0.34 * B, 0.24, 0.22 * B, mArmor), 0, 0.10, 0);
  // chest sigil (spider-ish glow mark)
  attach(J.chest, box(0.10, 0.10, 0.02, mTrim), 0, 0.10, 0.12 * B);
  // backpack/web cartridge
  attach(J.chest, box(0.20 * B, 0.18, 0.08, mSuit2), 0, 0.10, -0.14 * B);

  mk('neck', J.chest, 0, 0.26, 0);
  mk('head', J.neck, 0, 0.09, 0);
  {
    const h = attach(J.head, new THREE.Mesh(new THREE.SphereGeometry(0.115 * B, 18, 14), mSuit), 0, 0.06, 0);
    h.scale.set(0.92, 1.05, 0.98);
    // mask eyes
    const eL = attach(J.head, box(0.045, 0.028, 0.02, mEyes), -0.048, 0.075, 0.095);
    const eR = attach(J.head, box(0.045, 0.028, 0.02, mEyes), 0.048, 0.075, 0.095);
    eL.rotation.z = 0.25; eR.rotation.z = -0.25;
    attach(J.head, box(0.02, 0.09, 0.02, mTrim), 0, 0.16, -0.02); // crest
  }

  // arms
  const armDefs = [
    { s: -1, pre: 'L' }, { s: 1, pre: 'R' }
  ];
  for (const { s, pre } of armDefs) {
    mk('shoulder' + pre, J.chest, s * 0.21 * B, 0.20, 0);
    attach(J['shoulder' + pre], new THREE.Mesh(new THREE.SphereGeometry(0.075 * B, 10, 8), mArmor), 0, 0, 0);
    mk('upperArm' + pre, J['shoulder' + pre], s * 0.02, -0.02, 0);
    attach(J['upperArm' + pre], capsule(0.05 * B, 0.20, mSuit), 0, -0.12, 0);
    mk('forearm' + pre, J['upperArm' + pre], 0, -0.26, 0);
    attach(J['forearm' + pre], capsule(0.045 * B, 0.18, mSuit2), 0, -0.11, 0);
    // web-shooter wrist unit
    attach(J['forearm' + pre], box(0.05, 0.05, 0.07, mTrim), 0, -0.20, 0.03);
    mk('hand' + pre, J['forearm' + pre], 0, -0.25, 0);
    attach(J['hand' + pre], box(0.06, 0.09, 0.05, mArmor), 0, -0.03, 0);
  }

  // legs
  for (const { s, pre } of [{ s: -1, pre: 'L' }, { s: 1, pre: 'R' }]) {
    mk('hip' + pre, J.root, s * 0.11 * B, -0.04, 0);
    mk('thigh' + pre, J['hip' + pre], 0, 0, 0);
    attach(J['thigh' + pre], capsule(0.065 * B, 0.30, mSuit), 0, -0.18, 0);
    mk('shin' + pre, J['thigh' + pre], 0, -0.40, 0);
    attach(J['shin' + pre], capsule(0.055 * B, 0.28, mSuit2), 0, -0.18, 0);
    attach(J['shin' + pre], box(0.09, 0.20, 0.06, mTrim), 0, -0.18, 0.05); // glow stripe
    mk('foot' + pre, J['shin' + pre], 0, -0.40, 0);
    attach(J['foot' + pre], box(0.09 * B, 0.06, 0.20 * B, mArmor), 0, -0.03, 0.05);
  }

  group.traverse(o => { if (o.isMesh) o.castShadow = true; });

  const _hw = new THREE.Vector3();
  return {
    id, group, joints: J, height: 1.8, variant: v,
    handWorld(hand, out) {
      const j = J[hand === 'left' ? 'handL' : 'handR'];
      j.getWorldPosition(out ?? _hw);
      return out ?? _hw;
    },
    headWorld(out) { J.head.getWorldPosition(out); return out; },
    setTrimVisible(on) { mTrim.emissiveIntensity = on ? v.trimI : v.trimI * 0.4; },
    setTrim(hex) { mTrim.color.setHex(hex); mTrim.emissive.setHex(hex); },
    resetTrim() { mTrim.color.setHex(v.trim); mTrim.emissive.setHex(v.trim); }
  };
}
