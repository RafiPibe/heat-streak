// Run: node game.test.mjs
import assert from 'node:assert/strict';
import { apply, newRoom, playCard, betPayout, betText, rulesOf, themeOf, mascotsOf, sideBetText, sideBetsFor, THEMES, DEFAULT_THEME, THEME_IDS, RACES, ROUNDS, FINISH, START_MONEY } from './game.js';

const H = 'host', G = 'guest';
const board = (...mascots) => ({ mascots: mascots.map(([row, col, extra]) => ({ row, col, facing: 1, tripped: false, out: null, ...extra })), outSeq: 0, winner: null, fold: 0 });
const at = (x) => [x.row, x.col];

// Plain move, and moving back stops at the start line
let b = board([0, 0], [1, 0]);
playCard(b, { kind: 'move', m: 0, n: 3 });
assert.deepEqual(at(b.mascots[0]), [0, 3]);
playCard(b, { kind: 'move', m: 0, n: -2 }); playCard(b, { kind: 'move', m: 0, n: -2 });
assert.deepEqual(at(b.mascots[0]), [0, 0]);

// Lane change: left goes up a row, off the edge is a DNF
playCard(b, { kind: 'move', m: 1, n: 2, shift: 1 });
assert.deepEqual(at(b.mascots[1]), [2, 2]);
playCard(b, { kind: 'move', m: 0, n: 1, shift: -1 });
assert.equal(b.mascots[0].out.kind, 'dnf');

// Backing off the folded-up part of the board is a DNF, Everyone cards just stop at the edge
b = { ...board([0, 5], [2, 4]), fold: 4 };
playCard(b, { kind: 'move', m: 0, n: -2 });
assert.equal(b.mascots[0].out.kind, 'dnf');
b.mascots[1].facing = -1;
playCard(b, { kind: 'all', n: 2 });
assert.deepEqual(at(b.mascots[1]), [2, 4]);
assert.equal(b.mascots[1].out, null);

// Bump: mover stops behind and trips, the other is fine. Tripped moves 1 until Recover.
b = board([0, 2], [0, 4]);
playCard(b, { kind: 'move', m: 0, n: 3 });
assert.deepEqual(at(b.mascots[0]), [0, 3]);
assert.equal(b.mascots[0].tripped, true);
assert.equal(b.mascots[1].tripped, false);
playCard(b, { kind: 'move', m: 0, n: 2, shift: 1 }); // 1 forward is blocked, so it bumps again and stays
assert.deepEqual(at(b.mascots[0]), [0, 3]);
playCard(b, { kind: 'move', m: 0, n: -3 });
assert.deepEqual(at(b.mascots[0]), [0, 2]);
playCard(b, { kind: 'recover', m: 0 });
playCard(b, { kind: 'move', m: 0, n: -2 });
assert.deepEqual(at(b.mascots[0]), [0, 0]);

// Spin flips + and −
b = board([2, 5]);
playCard(b, { kind: 'spin', m: 0 });
playCard(b, { kind: 'move', m: 0, n: 2 });
assert.equal(b.mascots[0].col, 3);
playCard(b, { kind: 'move', m: 0, n: -1 });
assert.equal(b.mascots[0].col, 4);

// Star: nearest free star ahead, closest row breaks ties. Stars at [2,3] [4,4] [0,5] [3,7] [1,8] [2,10]
b = board([2, 0], [4, 4]);
playCard(b, { kind: 'star', m: 0 });
assert.deepEqual(at(b.mascots[0]), [2, 3]);
playCard(b, { kind: 'star', m: 0 }); // [4,4] is taken, so [0,5]
assert.deepEqual(at(b.mascots[0]), [0, 5]);

// Global: everyone moves, spun ones go back, nobody trips or wins, recover version stands them up first
b = board([0, 5], [0, 4], [1, FINISH - 1], [2, 3, { facing: -1 }], [3, 2, { tripped: true }]);
playCard(b, { kind: 'all', n: 2 });
assert.deepEqual(b.mascots.map((x) => x.col), [7, 6, FINISH - 1, 1, 3]);
assert.ok(b.mascots.every((x, i) => x.tripped === (i === 4)));
assert.equal(b.winner, null);
// Recover +2 for one mascot: stands up, then moves the full 2
b = board([3, 2, { tripped: true }]);
playCard(b, { kind: 'move', m: 0, n: 2, recover: true });
assert.deepEqual([b.mascots[0].col, b.mascots[0].tripped], [4, false]);
b = board([0, 5], [0, 4]);
b.mascots[0].facing = -1; // walking back into the one behind: stops, no trip
playCard(b, { kind: 'all', n: 1 });
assert.deepEqual(b.mascots.map((x) => [x.col, x.tripped]), [[5, false], [4, false]]);

// Crossing the line locks in a place; cards for a finished mascot do nothing; globals skip it
b = board([0, FINISH - 1], [1, FINISH - 2], [2, 3]);
playCard(b, { kind: 'move', m: 0, n: 3 });
assert.equal(b.mascots[0].done, 0);
playCard(b, { kind: 'move', m: 0, n: -2 });
assert.equal(b.mascots[0].col, FINISH);
playCard(b, { kind: 'all', n: 2 });
assert.equal(b.mascots[0].col, FINISH);
playCard(b, { kind: 'move', m: 1, n: 2 });
assert.equal(b.mascots[1].done, 1);


// Every drafter in turn takes the first mascot with cards left, safe
const draftAll = (t) => { while (t.phase === 'drafting') {
  const m = [0, 1, 2, 3, 4].find((i) => !t.taken.includes(`${i}-2`));
  t = apply(t, { type: 'take', id: t.draft[t.pick], card: m, risky: false });
} return t; };

// Snake draft: clockwise, then back, so the first player picks last; the first player rotates each race
const C = 'third';
let s = newRoom('ABCD', H, 'Rafi');
s = apply(s, { type: 'join', id: G, name: 'Sam' });
s = apply(s, { type: 'join', id: C, name: 'Kai' });
assert.equal(apply(s, { type: 'start', id: G }), s);
s = apply(s, { type: 'start', id: H });
assert.equal(s.phase, 'drafting');
const draftHand = s.players[H].hand; // dealt with the draft, kept for round 1
assert.equal(draftHand.length, 3);
assert.deepEqual(s.draft, [H, G, C, C, G, H]);
assert.ok(s.side.text);
assert.equal(apply(s, { type: 'take', id: G, card: 4 }).pick, 0);

// A mascot's cards go best first; nobody holds both Yes and No
s = apply(s, { type: 'take', id: H, card: 4, risky: true });
s = apply(s, { type: 'take', id: G, card: 4 });
assert.deepEqual(s.players[H].bets[0].pay, [10, 7, 3]);
assert.deepEqual(s.players[G].bets[0].pay, [7, 5, 2]);
s = apply(s, { type: 'take', id: C, card: 'yes' });
assert.equal(apply(s, { type: 'take', id: C, card: 'no' }).pick, 3);
assert.equal(apply(s, { type: 'take', id: C, card: 'yes' }).pick, 3); // already taken
s = apply(s, { type: 'take', id: C, card: 4 });
assert.deepEqual(s.players[C].bets[1].pay, [5, 3, 1]);
assert.equal(apply(s, { type: 'take', id: G, card: 4 }).pick, 4); // Chili is out of cards
s = apply(s, { type: 'take', id: G, card: 'no', risky: true });
s = apply(s, { type: 'take', id: H, card: 0 });
assert.equal(s.phase, 'playing');
assert.deepEqual(s.players[H].hand, draftHand);

// Payouts: safe pays by place; risky pays 2x for 1st, +2 for 2nd, 0 for 3rd; Yes/No safe 5 / risky 10 or −5
{
  const r = { placing: [4, 0, 1, 2, 3], winner: 4, mascots: s.mascots, side: { k: 'edge' }, round: 2, cut1: 0 };
  const card = (m, risky, pay = [10, 7, 3]) => ({ m, pay, risky });
  assert.equal(betPayout(r, card(4, false)), 10);
  assert.equal(betPayout(r, card(4, true)), 20);
  assert.equal(betPayout(r, card(0, false)), 7);
  assert.equal(betPayout(r, card(0, true)), 9);
  assert.equal(betPayout(r, card(1, true)), 0);
  assert.equal(betPayout(r, card(1, false)), 3);
  assert.equal(betPayout(r, card(2, false)), 0);
  assert.equal(betPayout(r, { side: 'yes', pay: 5, risky: true }), 10); // Chili won, so "Pickles or Chili wins" is true
  assert.equal(betPayout(r, { side: 'yes', pay: 3, risky: false }), 3);
  assert.equal(betPayout(r, { side: 'no', pay: 5, risky: false }), 0);
  assert.equal(betPayout(r, { side: 'no', pay: 4, risky: true }), -4);
}

// Three Yes and three No cards, best first, still one side card per player
{
  let y = newRoom('SIDE', H, 'a');
  for (const [id, n] of [[G, 'b'], [C, 'c'], ['d', 'd']]) y = apply(y, { type: 'join', id, name: n });
  y = apply(y, { type: 'start', id: H });
  const pays = [];
  for (let k = 0; k < 4; k++) {
    const id = y.draft[y.pick];
    y = apply(y, { type: 'take', id, card: 'yes' });
    pays.push(y.players[id].bets.at(-1)?.pay);
  }
  assert.deepEqual(pays, [5, 4, 3, undefined]); // the fourth taker finds none left
  assert.equal(y.pick, 3);
  console.log('side tiers ok');
}

const runRace = (t) => { let guard = 0; while (t.phase !== 'results') {
  if (t.phase === 'drafting') t = draftAll(t);
  else t = t.phase === 'playing' ? apply(t, { type: 'reveal', id: H }) : apply(t, { type: 'tick', id: H });
  assert.ok(++guard < 500);
} return t; };
s = runRace(s);
assert.ok(s.round <= ROUNDS);
assert.equal(s.placing.length, 5);
assert.equal(s.placing[0], s.winner);
for (const id of [H, G, C]) {
  const p = s.players[id];
  assert.equal(p.delta, p.bets.reduce((sum, b) => sum + betPayout(s, b), 0));
  assert.equal(p.money, START_MONEY + p.delta);
}
// Anyone still running beats anyone who is out
const firstOut = s.placing.findIndex((i) => s.mascots[i].out);
if (firstOut > 0) assert.ok(s.placing.slice(firstOut).every((i) => s.mascots[i].out));

s = apply(s, { type: 'next', id: H });
assert.deepEqual(s.draft, [G, C, H, H, C, G]);
s = runRace(s);
for (let r = 2; r < RACES; r++) { s = apply(s, { type: 'next', id: H }); s = runRace(s); }
s = apply(s, { type: 'next', id: H });
assert.equal(s.phase, 'over');

// Many races never get stuck, and each mascot wins sometimes
const wins = [0, 0, 0, 0, 0];
let t = apply(newRoom('SIMS', H, 'Sim'), { type: 'start', id: H });
for (let i = 0; i < 3000; i++) {
  t = runRace(t);
  wins[t.winner]++;
  t = apply({ ...t, race: 0 }, { type: 'next', id: H });
}
console.log('wins by mascot', wins.join(' '));
assert.ok(wins.every((w) => w > 300));
console.log('ok');

// Checkpoint: behind the line is out, but if nobody made it the leader survives
{
  let c = draftAll(apply(newRoom('CHEK', H, 'a'), { type: 'start', id: H }));
  c = apply(c, { type: 'reveal', id: H });
  c.pile = []; c.step = 0;
  c.mascots.forEach((x, i) => { x.col = [5, 3, 1, 4, 0][i]; });
  c = apply(c, { type: 'tick', id: H });
  assert.deepEqual(c.mascots.map((x) => !!x.out), [false, true, true, false, true]);
  assert.equal(c.round, 2);
  assert.equal(c.fold, 4);
  c = apply(c, { type: 'reveal', id: H });
  c.pile = []; c.mascots[0].col = 6; c.mascots[3].col = 6;
  c = apply(c, { type: 'tick', id: H });
  assert.deepEqual(c.mascots.map((x) => !!x.out), [false, true, true, false, true]);
  console.log('checkpoint ok');
}

// Fold follows the line actually drawn (the leader-survives rule can pull it back), and resets each race
{
  let c = draftAll(apply(newRoom('FOLD', H, 'a'), { type: 'start', id: H }));
  c = apply(c, { type: 'reveal', id: H });
  c.pile = []; c.step = 0;
  c.mascots.forEach((x, i) => { x.col = [2, 1, 0, 0, 0][i]; });
  c = apply(c, { type: 'tick', id: H });
  assert.equal(c.fold, 2);
  c = runRace(c);
  c = apply(c, { type: 'next', id: H });
  assert.equal(c.fold, 0);
  console.log('fold ok');
}

// Leaving: picks are dropped, the host passes on, and nobody waits on a missing card
{
  let l = newRoom('LEAV', H, 'Rafi');
  l = apply(l, { type: 'join', id: G, name: 'Sam' });
  l = apply(l, { type: 'join', id: C, name: 'Kai' });
  l = apply(l, { type: 'start', id: H });
  assert.deepEqual(l.draft, [H, G, C, C, G, H]);
  l = apply(l, { type: 'take', id: H, card: 0 });
  l = apply(l, { type: 'leave', id: G });
  assert.deepEqual(l.draft, [H, C, C, H]);
  assert.equal(l.draft[l.pick], C);
  assert.equal(apply(l, { type: 'skip', id: C }), l); // only the host skips
  l = apply(l, { type: 'skip', id: H });
  assert.equal(l.draft[l.pick], C);
  l = apply(l, { type: 'take', id: C, card: 1 });
  l = apply(l, { type: 'take', id: H, card: 2 });
  assert.equal(l.phase, 'playing');
  l = apply(l, { type: 'play', id: C, i: 0 });
  l = apply(l, { type: 'leave', id: H });
  assert.equal(l.hostId, C);
  assert.equal(l.phase, 'revealing');
  console.log('leave ok');
}

// Last one standing runs home and wins; the first knocked out finishes last
{
  let w = draftAll(apply(newRoom('LAST', H, 'a'), { type: 'start', id: H }));
  w = apply(w, { type: 'reveal', id: H });
  w.pile = []; w.step = 0;
  w.mascots.forEach((x, i) => { x.col = [5, 3, 1, 4, 0][i]; });
  w = apply(w, { type: 'tick', id: H }); // line 1 cuts Toastie, Big Moose and Chili
  assert.equal(w.phase, 'playing');
  w = apply(w, { type: 'reveal', id: H });
  w.pile = [{ kind: 'move', m: 3, n: 1, shift: 1 }, { kind: 'move', m: 0, n: 1 }]; w.step = 0;
  w.mascots[3].row = 4; // Inky runs off the bottom edge
  w = apply(w, { type: 'tick', id: H });
  assert.equal(w.phase, 'results');
  assert.equal(w.winner, 0);
  assert.equal(w.mascots[0].col, FINISH);
  assert.equal(w.placing[0], 0);
  assert.equal(w.placing[1], 3); // last knocked out is 2nd
  assert.deepEqual(w.placing.slice(2), [1, 2, 4]); // cut together, ordered by distance
  console.log('last standing ok');
}

// The race goes on after 1st: places 1st..3rd by crossing order, the rest by distance at the end
{
  let f = draftAll(apply(newRoom('FIN2', H, 'a'), { type: 'start', id: H }));
  f = apply(f, { type: 'reveal', id: H });
  f.mascots.forEach((x, i) => { x.col = [11, 10, 2, 11, 5][i]; });
  f.pile = [{ kind: 'move', m: 3, n: 2 }, { kind: 'move', m: 0, n: 1 }, { kind: 'move', m: 1, n: 3 }]; f.step = 0;
  f = apply(f, { type: 'tick', id: H });
  assert.equal(f.phase, 'revealing'); // Inky is 1st, but the race isn't over
  f = apply(f, { type: 'tick', id: H });
  f = apply(f, { type: 'tick', id: H });
  assert.deepEqual([f.mascots[3].done, f.mascots[0].done, f.mascots[1].done], [0, 1, 2]);
  f.round = ROUNDS;
  f = apply(f, { type: 'tick', id: H }); // end of the last round
  assert.equal(f.phase, 'results');
  assert.deepEqual(f.placing, [3, 0, 1, 4, 2]);
  assert.equal(f.winner, 3);
  console.log('race runs on after 1st ok');
}

// House rules: host only, between games only, valid values only, and each one changes play
{
  let h = apply(newRoom('RULE', H, 'a'), { type: 'join', id: G, name: 'b' });
  assert.equal(apply(h, { type: 'rules', id: G, key: 'races', value: 3 }), h);
  assert.equal(apply(h, { type: 'rules', id: H, key: 'races', value: 4 }).rules, undefined);
  for (const [key, value] of [['edges', 'wrap'], ['trip', false], ['lines', false], ['globals', false], ['races', 3]]) h = apply(h, { type: 'rules', id: H, key, value });
  assert.deepEqual(h.rules, { theme: 'classic', edges: 'wrap', trip: false, lines: false, globals: false, races: 3 });
  h = apply(h, { type: 'start', id: H });
  assert.equal(apply(h, { type: 'rules', id: H, key: 'races', value: 7 }).rules.races, 3); // locked once the game is on
  assert.ok(!['dnf', 'cut2', 'out'].includes(h.side.k)); // impossible side bets left out
  assert.ok([...h.base, ...h.players[H].hand].every((c) => c.kind !== 'all')); // no Everyone cards

  const r = (rules, ...m) => ({ ...board(...m), rules });
  let e = r({ edges: 'wrap' }, [0, 2]);
  playCard(e, { kind: 'move', m: 0, n: 1, shift: -1 });
  assert.deepEqual([e.mascots[0].row, e.mascots[0].out], [4, null]); // came round the other side
  e = r({ edges: 'wall' }, [4, 2]);
  playCard(e, { kind: 'move', m: 0, n: 1, shift: 1 });
  assert.deepEqual([e.mascots[0].row, e.mascots[0].col, e.mascots[0].out], [4, 3, null]); // bounced off the rail
  e = r({ trip: false }, [0, 2], [0, 4]);
  playCard(e, { kind: 'move', m: 0, n: 3 });
  assert.deepEqual([e.mascots[0].col, e.mascots[0].tripped], [3, false]);

  h = runRace(h); // runRace drafts and plays through
  assert.ok(h.mascots.every((x) => x.out == null)); // no lines, no wrap-offs: nobody gets knocked out
  for (let k = 1; k < 3; k++) h = runRace(apply(h, { type: 'next', id: H }));
  assert.equal(apply(h, { type: 'next', id: H }).phase, 'over'); // 3 races
  console.log('house rules ok');
}

// One hand per race: played cards are gone, no refills, passing keeps your cards, an empty hand sits out
{
  let k = apply(newRoom('HAND', H, 'a'), { type: 'join', id: G, name: 'b' });
  k = draftAll(apply(k, { type: 'start', id: H }));
  const start = [...k.players[H].hand];
  k = apply(k, { type: 'play', id: H, i: 1 });
  k = apply(k, { type: 'pass', id: G });
  assert.equal(k.phase, 'revealing');
  assert.equal(k.pile.length, 9); // 8 race cards + Rafi's; Sam passed
  assert.deepEqual(k.players[H].hand, [start[0], start[2]]);
  assert.equal(k.players[G].hand.length, 3);
  const toNextRound = (t) => { while (t.phase === 'revealing') { t.mascots.forEach((x) => { x.col = 8; x.out = null; x.done = null; }); t = apply(t, { type: 'tick', id: H }); } return t; };
  k = toNextRound(k);
  assert.equal(k.round, 2);
  assert.deepEqual(k.players[H].hand, [start[0], start[2]]); // nothing dealt for round 2
  k = apply(k, { type: 'play', id: H, i: 0 });
  k = apply(k, { type: 'play', id: H, i: 0 }); // already played this round
  assert.equal(k.players[H].hand.length, 1);
  k = apply(k, { type: 'play', id: G, i: 0 });
  k = toNextRound(k);
  k = apply(k, { type: 'play', id: H, i: 0 });
  assert.equal(k.players[H].hand.length, 0);
  console.log('one hand per race ok');
}

// Themes: classic fallback, host-only switching, side bets, bets, and race logs
{
  assert.deepEqual(THEME_IDS, ['classic', 'uma']);
  assert.equal(themeOf({}).id, DEFAULT_THEME);
  assert.equal(themeOf({ rules: { races: 3 } }).id, 'classic');

  const u = newRoom('UMAA', H, 'Rafi', 'uma');
  assert.equal(rulesOf(u).theme, 'uma');
  assert.deepEqual(mascotsOf(u).map((m) => m.name), ['Mambo', 'Oguri', 'Golshi', 'Urara', 'Tachyon']);
  assert.equal(newRoom('BADT', H, 'Rafi', 'nope').rules, undefined);
  assert.equal(newRoom('DEFU', H, 'Rafi').rules, undefined);

  let sw = apply(newRoom('SWCH', H, 'Rafi'), { type: 'join', id: G, name: 'Sam' });
  assert.equal(apply(sw, { type: 'rules', id: G, key: 'theme', value: 'uma' }), sw);
  assert.equal(apply(sw, { type: 'rules', id: H, key: 'theme', value: 'nope' }).rules, undefined);
  sw = apply(sw, { type: 'rules', id: H, key: 'theme', value: 'uma' });
  assert.equal(rulesOf(sw).theme, 'uma');
  sw = apply(sw, { type: 'start', id: H });
  assert.equal(apply(sw, { type: 'rules', id: H, key: 'theme', value: 'classic' }).rules.theme, 'uma'); // locked mid-game
  assert.equal(THEMES.uma.mascots.length, 5);

  const umaSides = sideBetsFor('uma');
  assert.ok(umaSides.some((b) => b.text === 'Mambo or Tachyon wins'));
  assert.ok(umaSides.some((b) => b.text === 'Golshi gets knocked out'));
  assert.ok(umaSides.some((b) => b.text === 'A racer runs off the track'));
  assert.ok(umaSides.some((b) => b.text === 'Two or more racers miss the first checkpoint'));
  assert.equal(sideBetText({ k: 'edge' }, 'classic'), 'Pickles or Chili wins');
  assert.equal(sideBetText({ k: 'edge' }, 'uma'), 'Mambo or Tachyon wins');

  sw = apply(sw, { type: 'take', id: H, card: 2, risky: true });
  assert.equal(sw.last, 'Rafi took Golshi 10/7/3 (risky)');
  assert.equal(betText({ m: 4, pay: [7, 5, 2], risky: false }, 'uma'), 'Tachyon 7/5/2 (safe)');

  // Play, bump, checkpoint cut, and walkover log messages use Umamusume names
  let p = { ...board([0, 2], [0, 4], [2, 1]), rules: { theme: 'uma' } };
  playCard(p, { kind: 'move', m: 0, n: 3 });
  assert.equal(p.last, 'Mambo bumped into Oguri and tripped');
  playCard(p, { kind: 'move', m: 2, n: 2 });
  assert.equal(p.last, 'Golshi +2');

  let cutRace = draftAll(apply(newRoom('UCUT', H, 'a', 'uma'), { type: 'start', id: H }));
  cutRace = apply(cutRace, { type: 'reveal', id: H });
  cutRace.pile = []; cutRace.step = 0;
  cutRace.mascots.forEach((x, i) => { x.col = [5, 5, 5, 5, 1][i]; });
  cutRace = apply(cutRace, { type: 'tick', id: H }); // cuts Tachyon at line 1
  assert.equal(cutRace.last, 'Tachyon missed the checkpoint');
  cutRace = apply(cutRace, { type: 'reveal', id: H });
  cutRace.pile = [{ kind: 'move', m: 3, n: 1 }]; cutRace.step = 0;
  cutRace.mascots.forEach((x, i) => { if (i < 3) x.out = { kind: 'dnf', at: i + 1 }; });
  cutRace = apply(cutRace, { type: 'tick', id: H });
  assert.equal(cutRace.phase, 'results');
  assert.equal(cutRace.last, 'Urara is the last one running and walks home in 1st');
  console.log('themes ok');
}

// Big screen: the host runs the game without a seat
{
  let s = newRoom('BIGS', H, 'TV', undefined, true);
  assert.deepEqual(s.order, []);
  assert.equal(apply(s, { type: 'start', id: H }).phase, 'lobby'); // nobody to deal to yet
  assert.deepEqual(apply(s, { type: 'join', id: H, name: 'TV' }).order, []); // a refresh doesn't seat it either
  s = apply(s, { type: 'join', id: G, name: 'Gus' });
  s = apply(s, { type: 'join', id: 'g2', name: 'Ana' });
  assert.equal(apply(s, { type: 'start', id: G }).phase, 'lobby'); // phones can't start it
  s = apply(s, { type: 'start', id: H });
  assert.deepEqual(s.draft, [G, 'g2', 'g2', G]);
  s.draft.forEach((id, m) => { s = apply(s, { type: 'take', id, card: m }); });
  assert.equal(s.phase, 'playing');
  s = apply(apply(s, { type: 'play', id: G, i: 0 }), { type: 'pass', id: 'g2' });
  assert.equal(s.phase, 'revealing');
  for (let k = 0; k < 200 && s.phase !== 'results'; k++) s = apply(apply(s, { type: 'tick', id: H }), { type: 'reveal', id: H });
  assert.equal(s.phase, 'results');
  s = apply(apply(s, { type: 'leave', id: G }), { type: 'leave', id: 'g2' });
  assert.equal(s.phase, 'lobby'); // everyone left: back to the join screen, same host
  assert.equal(s.hostId, H);
  console.log('big screen ok');
}

// Stars on the finish line: past the last star on the track, a star card finishes in the mascot's own lane
{
  const s = board([2, 10], [2, 11], [0, 9]);
  playCard(s, { kind: 'star', m: 0 });
  assert.deepEqual(at(s.mascots[0]), [2, 12]);
  assert.equal(s.mascots[0].done, 0);
  playCard(s, { kind: 'star', m: 1 }); // sharing the lane with someone already home is fine
  assert.deepEqual(at(s.mascots[1]), [2, 12]);
  assert.equal(s.mascots[1].done, 1);
  playCard(s, { kind: 'star', m: 2 }); // there's still a star on the track first
  assert.deepEqual(at(s.mascots[2]), [2, 10]);
  assert.equal(s.mascots[2].done, undefined);
  console.log('finish stars ok');
}

// Running off the track remembers the spot just past the edge; Ready is per player and clears for the next race
{
  const b = board([0, 2], [4, 3], [2, 5]);
  playCard(b, { kind: 'move', m: 0, n: 2, shift: -1 });
  assert.deepEqual(at(b.mascots[0].out), [-1, 4]);
  playCard(b, { kind: 'move', m: 1, n: 2, shift: 1 });
  assert.deepEqual(at(b.mascots[1].out), [5, 5]);
  b.fold = 4;
  playCard(b, { kind: 'move', m: 2, n: -2 });
  assert.deepEqual(at(b.mascots[2].out), [2, 3]);

  let s = apply(apply(newRoom('REDY', H, '', undefined, true), { type: 'join', id: G, name: 'Gus' }), { type: 'start', id: H });
  assert.equal(apply(s, { type: 'ready', id: G }).players[G].ready, false); // only between races
  s.phase = 'results';
  s = apply(s, { type: 'ready', id: G });
  assert.equal(s.players[G].ready, true);
  s = apply(s, { type: 'next', id: H });
  assert.equal(s.phase, 'drafting');
  assert.equal(s.players[G].ready, false);
  console.log('ready ok');
}
