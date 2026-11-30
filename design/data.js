// Sample moment shared by all three concepts: race 2, round 2, card 5 of 10 just flipped.
export const MASCOTS = [
  { id: 'pickles', name: 'Pickles', color: '#86b94f' },
  { id: 'toastie', name: 'Toastie', color: '#e0b26a' },
  { id: 'moose', name: 'Big Moose', color: '#a86f4c' },
  { id: 'inky', name: 'Inky', color: '#8f9cf0' },
  { id: 'chili', name: 'Chili', color: '#e2553b' },
];
export const POS = [
  { row: 0, col: 5 },
  { row: 1, col: 7, tripped: true },
  { row: 2, col: 3 },
  { row: 3, col: 6 },
  { row: 2, col: 9 },
];
export const STARS = [[2, 3], [4, 4], [0, 5], [3, 7], [1, 8], [2, 10]];
export const COLS = 13;
export const ROWS = 5;
export const CHECKPOINTS = [4, 8];
export const PLAYERS = [
  { name: 'Rafi', you: true, money: 24, bets: [{ m: 4, pay: '10 / 7 / 3', risky: true }, { side: 'No', risky: false }] },
  { name: 'Sam', money: 31, bets: [{ m: 3, pay: '10 / 7 / 3', risky: false }, { m: 4, pay: '7 / 5 / 2', risky: false }] },
  { name: 'Kai', money: -5, bets: [{ m: 1, pay: '10 / 7 / 3', risky: true }, { side: 'Yes', risky: true }] },
];
export const CARD = { m: 4, text: '+3 right' };
export const PLAYED = { m: 4, text: 'Recover +2' };
export const SIDE = 'Inky gets knocked out';
export const LOG = ['Chili +3 right, takes the lead', 'Toastie bumped into Pickles and tripped', 'Everyone +1', 'Big Moose spun around'];
export const svg = (id, cls = '') => `<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true"><use href="mascots.svg#${id}"/></svg>`;
export const money = (n) => `${n < 0 ? '−' : ''}$${Math.abs(n)}`;
