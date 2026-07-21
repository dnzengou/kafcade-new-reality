// shared.js — cross-module shared shader uniforms (single source of truth)
export const SharedUniforms = {
  uTime:  { value: 0 },
  uNight: { value: 1 },   // 0 = day, 1 = full night (dusk ~0.65)
  uFlash: { value: 1 }    // neon flicker enable (accessibility)
};
