# KAFCADE: NEW REALITY — Space Metaverse

Browser-native third-person **tether-swing traversal** in New Meridia Colony, a
geospatial-data-powered space metaverse (per DEEPTECHX "Space & Gaming" spec:
DEM terrain, 3D city models, environmental orbit cycle, geotagged digital
assets, own·impact·engage·earn loop). Native ES modules, local Three.js r169,
**no build step**, no network requests.

![kafcade img](kafcade-hero1.png)

## Run

```bash
python3 -m http.server 8000   # from this folder
# open http://localhost:8000/
```

Desktop Chrome / Edge / Firefox / Safari (WebGL2), mouse + keyboard.
`file://` will NOT work (ES-module CORS rules).

## The Metaverse Loop (ARM)

| Lever | In-world system |
|---|---|
| **Adoption** | Guided onboarding: first 3 data shards pay a +50⬡ welcome bonus |
| **Retention** | 3 daily missions (seeded per date), daily streak counter, XP levels |
| **Monetization** | Suit accents (ION CYAN / SOL FLARE / BIO LIME / NOVA RED) bought with **earned credits only** — no cash, no PII, all local |

Progress persists in `localStorage`. Credits (⬡) come from shards and missions.

## Geospatial Backbone

- **DEM terrain ring** — procedural elevation dunes + 7 craters around the
  colony, with real walkable collision (1,700 m reach, ~6,400 AABB cells).
- **3D city model** — 24×24 sectors, five districts, instanced + merged
  batches, procedural lit windows, neon signage (space-branded), maglev ring
  with running train, elevated skyway with live traffic, flying vehicles.
- **Environmental data** — full orbit cycle: ORBITAL DAY / ECLIPSE / NIGHT
  SIDE, starfield + nebula + ringed gas giant, aurora veils, meteors, dust
  motes, gravity modes (ORBITAL 1.0g / LUNAR 0.55g) in SETTINGS.
- **Geotagged digital assets** — 42 data shards on landing pads, skyway ring,
  maglev ring and street plazas; collect → credits + XP (respawn 150 s).

## Conservation Layer (low-hanging fruit, real use cases)

- **Cultural heritage** — 4 holo-monuments (pagoda, torii, obelisk, column)
  stand in city plazas as at-risk-heritage digital twins. Walk up, hold **E**
  to scan (1.2 s) → conservation lore + credits + XP. Daily mission hook.
- **Environment** — 24 bio pods on the DEM dunes and low rooftops (eco
  restoration sites). Restore → credits + XP (respawn 240 s). Daily mission hook.
- **Climate sim flavor** — orbit-cycle drives light, fog and sky; aurora veils
  and meteor activity rise on NIGHT SIDE; shard beacons mark data sites.

## Controls

| Input | Action |
|---|---|
| W A S D | Move / pump tether |
| Mouse | Look (pointer lock; drag fallback) |
| SPACE | Jump / wall-jump / tether boost-release |
| LMB (hold) | Fire tether & swing |
| RMB (hold) | Zip-pull toward anchor |
| SHIFT | Sprint (ground) / Dive (air) |
| E (hold) | Scan heritage holo-monument |
| M | Mute / unmute all audio |
| N | Pause / resume music |
| Near wall | Wall-run engages automatically |
| R / T / F3 | Respawn / orbit phase / FPS overlay |
| ESC / P | Pause |

## Engineering (RRSS resilience)

- Strict phase machine (BOOT→MENU→STARTING→PLAY⇄PAUSE, guarded transitions).
- Error containment: global hooks, boot timeout, fatal overlay, WebGL
  context-loss recovery, pointer-lock fallback — zero unhandled errors.
- AUTO quality guard: rolling-FPS step-down (pixel ratio → bloom → shadows →
  fog/vehicle density). Presets High/Medium/Low. ~59 draw calls, ~160k tris.
- Momentum-preserving physics at fixed 120 Hz substeps: swing pendulum with
  pumping & tether shortening, zip, wall-run, dive, tiered landings
  (land/roll/heavy), anti-tunneling sweep, five-probe grounding.
- Accessibility: sensitivity, FOV, invert-Y, shake/motion toggles,
  toggle-tether, large crosshair, flicker toggle, volume + music controls,
  keyboard-navigable menus, ARIA roles, reduced-motion CSS.

## Audio

Three music modes in SETTINGS: **THEME** (proprietary track,
`assets/audio/trailer.mp3`) · **AMBIENT** (generative low-tone drone —
detuned 55 Hz saws through a 210 Hz lowpass with slow LFO drift + sparse
pentatonic plucks, synthesized live, zero assets) · **OFF**.
`N` pauses/resumes the music (playback position kept); `M` mutes everything.
Music plays in menu, ducks in-game. All SFX are WebAudio-synthesized.

## Operatives

- **MIRA "Field Scout"** — casual rig from the supplied avatar: gray hoodie,
  dark jeans, white sneakers, glasses, braided ponytail, wrist tether-shooter.
- **VESPER "Orbital Wraith"** — armored exo-weave rig.

## Automated tests

`http://localhost:8000/?test=1` — 51-check critical-flow suite (boot, phase
protection, traversal physics, anchor validation, anti-tunneling, pause,
quality fallback, ARM economy: missions/shards/store/gravity, avatar rig,
heritage scan, bio pods, music modes + mute/pause, error audit). Results → console
+ `window.__TEST_RESULTS__`.

`?demo=1` scripted swing · `?demo=street` street level · `?sky=night|day|dusk`
force sky mode.

## Structure

```
index.html  css/  js/{main,config,loader,input,camera,sky,quality,audio,shared}.js
js/city/     layout · citygen · terrain (DEM) · colliders · rng
js/characters/ rig (2 operatives) · anim (crossfaded poses)
js/player/   physics (state machine) · webs (tether ribbons)
js/meta/     arm.js (shards · missions · streaks · store · profile)
             world.js (heritage holo-monuments · bio pods · beacons · motes · meteors)
js/ui/       hud · menus        js/test.js (51 checks)
assets/audio/trailer.mp3        vendor/three/ (r169, local)
```
