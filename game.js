// Pure game rules. The host's browser runs apply() for every message and broadcasts the result.
export const ROWS = 5;
export const FINISH = 12; // columns 0..12, crossing 12 wins
export const CHECKPOINTS = [4, 8]; // after round 1 and 2, anyone behind these columns is out (the leader always survives)
export const ROUNDS = 3; // rounds per race
export const RACES = 5;
export const BASE_CARDS = 8;
export const HAND = 3;
export const PAYOUT = 4; // a winning bet pays stake × 4 in profit
export const START_COINS = 100;
export const MAX_PLAYERS = 6;
export const STARS = [[2, 3], [4, 4], [0, 5], [3, 7], [1, 8], [2, 10]]; // [row, col]

export const MASCOTS = [
  { name: 'Pickles', color: '#86b94f' },
  { name: 'Toastie', color: '#e0b26a' },
  { name: 'Big Moose', color: '#a86f4c' },
  { name: 'Inky', color: '#8f9cf0' },
  { name: 'Chili', color: '#e2553b' },
];

// Every mascot has the same 14 cards. n = spaces (+3 to −2), shift = −1 left (up a row), +1 right.
const FACES = [
  { n: 2 }, { n: 3 }, { n: 3 }, { n: 2, shift: -1 }, { n: 2, shift: 1 }, { n: 3, shift: -1 }, { n: 3, shift: 1 },
  { n: -1 }, { n: -2 }, { kind: 'star' }, { kind: 'spin' }, { kind: 'recover' },
  { n: 1, recover: true }, { n: 2, recover: true },
];
// Global cards move every mascot still running. Counts tuned by simulation so races reach the finish.
const GLOBALS = [
  ...Array(4).fill({ kind: 'all', n: 1 }),
  ...Array(3).fill({ kind: 'all', n: 2 }),
];
export const DECK = [...MASCOTS.flatMap((_, m) => FACES.map((f) => ({ kind: 'move', ...f, m }))), ...GLOBALS];

const HOST_ONLY = ['start', 'go', 'reveal', 'tick', 'next'];

export function cardText(c) {
  if (c.kind === 'all') return `+${c.n}`;
  if (c.kind !== 'move') return c.kind[0].toUpperCase() + c.kind.slice(1);
  const n = c.n > 0 ? `+${c.n}` : `−${-c.n}`;
  if (c.recover) return `Recover ${n}`;
  return c.shift ? `${n} ${c.shift < 0 ? 'left' : 'right'}` : n;
}

export function newRoom(code, hostId, name) {
  const s = { code, hostId, phase: 'lobby', race: 0, round: 0, players: {}, mascots: [], base: [], pile: [], step: 0, winner: null, placing: null, last: null, outSeq: 0 };
  s.mascots = freshMascots();
  return apply(s, { type: 'join', id: hostId, name });
}

export function apply(prev, msg, rng = Math.random) {
  if (HOST_ONLY.includes(msg.type) && msg.id !== prev.hostId) return prev;
  const s = structuredClone(prev);
  const p = s.players[msg.id];
  switch (msg.type) {
    case 'join': {
      const name = String(msg.name ?? '').trim().slice(0, 16);
      if (!p && name && Object.keys(s.players).length < MAX_PLAYERS) {
        s.players[msg.id] = { name, coins: START_COINS, bet: null, hand: [], played: null, delta: 0 };
      }
      break;
    }
    case 'start':
      if (s.phase !== 'lobby' && s.phase !== 'over') break;
      for (const q of Object.values(s.players)) q.coins = START_COINS;
      s.race = 0;
      newRace(s, rng);
      break;
    case 'bet': {
      if (s.phase !== 'betting' || !p) break;
      const stake = Math.floor(Number(msg.stake) / 10) * 10;
      p.bet = MASCOTS[msg.m] && stake >= 10 && stake <= p.coins ? { m: msg.m, stake } : null;
      break;
    }
    case 'go':
      if (s.phase === 'betting') newRound(s, rng);
      break;
    case 'play': {
      if (s.phase !== 'playing' || !p || p.played || !p.hand[msg.i]) break;
      p.played = p.hand[msg.i];
      if (Object.values(s.players).every((q) => q.played)) startReveal(s, rng);
      break;
    }
    case 'reveal':
      if (s.phase === 'playing') startReveal(s, rng);
      break;
    case 'tick':
      if (s.phase !== 'revealing') break;
      if (s.step < s.pile.length) {
        playCard(s, s.pile[s.step]);
        s.step += 1;
        if (s.winner != null || !s.mascots.some((x) => !x.out)) finishRace(s, rng);
      } else endRound(s, rng);
      break;
    case 'next':
      if (s.phase !== 'results') break;
      if (s.race >= RACES) s.phase = 'over';
      else newRace(s, rng);
      break;
  }
  return s;
}

const freshMascots = () => MASCOTS.map((_, i) => ({ row: i, col: 0, facing: 1, tripped: false, out: null }));

function newRace(s, rng) {
  s.race += 1;
  s.round = 0;
  s.phase = 'betting';
  s.mascots = freshMascots();
  s.base = draw(BASE_CARDS, rng);
  s.pile = [];
  s.step = 0;
  s.winner = null;
  s.placing = null;
  s.last = null;
  for (const q of Object.values(s.players)) Object.assign(q, { bet: null, hand: [], played: null, delta: 0 });
}

function newRound(s, rng) {
  s.round += 1;
  s.phase = 'playing';
  s.pile = [];
  s.step = 0;
  for (const q of Object.values(s.players)) Object.assign(q, { hand: draw(HAND, rng), played: null });
}

function startReveal(s, rng) {
  const played = Object.values(s.players).flatMap((q) => (q.played ? [q.played] : []));
  s.pile = shuffle([...s.base, ...played], rng);
  s.step = 0;
  s.phase = 'revealing';
  s.last = `Round ${s.round}: ${s.pile.length} cards shuffled`;
}

function endRound(s, rng) {
  if (s.round >= ROUNDS) return finishRace(s, rng);
  const running = s.mascots.filter((x) => !x.out);
  // If nobody made the line, the furthest mascot(s) survive so the race always goes on.
  const line = Math.min(CHECKPOINTS[s.round - 1], Math.max(...running.map((x) => x.col)));
  const cut = running.filter((x) => x.col < line);
  s.outSeq += 1;
  for (const x of cut) x.out = { kind: 'cut', at: s.outSeq };
  s.last = cut.length
    ? `${cut.map((x) => MASCOTS[s.mascots.indexOf(x)].name).join(' and ')} missed the checkpoint`
    : 'Everyone made the checkpoint';
  if (!s.mascots.some((x) => !x.out)) return finishRace(s, rng);
  newRound(s, rng);
}

// Moves one mascot by one card. Exported for tests.
export function playCard(s, c) {
  if (c.kind === 'all') return playGlobal(s, c);
  const x = s.mascots[c.m];
  const name = MASCOTS[c.m].name;
  const text = `${name} ${cardText(c)}`;
  if (x.out) { s.last = `${text}, but ${name} is out`; return; }
  if (c.kind === 'recover') { x.tripped = false; s.last = `${name} is back on their feet`; return; }
  if (c.kind === 'spin') { x.facing *= -1; s.last = `${name} spun around`; return; }
  if (c.kind === 'star' && !x.tripped) {
    const star = STARS
      .filter(([r, col]) => col > x.col && !occupant(s, r, col))
      .sort((a, b) => a[1] - b[1] || Math.abs(a[0] - x.row) - Math.abs(b[0] - x.row))[0];
    if (star) [x.row, x.col] = star;
    s.last = star ? `${name} jumped to a star` : `${name} has no star ahead`;
    return;
  }
  if (c.recover) x.tripped = false; // Recover +n: stand up first, then the full move
  // A tripped mascot only shuffles one space, a star counts as +1 for it.
  const n = c.kind === 'star' ? 1 : c.n;
  const dir = Math.sign(n) * x.facing;
  const steps = x.tripped ? 1 : Math.abs(n);
  s.last = text;
  for (let k = 0; k < steps; k++) {
    const next = x.col + dir;
    if (next < 0) break;
    if (next >= FINISH) { x.col = FINISH; s.winner = c.m; s.last = `${name} crossed the line`; return; }
    const hit = occupant(s, x.row, next);
    if (hit != null) { x.tripped = true; s.last = `${name} bumped into ${MASCOTS[hit].name} and tripped`; return; }
    x.col = next;
  }
  if (!c.shift) return;
  const row = x.row + c.shift;
  if (row < 0 || row >= ROWS) {
    s.outSeq += 1;
    x.out = { kind: 'dnf', at: s.outSeq };
    s.last = `${name} ran off the track`;
    return;
  }
  const hit = occupant(s, row, x.col);
  if (hit != null) { x.tripped = true; s.last = `${name} bumped into ${MASCOTS[hit].name} and tripped`; return; }
  x.row = row;
}

// Global moves can't win or trip anyone: mascots stop short of the line and right behind whoever is in the way.
function playGlobal(s, c) {
  const movers = s.mascots.filter((x) => !x.out);
  movers.sort((a, b) => b.col * b.facing - a.col * a.facing); // the front of the pack moves first
  for (const x of movers) {
    for (let k = 0; k < (x.tripped ? 1 : c.n); k++) {
      const next = x.col + x.facing;
      if (next < 0 || next >= FINISH || occupant(s, x.row, next) != null) break;
      x.col = next;
    }
  }
  s.last = `Everyone moves +${c.n}`;
}

function occupant(s, row, col) {
  const i = s.mascots.findIndex((x) => !x.out && x.row === row && x.col === col);
  return i < 0 ? null : i;
}

// Winner first, then runners by distance, then the out mascots, latest out first.
function finishRace(s, rng) {
  const order = shuffle(MASCOTS.map((_, i) => i), rng).sort((a, b) => {
    if (a === s.winner) return -1;
    if (b === s.winner) return 1;
    const A = s.mascots[a], B = s.mascots[b];
    if (!A.out !== !B.out) return A.out ? 1 : -1;
    if (A.out && A.out.at !== B.out.at) return B.out.at - A.out.at;
    return B.col - A.col;
  });
  s.placing = order;
  s.winner = order[0];
  for (const q of Object.values(s.players)) {
    if (!q.bet) continue;
    q.delta = q.bet.m === s.winner ? q.bet.stake * PAYOUT : -q.bet.stake;
    q.coins += q.delta;
  }
  s.phase = 'results';
}

const draw = (n, rng) => Array.from({ length: n }, () => ({ ...DECK[Math.floor(rng() * DECK.length)] }));

function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
