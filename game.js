// Pure game rules. The host's browser runs apply() for every message and broadcasts the result.
import { THEMES, DEFAULT_THEME, THEME_IDS, getTheme } from './themes.js';

export { THEMES, DEFAULT_THEME, THEME_IDS, getTheme };

export const ROWS = 5;
export const FINISH = 12; // columns 0..12, crossing 12 wins
export const CHECKPOINTS = [4, 8]; // after round 1 and 2, anyone behind these columns is out (the leader always survives)
export const ROUNDS = 3; // rounds per race
export const RACES = 5; // default; the house rules can change it

// House rules the host can flip in the lobby.
export const RULE_OPTIONS = {
  theme: THEME_IDS, // character & visual theme
  edges: ['out', 'wall', 'wrap'], // off the side of the track: knocked out, bounce off the rail, or come round the other side
  trip: [true, false], // does bumping into someone trip you
  lines: [true, false], // checkpoint lines that knock out stragglers
  globals: [true, false], // Everyone cards in the deck
  races: [3, 5, 7],
};
export const DEFAULT_RULES = { theme: DEFAULT_THEME, edges: 'out', trip: true, lines: true, globals: true, races: RACES };
export const rulesOf = (s) => ({ ...DEFAULT_RULES, ...s.rules });
export const themeOf = (s) => getTheme(rulesOf(s).theme);
export const mascotsOf = (s) => themeOf(s).mascots;
export const BASE_CARDS = 8;
export const HAND = 3;
export const START_MONEY = 10;
export const BETS_EACH = 2; // betting cards per player per race, drafted in snake order
export const TIERS = [[10, 7, 3], [7, 5, 2], [5, 3, 1]]; // a mascot's 3 betting cards, paid for 1st/2nd/3rd
export const RISKY = 2; // risky Yes/No pays 2× if right
// Risky mascot card: 2× for 1st, +2 on the 2nd-place amount, nothing for 3rd.
export const riskyPays = (pay) => [pay[0] * 2, pay[1] + 2, 0];
export const SIDE_TIERS = [5, 4, 3]; // three Yes and three No cards, best first: safe pays this if right; risky pays 2× or loses it
export const MAX_PLAYERS = 6;
export const ORD = ['1st', '2nd', '3rd', '4th', '5th'];
export const STARS = [[2, 3], [4, 4], [0, 5], [3, 7], [1, 8], [2, 10], ...Array.from({ length: ROWS }, (_, r) => [r, FINISH])]; // [row, col], the last ones are on the finish line

export const MASCOTS = THEMES[DEFAULT_THEME].mascots;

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

const resolveTheme = (theme) => (typeof theme === 'string' ? getTheme(theme) : theme) ?? THEMES[DEFAULT_THEME];

// Format a side bet description in the given theme (used when creating and rendering a race).
export function sideBetText(b, theme = THEMES[DEFAULT_THEME]) {
  const t = resolveTheme(theme);
  switch (b?.k) {
    case 'out': return `${t.mascots[b.m].name} gets knocked out`;
    case 'dnf': return `A ${t.noun} runs off the track`;
    case 'early': return 'The race ends before round 3';
    case 'nofinish': return 'Nobody crosses the finish line';
    case 'cut2': return `Two or more ${t.nouns} miss the first checkpoint`;
    case 'edge': return `${t.mascots[0].name} or ${t.mascots[t.mascots.length - 1].name} wins`;
    default: return b?.text ?? '';
  }
}

// One side bet is drawn per race; players can take its Yes card or its No card.
export function sideBetsFor(theme = THEMES[DEFAULT_THEME]) {
  const t = resolveTheme(theme);
  const list = [
    ...t.mascots.map((_, i) => ({ k: 'out', m: i })),
    { k: 'dnf' },
    { k: 'early' },
    { k: 'nofinish' },
    { k: 'cut2' },
    { k: 'edge' },
  ];
  return list.map((b) => ({ ...b, text: sideBetText(b, t) }));
}
export const SIDE_BETS = sideBetsFor(DEFAULT_THEME);

export function sideBetTrue(s) {
  const b = s.side;
  switch (b.k) {
    case 'out': return !!s.mascots[b.m].out;
    case 'dnf': return s.mascots.some((x) => x.out?.kind === 'dnf');
    case 'early': return s.round < ROUNDS;
    case 'nofinish': return !s.mascots.some((x) => x.done != null && !x.walkover);
    case 'cut2': return s.cut1 >= 2;
    case 'edge': return s.winner === 0 || s.winner === mascotsOf(s).length - 1;
  }
}

const HOST_ONLY = ['start', 'reveal', 'tick', 'next', 'skip', 'rules'];

export function cardText(c) {
  if (c.kind === 'all') return `+${c.n}`;
  if (c.kind !== 'move') return c.kind[0].toUpperCase() + c.kind.slice(1);
  const n = c.n > 0 ? `+${c.n}` : `−${-c.n}`;
  if (c.recover) return `Recover ${n}`;
  return c.shift ? `${n} ${c.shift < 0 ? 'left' : 'right'}` : n;
}

// screen: the host is a shared big screen, not a player. It runs the game but never gets a seat, a hand or bets.
export function newRoom(code, hostId, name, theme, screen = false) {
  const s = { code, hostId, phase: 'lobby', race: 0, round: 0, players: {}, order: [], mascots: [], base: [], pile: [], step: 0, winner: null, placing: null, last: null, outSeq: 0, side: null, cut1: 0, fold: 0, taken: [], draft: [], pick: 0 };
  if (theme && RULE_OPTIONS.theme.includes(theme) && theme !== DEFAULT_THEME) s.rules = { ...DEFAULT_RULES, theme };
  if (screen) s.screen = true;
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
      if (s.screen && msg.id === s.hostId) break;
      if (!p && name && Object.keys(s.players).length < MAX_PLAYERS) {
        s.players[msg.id] = { name, money: START_MONEY, bets: [], hand: [], played: null, delta: 0 };
        s.order.push(msg.id); // seating order, clockwise
      }
      break;
    }
    case 'rules': // only between games
      if ((s.phase === 'lobby' || s.phase === 'over') && RULE_OPTIONS[msg.key]?.includes(msg.value)) s.rules = { ...rulesOf(s), [msg.key]: msg.value };
      break;
    case 'start':
      if ((s.phase !== 'lobby' && s.phase !== 'over') || !s.order.length) break;
      for (const q of Object.values(s.players)) q.money = START_MONEY;
      s.race = 0;
      newRace(s, rng);
      break;
    case 'take': {
      // msg.card is a mascot index (takes its best card left) or 'yes' / 'no'
      if (s.phase !== 'drafting' || s.draft[s.pick] !== msg.id) break;
      const card = takeable(s, msg.card);
      if (!card || (card.side && p.bets.some((b) => b.side))) break; // one side of the side bet per player
      const bet = { ...card, risky: !!msg.risky };
      p.bets.push(bet);
      s.taken.push(bet.id);
      s.pick += 1;
      s.last = `${p.name} took ${betText(bet, themeOf(s))}`;
      if (s.pick >= s.draft.length) newRound(s, rng);
      break;
    }
    case 'play': // msg.i picks a card from the hand; no msg.i means pass and keep the cards for later
    case 'pass': {
      if (s.phase !== 'playing' || !p || p.played) break;
      if (msg.type === 'play' && !p.hand[msg.i]) break;
      // The hand lasts the whole race: a played card is gone for good.
      p.played = msg.type === 'play' ? p.hand.splice(msg.i, 1)[0] : 'pass';
      if (Object.values(s.players).every((q) => q.played)) startReveal(s, rng);
      break;
    }
    case 'reveal':
      if (s.phase === 'playing') startReveal(s, rng);
      break;
    case 'skip': // host passes over a drafter who dropped out
      if (s.phase !== 'drafting') break;
      s.last = `${s.players[s.draft[s.pick]]?.name ?? 'A player'} was skipped`;
      s.pick += 1;
      if (s.pick >= s.draft.length) newRound(s, rng);
      break;
    case 'leave': {
      if (!p) break;
      delete s.players[msg.id];
      s.order = s.order.filter((id) => id !== msg.id);
      if (s.hostId === msg.id && s.order.length) s.hostId = s.order[0];
      s.last = `${p.name} left the game`;
      // Drop their remaining picks; if that empties the draft or leaves only played cards, move on.
      s.draft = s.draft.filter((id, i) => i < s.pick || id !== msg.id);
      const left = Object.values(s.players);
      if (s.screen && !left.length) Object.assign(s, { phase: 'lobby', race: 0, round: 0, fold: 0, mascots: freshMascots() }); // the screen is still up: wait for new players
      if (s.phase === 'drafting' && s.pick >= s.draft.length && left.length) newRound(s, rng);
      if (s.phase === 'playing' && left.length && left.every((q) => q.played)) startReveal(s, rng);
      break;
    }
    case 'tick':
      if (s.phase !== 'revealing') break;
      if (s.step < s.pile.length) {
        playCard(s, s.pile[s.step]);
        s.step += 1;
        if (raceOver(s)) finishRace(s, rng);
      } else endRound(s, rng);
      break;
    case 'ready': // big screen: players say they're set for the next race
      if (s.phase === 'results' && p) p.ready = true;
      break;
    case 'next':
      if (s.phase !== 'results') break;
      if (s.race >= rulesOf(s).races) s.phase = 'over';
      else newRace(s, rng);
      break;
  }
  return s;
}

const freshMascots = () => MASCOTS.map((_, i) => ({ row: i, col: 0, facing: 1, tripped: false, out: null }));

function newRace(s, rng) {
  s.race += 1;
  s.round = 0;
  s.phase = 'drafting';
  s.mascots = freshMascots();
  const r = rulesOf(s);
  // Leave out side bets the house rules make impossible.
  const sides = sideBetsFor(themeOf(s)).filter((b) => !(b.k === 'dnf' && r.edges !== 'out') && !(b.k === 'cut2' && !r.lines) && !(b.k === 'out' && !r.lines && r.edges !== 'out'));
  s.side = sides[Math.floor(rng() * sides.length)];
  s.base = draw(BASE_CARDS, rng, r);
  s.cut1 = 0;
  s.fold = 0; // board columns folded away behind a passed line
  s.taken = [];
  s.pick = 0;
  // Snake draft: clockwise from this race's first player, then back, so the first player also picks last.
  const ids = s.order.filter((id) => s.players[id]);
  const start = (s.race - 1) % ids.length;
  const round = [...ids.slice(start), ...ids.slice(0, start)];
  s.draft = Array.from({ length: BETS_EACH }, (_, i) => (i % 2 ? [...round].reverse() : round)).flat();
  s.pile = [];
  s.step = 0;
  s.winner = null;
  s.placing = null;
  s.last = null;
  // The round 1 hand comes with the draft, so players can bet with it in mind.
  for (const q of Object.values(s.players)) Object.assign(q, { bets: [], hand: draw(HAND, rng, r), played: null, delta: 0, ready: false });
}

// The best card still on the table for a mascot, or the Yes / No card.
export function takeable(s, card) {
  if (card === 'yes' || card === 'no') {
    const tier = SIDE_TIERS.findIndex((_, t) => !s.taken.includes(`${card}-${t}`));
    return tier < 0 ? null : { id: `${card}-${tier}`, side: card, pay: SIDE_TIERS[tier] };
  }
  if (!MASCOTS[card]) return null;
  const tier = TIERS.findIndex((_, t) => !s.taken.includes(`${card}-${t}`));
  return tier < 0 ? null : { id: `${card}-${tier}`, m: card, pay: TIERS[tier] };
}

export function betText(b, theme = THEMES[DEFAULT_THEME]) {
  const t = resolveTheme(theme);
  const how = b.risky ? 'risky' : 'safe';
  return b.side ? `${b.side === 'yes' ? 'Yes' : 'No'} $${b.pay} (${how})` : `${t.mascots[b.m].name} ${b.pay.join('/')} (${how})`;
}

export function betPayout(s, b) {
  if (b.side) {
    const right = (b.side === 'yes') === sideBetTrue(s);
    return right ? (b.risky ? b.pay * RISKY : b.pay) : (b.risky ? -b.pay : 0);
  }
  const place = s.placing.indexOf(b.m);
  return (b.risky ? riskyPays(b.pay) : b.pay)[place] ?? 0;
}

function newRound(s, rng) {
  s.round += 1;
  s.phase = 'playing';
  s.pile = [];
  s.step = 0;
  // No new cards after the draft: whatever is left in the hand is all you get this race. An empty hand sits the round out.
  for (const q of Object.values(s.players)) {
    if (s.round === 1 && !q.hand.length) q.hand = draw(HAND, rng, rulesOf(s)); // joined after the deal
    q.played = q.hand.length ? null : 'pass';
  }
  if (Object.values(s.players).every((q) => q.played)) startReveal(s, rng); // nobody has a card left to add
}

function startReveal(s, rng) {
  const played = Object.values(s.players).flatMap((q) => (q.played && q.played !== 'pass' ? [q.played] : []));
  s.pile = shuffle([...s.base, ...played], rng);
  s.step = 0;
  s.phase = 'revealing';
  s.last = `Round ${s.round}: ${s.pile.length} cards shuffled`;
}

function endRound(s, rng) {
  if (s.round >= ROUNDS) return finishRace(s, rng);
  if (!rulesOf(s).lines) { s.last = `Round ${s.round} done`; return newRound(s, rng); }
  const running = s.mascots.filter(racing);
  // If nobody made the line, the furthest mascot(s) survive so the race always goes on.
  const line = Math.min(CHECKPOINTS[s.round - 1], Math.max(...running.map((x) => x.col)));
  const cut = running.filter((x) => x.col < line);
  s.fold = line;
  if (s.round === 1) s.cut1 = cut.length;
  s.outSeq += 1;
  for (const x of cut) x.out = { kind: 'cut', at: s.outSeq };
  const mascots = mascotsOf(s);
  s.last = cut.length
    ? `${cut.map((x) => mascots[s.mascots.indexOf(x)].name).join(' and ')} missed the checkpoint`
    : 'Everyone made the checkpoint';
  if (raceOver(s)) return finishRace(s, rng);
  newRound(s, rng);
}

// Moves one mascot by one card. Exported for tests.
export function playCard(s, c) {
  if (c.kind === 'all') return playGlobal(s, c);
  const x = s.mascots[c.m];
  const name = mascotsOf(s)[c.m].name;
  const text = `${name} ${cardText(c)}`;
  if (!racing(x)) { s.last = `${text}, but ${name} is ${x.out ? 'out' : 'already home'}`; return; }
  if (c.kind === 'recover') { x.tripped = false; s.last = `${name} is back on their feet`; return; }
  if (c.kind === 'spin') { x.facing *= -1; s.last = `${name} spun around`; return; }
  if (c.kind === 'star' && !x.tripped) {
    const star = STARS
      .filter(([r, col]) => col > x.col && (col === FINISH || occupant(s, r, col) == null))
      .sort((a, b) => a[1] - b[1] || Math.abs(a[0] - x.row) - Math.abs(b[0] - x.row))[0];
    [x.row, x.col] = star; // there's always one ahead: the finish line has a star in every lane
    if (x.col === FINISH) { x.done = placed(s); s.last = `${name} jumped to a star and crossed the line in ${ORD[x.done]}`; return; }
    s.last = `${name} jumped to a star`;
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
    if (next < s.fold) { // behind the start, or off the folded-up back of the board
      if (s.fold && rulesOf(s).edges === 'out') return runOff(s, x, name, 'fell off the back of the board', x.row, next);
      break;
    }
    if (next >= FINISH) { x.col = FINISH; x.done = placed(s); s.last = `${name} crossed the line in ${ORD[x.done]}`; return; }
    const hit = occupant(s, x.row, next);
    if (hit != null) return bump(s, x, hit);
    x.col = next;
  }
  if (!c.shift) return;
  let row = x.row + c.shift;
  if (row < 0 || row >= ROWS) {
    const { edges } = rulesOf(s);
    if (edges === 'wall') { s.last = `${name} bounced off the rail`; return; }
    if (edges === 'wrap') row = (row + ROWS) % ROWS;
    else return runOff(s, x, name, 'ran off the track', row, x.col);
  }
  const hit = occupant(s, row, x.col);
  if (hit != null) return bump(s, x, hit);
  x.row = row;
}

// row and col are the spot just off the board, so the screen can show the fall.
function runOff(s, x, name, how, row, col) {
  s.outSeq += 1;
  x.out = { kind: 'dnf', at: s.outSeq, row, col };
  s.last = `${name} ${how}`;
}

function bump(s, x, hit) {
  const mascots = mascotsOf(s);
  const name = mascots[s.mascots.indexOf(x)].name;
  if (!rulesOf(s).trip) { s.last = `${name} bumped into ${mascots[hit].name}`; return; }
  x.tripped = true;
  s.last = `${name} bumped into ${mascots[hit].name} and tripped`;
}

// Global moves can't win or trip anyone: mascots stop short of the line and right behind whoever is in the way.
function playGlobal(s, c) {
  const movers = s.mascots.filter(racing);
  movers.sort((a, b) => b.col * b.facing - a.col * a.facing); // the front of the pack moves first
  for (const x of movers) {
    for (let k = 0; k < (x.tripped ? 1 : c.n); k++) {
      const next = x.col + x.facing;
      if (next < s.fold || next >= FINISH || occupant(s, x.row, next) != null) break;
      x.col = next;
    }
  }
  s.last = `Everyone moves +${c.n}`;
}

function occupant(s, row, col) {
  const i = s.mascots.findIndex((x) => !x.out && x.row === row && x.col === col);
  return i < 0 ? null : i;
}

// Crossing the line only locks in a place (1st, 2nd...). The race runs on until every place is settled.
const racing = (x) => !x.out && x.done == null;
const placed = (s) => s.mascots.filter((x) => x.done != null).length;

// Places: finishers in the order they crossed, then runners by distance, then the out mascots, latest out first.
export const byPlace = (s) => (a, b) => {
  const A = s.mascots[a], B = s.mascots[b];
  if (A.done != null || B.done != null) return A.done == null ? 1 : B.done == null ? -1 : A.done - B.done;
  if (!A.out !== !B.out) return A.out ? 1 : -1;
  if (A.out && A.out.at !== B.out.at) return B.out.at - A.out.at;
  return B.col - A.col;
};

// With one mascot still running (or none) every place is decided: the last one standing walks home.
function raceOver(s) {
  const running = s.mascots.filter(racing);
  if (running.length !== 1) return running.length === 0;
  const x = running[0];
  Object.assign(x, { col: FINISH, done: placed(s), walkover: true });
  s.last = `${mascotsOf(s)[s.mascots.indexOf(x)].name} is the last one running and walks home in ${ORD[x.done]}`;
  return true;
}

function finishRace(s, rng) {
  const order = shuffle(MASCOTS.map((_, i) => i), rng).sort(byPlace(s)); // shuffled first so exact ties fall randomly
  s.placing = order;
  s.winner = order[0];
  s.yes = sideBetTrue(s);
  for (const q of Object.values(s.players)) {
    for (const b of q.bets) b.won = betPayout(s, b);
    q.delta = q.bets.reduce((sum, b) => sum + b.won, 0);
    q.money += q.delta;
  }
  s.phase = 'results';
}

const draw = (n, rng, r = DEFAULT_RULES) => {
  const deck = r.globals ? DECK : DECK.filter((c) => c.kind !== 'all');
  return Array.from({ length: n }, () => ({ ...deck[Math.floor(rng() * deck.length)] }));
};

function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
