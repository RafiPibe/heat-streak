// Tiny synth sound effects: no audio files, everything is generated with Web Audio.
let ctx = null;
let muted = false;
try { muted = localStorage.getItem('hs-muted') === '1'; } catch {}

// Browsers only allow audio after a user gesture, so the first tap or key unlocks it.
const unlock = () => { ctx ??= new AudioContext(); ctx.resume(); };
addEventListener('pointerdown', unlock, { once: true });
addEventListener('keydown', unlock, { once: true });

export const isMuted = () => muted;
export function setMuted(v) {
  muted = v;
  try { localStorage.setItem('hs-muted', v ? '1' : '0'); } catch {}
}

function tone(freq, dur, { type = 'sine', vol = 0.12, at = 0, to } = {}) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur);
}

function noise(dur, { vol = 0.15, at = 0, freq = 2000 } = {}) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + at;
  const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const src = ctx.createBufferSource();
  const f = ctx.createBiquadFilter();
  const g = ctx.createGain();
  src.buffer = buf;
  f.frequency.value = freq;
  g.gain.value = vol;
  src.connect(f).connect(g).connect(ctx.destination);
  src.start(t);
}

export const sfx = {
  flip: () => noise(0.09, { freq: 3500, vol: 0.2 }),
  place: () => { noise(0.06, { freq: 900, vol: 0.3 }); tone(160, 0.1, { type: 'triangle', vol: 0.2 }); },
  step: (n) => { for (let i = 0; i < Math.min(n, 6); i++) tone(480 + i * 70, 0.07, { type: 'square', vol: 0.05, at: i * 0.09 }); },
  back: (n) => { for (let i = 0; i < Math.min(n, 6); i++) tone(520 - i * 70, 0.07, { type: 'square', vol: 0.05, at: i * 0.09 }); },
  bump: () => { tone(140, 0.28, { type: 'sawtooth', vol: 0.14, to: 50 }); noise(0.12, { freq: 400, vol: 0.3 }); },
  star: () => [660, 880, 1100, 1320].forEach((f, i) => tone(f, 0.14, { type: 'triangle', vol: 0.1, at: i * 0.06 })),
  spin: () => tone(300, 0.3, { vol: 0.14, to: 1000 }),
  fall: () => tone(600, 0.6, { type: 'sawtooth', vol: 0.1, to: 70 }),
  fold: () => { noise(0.4, { freq: 700, vol: 0.18 }); tone(220, 0.3, { type: 'triangle', vol: 0.08, to: 110 }); },
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.28, { type: 'square', vol: 0.07, at: i * 0.13 })),
  turn: () => { tone(880, 0.1, { vol: 0.14 }); tone(1320, 0.14, { vol: 0.14, at: 0.1 }); },
  coin: () => { tone(1250, 0.08, { type: 'square', vol: 0.06 }); tone(1650, 0.16, { type: 'square', vol: 0.06, at: 0.08 }); },
  // A riffle: lots of quick card flicks.
  shuffle: () => { for (let i = 0; i < 16; i++) noise(0.025, { freq: 3000 + Math.random() * 1500, vol: 0.12, at: i * 0.022 }); },
  click: () => tone(700, 0.04, { type: 'triangle', vol: 0.06 }),
  // Snare roll that swells, hits about every 45 ms.
  drumroll: (dur) => {
    for (let t = 0; t < dur; t += 0.045) noise(0.05, { freq: 1800 + Math.random() * 600, vol: 0.05 + 0.3 * (t / dur), at: t });
  },
  // Party poppers: a few cracks, then a sparkle running up.
  confetti: () => {
    for (let i = 0; i < 4; i++) noise(0.07, { freq: 4500, vol: 0.35, at: i * 0.11 + Math.random() * 0.04 });
    [784, 988, 1175, 1568, 1976].forEach((f, i) => tone(f, 0.18, { type: 'triangle', vol: 0.08, at: 0.35 + i * 0.07 }));
  },
  // A disappointed crowd: detuned voices sliding down through a soft filter.
  aww: () => {
    if (!ctx || muted) return;
    const t = ctx.currentTime;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 1100;
    f.connect(ctx.destination);
    for (const [base, detune] of [[330, 0], [335, 7], [262, -5], [392, 4]]) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sawtooth';
      o.detune.value = detune * 3;
      o.frequency.setValueAtTime(base, t);
      o.frequency.linearRampToValueAtTime(base * 1.06, t + 0.25);
      o.frequency.exponentialRampToValueAtTime(base * 0.62, t + 1.2);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.045, t + 0.2);
      g.gain.exponentialRampToValueAtTime(0.001, t + 1.3);
      o.connect(g).connect(f);
      o.start(t);
      o.stop(t + 1.35);
    }
  },
  count: (go) => tone(go ? 1320 : 660, go ? 0.45 : 0.22, { type: 'square', vol: 0.1 }),
  crash: () => {
    noise(1.4, { freq: 6000, vol: 0.35 });
    tone(90, 0.5, { type: 'triangle', vol: 0.3, to: 45 });
  },
};
