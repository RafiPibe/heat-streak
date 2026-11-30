// Run: node game.test.mjs
import assert from 'node:assert/strict';
import { apply, newRoom, playCard, START_COINS, RACES, ROUNDS, PAYOUT, FINISH } from './game.js';

const H = 'host', G = 'guest';
const board = (...mascots) => ({ mascots: mascots.map(([row, col, extra]) => ({ row, col, facing: 1, tripped: false, out: null, ...extra })), outSeq: 0, winner: null });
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

// Crossing the line wins
b = board([0, FINISH - 1]);
playCard(b, { kind: 'move', m: 0, n: 3 });
assert.equal(b.winner, 0);

// Full flow: guests can't run host actions, cards get played, rounds end at checkpoints, bets pay 4:1
let s = newRoom('ABCD', H, 'Rafi');
s = apply(s, { type: 'join', id: G, name: 'Sam' });
assert.equal(apply(s, { type: 'start', id: G }), s);
s = apply(s, { type: 'start', id: H });
s = apply(s, { type: 'bet', id: H, m: 0, stake: 30 });
assert.equal(apply(s, { type: 'bet', id: G, m: 0, stake: 500 }).players[G].bet, null);
s = apply(s, { type: 'go', id: H });
assert.equal(s.phase, 'playing');
assert.equal(s.players[H].hand.length, 3);
s = apply(s, { type: 'play', id: H, i: 0 });
assert.equal(s.phase, 'playing');
s = apply(s, { type: 'play', id: G, i: 2 });
assert.equal(s.phase, 'revealing');
assert.equal(s.pile.length, 10);

const runRace = (t) => { let guard = 0; while (t.phase !== 'results') {
  t = t.phase === 'playing' ? apply(t, { type: 'reveal', id: H }) : apply(t, { type: 'tick', id: H });
  assert.ok(++guard < 500);
} return t; };
s = runRace(s);
assert.ok(s.round <= ROUNDS);
assert.equal(s.placing.length, 5);
assert.equal(s.placing[0], s.winner);
assert.equal(s.players[H].delta, s.winner === 0 ? 30 * PAYOUT : -30);
assert.equal(s.players[H].coins, START_COINS + s.players[H].delta);
// Anyone still running beats anyone who is out
const firstOut = s.placing.findIndex((i) => s.mascots[i].out);
if (firstOut > 0) assert.ok(s.placing.slice(firstOut).every((i) => s.mascots[i].out));

for (let r = 1; r < RACES; r++) { s = apply(s, { type: 'next', id: H }); s = apply(s, { type: 'go', id: H }); s = runRace(s); }
s = apply(s, { type: 'next', id: H });
assert.equal(s.phase, 'over');

// Many races never get stuck, and each mascot wins sometimes
const wins = [0, 0, 0, 0, 0];
let t = apply(newRoom('SIMS', H, 'Sim'), { type: 'start', id: H });
for (let i = 0; i < 3000; i++) {
  t = runRace(apply(t, { type: 'go', id: H }));
  wins[t.winner]++;
  t = apply({ ...t, race: 0 }, { type: 'next', id: H });
}
console.log('wins by mascot', wins.join(' '));
assert.ok(wins.every((w) => w > 300));
console.log('ok');

// Checkpoint: behind the line is out, but if nobody made it the leader survives
{
  let c = apply(apply(newRoom('CHEK', H, 'a'), { type: 'start', id: H }), { type: 'go', id: H });
  c = apply(c, { type: 'reveal', id: H });
  c.pile = []; c.step = 0;
  c.mascots.forEach((x, i) => { x.col = [5, 3, 1, 4, 0][i]; });
  c = apply(c, { type: 'tick', id: H });
  assert.deepEqual(c.mascots.map((x) => !!x.out), [false, true, true, false, true]);
  assert.equal(c.round, 2);
  c = apply(c, { type: 'reveal', id: H });
  c.pile = []; c.mascots[0].col = 6; c.mascots[3].col = 6;
  c = apply(c, { type: 'tick', id: H });
  assert.deepEqual(c.mascots.map((x) => !!x.out), [false, true, true, false, true]);
  console.log('checkpoint ok');
}
