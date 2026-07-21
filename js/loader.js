// loader.js — asset-driven boot loader. Every boot resource/module is a
// manifest entry with weight; loader runs them sequentially with progress,
// per-entry error capture and a global timeout.

export const MANIFEST = [
  { id: 'core',      label: 'Igniting renderer core…',          weight: 1 },
  { id: 'layout',    label: 'Importing geospatial sectors…',    weight: 2 },
  { id: 'geometry',  label: 'Raising colony megastructures…',   weight: 4 },
  { id: 'transit',   label: 'Charging maglev & skyways…',       weight: 1 },
  { id: 'sky',       label: 'Synthesizing orbital sky…',        weight: 1 },
  { id: 'character', label: 'Waking operatives…',               weight: 1 },
  { id: 'player',    label: 'Calibrating tether-shooters…',     weight: 1 },
  { id: 'warmup',    label: 'Pre-compiling shaders…',           weight: 2 }
];

export class Loader {
  constructor(onProgress, timeoutMs = 45000) {
    this.onProgress = onProgress;
    this.timeoutMs = timeoutMs;
    this.results = {};
  }

  async run(handlers) {
    const total = MANIFEST.reduce((s, m) => s + m.weight, 0);
    let done = 0;
    const timeout = new Promise((_, rej) =>
      setTimeout(() => rej(new Error('Boot timeout — resources took too long')), this.timeoutMs));
    const work = (async () => {
      for (const m of MANIFEST) {
        this.onProgress(done / total, m.label);
        const fn = handlers[m.id];
        if (!fn) throw new Error('Missing boot handler: ' + m.id);
        try {
          this.results[m.id] = await fn();
        } catch (e) {
          throw new Error(`[${m.id}] ${e.message || e}`);
        }
        done += m.weight;
        this.onProgress(done / total, m.label);
        await new Promise(r => setTimeout(r, 0)); // let UI paint
      }
      return this.results;
    })();
    return Promise.race([work, timeout]);
  }
}

export const LOAD_TIPS = [
  'TIP: Hold LEFT MOUSE to fire a tether at any highlighted structure.',
  'TIP: ⬡ Data shards sit on landing pads, skyways and maglev rings — collect for credits.',
  'TIP: LUNAR gravity mode floats every jump — find it in SETTINGS.',
  'TIP: Press SPACE at the top of a swing for a boost release.',
  'TIP: Daily missions pay credits. Streaks prove orbit-time.',
  'TIP: Run beside a wall while airborne to wall-run. SPACE kicks off.',
  'TIP: Pull W while swinging to shorten the tether and gain altitude.',
  'TIP: Press T to shift orbit phase. Night side belongs to the nebula.'
];
