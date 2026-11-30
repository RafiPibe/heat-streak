import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/+esm';
import { apply, newRoom, cardText, MASCOTS, STARS, CHECKPOINTS, FINISH, ROWS, ROUNDS, RACES, MAX_PLAYERS, TIERS, RISKY, SIDE_PAY, riskyPays, takeable } from './game.js';

// Shared floww project; Heat Streak only touches the heat_streak schema and heat-streak:* channels.
const sb = createClient('https://qwkosdxnppljktjxxpfl.supabase.co', 'sb_publishable_W2vGXzb33zrbITWtevgaQw_RRhh1Vil', {
  db: { schema: 'heat_streak' },
  auth: { persistSession: false },
});

const app = document.getElementById('app');
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
const me = store.get('hs-id') ?? crypto.randomUUID();
store.set('hs-id', me);

let state = null;
let channel = null;
let timer = null;
let pick = null; // betting card selected in the draft: a mascot index, 'yes' or 'no'
let pickRound = 0;

const isHost = () => state?.hostId === me;
const money = (n) => `${n < 0 ? '−' : ''}$${Math.abs(n) % 1 ? Math.abs(n).toFixed(1) : Math.abs(n)}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// ---------- network ----------

async function enter(code, name, create) {
  if (create) {
    state = newRoom(code, me, name);
    const { error } = await sb.from('rooms').insert({ code, state });
    if (error) return renderHome(error.code === '23505' ? 'That code is taken, try again' : error.message);
  } else {
    const { data, error } = await sb.from('rooms').select('state').eq('code', code).maybeSingle();
    if (error) return renderHome(error.message);
    if (!data) return renderHome(`No room called ${code}`);
    state = data.state;
  }
  store.set('hs-name', name);
  history.replaceState(null, '', `#${code}`);
  renderRoomShell();
  render();

  channel = sb.channel(`heat-streak:${code}`, { config: { broadcast: { self: false } } });
  channel
    .on('broadcast', { event: 'state' }, ({ payload }) => { if (!isHost()) { state = payload; render(); } })
    .on('broadcast', { event: 'intent' }, ({ payload }) => { if (isHost()) dispatch(payload); })
    .subscribe((status) => { if (status === 'SUBSCRIBED') send({ type: 'join', name }); });
}

function send(msg) {
  msg = { ...msg, id: me };
  if (isHost()) dispatch(msg);
  else channel.send({ type: 'broadcast', event: 'intent', payload: msg });
}

// Host only: apply, show, share, save. Always rebroadcast so a fresh joiner gets the current state.
async function dispatch(msg) {
  state = apply(state, msg);
  render();
  channel.send({ type: 'broadcast', event: 'state', payload: state });
  raceClock();
  const { error } = await sb.from('rooms').update({ state, updated_at: new Date().toISOString() }).eq('code', state.code);
  if (error) console.error('save failed', error);
}

function raceClock() {
  const racing = isHost() && state.phase === 'revealing';
  if (racing && !timer) timer = setInterval(() => dispatch({ type: 'tick', id: me }), 1400);
  if (!racing && timer) { clearInterval(timer); timer = null; }
}

// ---------- pieces ----------

const COLS = FINISH + 1;
const FACES = ['pickles', 'toastie', 'moose', 'inky', 'chili'];
const face = (m, cls = 'face') => `<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true"><use href="mascots.svg#${FACES[m]}"/></svg>`;
const EVERYONE = { name: 'Everyone', color: '#f2a33a' };

function boardHTML() {
  const tiles = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const star = STARS.some(([sr, sc]) => sr === r && sc === c);
      tiles.push(`<i class="tile${(r + c) % 2 ? ' alt' : ''}${c === FINISH ? ' finish' : ''}${star ? ' star' : ''}"></i>`);
    }
  }
  return `<div class="board"><div class="grid" style="--cols:${COLS}">${tiles.join('')}
      ${CHECKPOINTS.map((c, i) => `<span class="line" style="--c:${c}"><b>Line ${i + 1}</b></span>`).join('')}
      ${MASCOTS.map((m, i) => `<div class="piece" data-piece="${i}" title="${m.name}">${face(i)}<span class="tag"></span></div>`).join('')}
    </div></div>`;
}

function paintBoard(root, mascots) {
  mascots.forEach((x, i) => {
    const piece = root.querySelector(`[data-piece="${i}"]`);
    piece.style.setProperty('--r', x.row);
    piece.style.setProperty('--c', x.col);
    piece.classList.toggle('tripped', !!x.tripped);
    piece.classList.toggle('back', x.facing < 0);
    piece.classList.toggle('out', !!x.out);
    piece.querySelector('.tag').textContent = x.tripped ? 'tripped' : '';
  });
}

function statusOf(x) {
  if (x.out) return x.out.kind === 'dnf' ? 'Ran off the track' : 'Missed a line';
  if (x.col >= FINISH) return 'Finished';
  return [x.tripped && 'Tripped', x.facing < 0 && 'Spun'].filter(Boolean).join(', ');
}

// A race card. Global cards have no mascot.
function raceCard(c, attrs = '', cls = '') {
  const m = MASCOTS[c.m] ?? EVERYONE;
  return `<button class="rc ${cls}" style="--m:${m.color}" ${attrs}>
    <span class="who">${c.m != null ? face(c.m) : ''}${m.name}</span>
    <span class="act">${cardText(c)}</span>
  </button>`;
}

// A betting card someone holds.
function betCard(b, cls = '') {
  if (b.side) {
    return `<div class="bc side ${cls}${b.risky ? ' risky' : ''}"><span class="who">Side bet</span><b>${b.side === 'yes' ? 'Yes' : 'No'}</b>
      <span class="kind">${b.risky ? `Risky · ${money(SIDE_PAY * RISKY)} or −${money(SIDE_PAY)}` : `Safe · ${money(SIDE_PAY)}`}</span>${b.won != null ? won(b.won) : ''}</div>`;
  }
  const pays = b.risky ? riskyPays(b.pay) : b.pay;
  return `<div class="bc ${cls}${b.risky ? ' risky' : ''}" style="--m:${MASCOTS[b.m].color}"><span class="who">${face(b.m)}${MASCOTS[b.m].name}</span>
    <b class="num">${pays.join(' / ')}</b><span class="kind">${b.risky ? 'Risky' : 'Safe'}</span>${b.won != null ? won(b.won) : ''}</div>`;
}
const won = (n) => `<span class="won ${n > 0 ? 'up' : n < 0 ? 'down' : ''}">${n > 0 ? '+' : ''}${money(n)}</span>`;

// ---------- home ----------

function renderHome(msg = '') {
  const code = location.hash.slice(1).toUpperCase();
  app.innerHTML = `
    <section class="home">
      <div class="intro">
        <h1>Heat Streak</h1>
        <p class="lede">Draft betting cards on five mascots, then slip a race card into the shuffled pile to push yours ahead or trip up the rest. Two to six friends, five races.</p>
        <form id="home" class="note-card" novalidate>
          <label for="name">Your name</label>
          <input class="field" id="name" maxlength="16" autocomplete="nickname" value="${esc(store.get('hs-name') ?? '')}">
          <button class="btn primary wide" name="create">Create room</button>
          <span class="or">or join a friend</span>
          <div class="join">
            <input class="field" id="code" maxlength="4" placeholder="Room code" aria-label="Room code" autocapitalize="characters" value="${esc(code)}">
            <button class="btn" name="join">Join</button>
          </div>
          <p class="error" role="alert">${esc(msg)}</p>
        </form>
      </div>
      <div class="showcase" id="preview" aria-hidden="true">
        ${boardHTML()}
        <div class="fan">${raceCard({ kind: 'move', m: 4, n: 3, shift: 1 }, 'tabindex="-1"')}${raceCard({ kind: 'star', m: 3 }, 'tabindex="-1"')}${raceCard({ kind: 'all', n: 2 }, 'tabindex="-1"')}</div>
      </div>
    </section>`;
  paintBoard(document.getElementById('preview'), [
    { row: 0, col: 5, facing: 1 }, { row: 1, col: 7, facing: 1, tripped: true }, { row: 2, col: 3, facing: -1 },
    { row: 3, col: 6, facing: 1 }, { row: 2, col: 9, facing: 1 },
  ]);
  const form = document.getElementById('home');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = form.querySelector('#name').value.trim();
    const join = e.submitter?.name === 'join';
    const code = join ? form.querySelector('#code').value.trim().toUpperCase() : randomCode();
    if (!name) return renderHome('Add your name first');
    if (join && !/^[A-Z]{4}$/.test(code)) return renderHome('Room codes are four letters');
    form.querySelectorAll('button').forEach((b) => (b.disabled = true));
    enter(code, name, !join);
  });
}

function randomCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  return Array.from(crypto.getRandomValues(new Uint8Array(4)), (n) => letters[n % letters.length]).join('');
}

// ---------- room ----------

// The board is built once so pieces can glide between tiles; everything else re-renders.
function renderRoomShell() {
  app.innerHTML = `
    <header class="top">
      <span class="logo">Heat Streak</span>
      <span class="chip num" id="round"></span>
      <button class="key" id="code" title="Copy invite link">${state.code}</button>
    </header>
    <div class="seats" id="seats"></div>
    <main class="table">
      <section class="play" id="board" aria-label="Race track">${boardHTML()}<p class="caption" aria-live="polite"><span id="status"></span><span id="last"></span></p></section>
      <section class="stage" id="stage"></section>
    </main>
    <section class="corner" id="corner"></section>`;
  document.getElementById('code').addEventListener('click', () => navigator.clipboard?.writeText(location.href));
}

function render() {
  const s = state;
  if (`${s.race}-${s.pick}` !== pickRound) { pick = null; pickRound = `${s.race}-${s.pick}`; } // new turn clears the selection
  document.getElementById('round').textContent = s.race ? `Race ${s.race} of ${RACES}${s.round ? ` · Round ${s.round} of ${ROUNDS}` : ''}` : 'Lobby';
  paintBoard(document.getElementById('board'), s.mascots);
  document.getElementById('status').textContent =
    { lobby: 'Waiting to start', drafting: 'Drafting bets', playing: 'Choosing cards', revealing: `Card ${s.step} of ${s.pile.length}`, results: 'Finished', over: 'Game over' }[s.phase];
  document.getElementById('last').textContent = s.last ?? '';
  document.getElementById('seats').innerHTML = seats(s);
  patch('stage', stage(s));
  patch('corner', s.players[me] ? corner(s, s.players[me]) : `<p class="muted">This room already has ${MAX_PLAYERS} players, so you're watching</p>`);
}

// Only touch the DOM when the markup changed, so focus and hover survive the reveal ticks.
function patch(id, html) {
  const el = document.getElementById(id);
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
}

function seats(s) {
  return s.order.filter((id) => s.players[id] && id !== me).map((id) => {
    const p = s.players[id];
    const status = s.phase === 'drafting' && s.draft[s.pick] === id ? 'Picking'
      : s.phase === 'playing' ? (p.played ? 'Card in' : 'Choosing') : id === s.hostId ? 'Host' : '';
    return `<div class="seat">
      <div class="who"><span class="name">${esc(p.name)}</span>${status ? `<span class="status">${status}</span>` : ''}
        <span class="cash num${p.money < 0 ? ' neg' : ''}">${money(p.money)}${s.phase === 'results' && p.delta ? ` ${won(p.delta)}` : ''}</span></div>
      <div class="minis">${p.bets.map((b) => b.side
        ? `<span class="mini side${b.risky ? ' risky' : ''}">${b.side === 'yes' ? 'Yes' : 'No'}</span>`
        : `<span class="mini${b.risky ? ' risky' : ''}" style="--m:${MASCOTS[b.m].color}" title="${MASCOTS[b.m].name} ${b.risky ? 'risky' : 'safe'}">${face(b.m)}</span>`).join('')}</div>
    </div>`;
  }).join('');
}

// The spot next to the board: whatever the table is looking at right now.
function stage(s) {
  const host = isHost();
  const hostName = esc(s.players[s.hostId]?.name ?? 'the host');
  switch (s.phase) {
    case 'lobby':
      return `<div class="sticky big"><small>Room code</small><b class="num">${s.code}</b>Send it to your friends, or click the code up top to copy the link</div>
        ${host ? `<button class="btn primary wide" data-act="start">Start game</button>` : `<p class="muted">${hostName} starts the game</p>`}`;
    case 'drafting': return market(s);
    case 'playing': {
      const waiting = Object.values(s.players).filter((q) => !q.played).length;
      return `<div class="deal">${pile(s.base.length)}<div><h2>Slip a card in</h2><p class="muted">${s.base.length} race cards are face down. Everyone adds one from their hand, then the pile gets shuffled</p></div></div>
        ${host && waiting ? `<button class="btn wide" data-act="reveal">Reveal now · ${waiting} still choosing</button>` : ''}`;
    }
    case 'revealing': {
      const c = s.pile[s.step - 1];
      const line = CHECKPOINTS[s.round - 1];
      return `<div class="deal">${pile(s.pile.length - s.step)}${c ? raceCard(c, 'disabled', 'flipped') : '<span class="rc back flipped"></span>'}</div>
        <p class="muted">${line ? `After this round, anyone behind line ${s.round} is out` : 'Last round. If nobody finishes, the furthest mascot wins'}</p>`;
    }
    case 'results': {
      const last = s.race >= RACES;
      return `<div class="winner" style="--m:${MASCOTS[s.winner].color}">${face(s.winner, 'face big')}<h2>${MASCOTS[s.winner].name} wins</h2></div>
        <ol class="placing">${s.placing.slice(1).map((i) => `<li>${face(i)}<span>${MASCOTS[i].name}</span><span class="muted">${statusOf(s.mascots[i])}</span></li>`).join('')}</ol>
        <div class="sticky">Side bet: ${s.side.text} · <b>${s.yes ? 'Yes' : 'No'}</b></div>
        ${host ? `<button class="btn primary wide" data-act="next">${last ? 'Final standings' : 'Next race'}</button>` : `<p class="muted">${hostName} starts the next race</p>`}`;
    }
    case 'over': {
      const ranked = Object.values(s.players).sort((a, b) => b.money - a.money);
      return `<h2 class="title">${esc(ranked[0].name)} takes it</h2>
        <ol class="standings">${ranked.map((p) => `<li><span>${esc(p.name)}</span><b class="num${p.money < 0 ? ' neg' : ''}">${money(p.money)}</b></li>`).join('')}</ol>
        ${host ? `<button class="btn primary wide" data-act="start">Play again</button>` : `<p class="muted">${hostName} can start a new game</p>`}`;
    }
  }
}

const pile = (n) => `<div class="pile" title="${n} cards left"><i></i><i></i><i></i><span class="num">${n}</span></div>`;

// The betting cards still on the table, in draft order.
function market(s) {
  const turn = s.draft[s.pick];
  const mine = turn === me;
  const hasSide = s.players[me]?.bets.some((b) => b.side);
  const upNext = s.draft.slice(s.pick + 1, s.pick + 4).map((id) => esc(s.players[id]?.name ?? '')).join(', ');
  const cards = [...MASCOTS.map((_, i) => i), 'yes', 'no'].map((key) => {
    const c = takeable(s, key);
    const side = key === 'yes' || key === 'no';
    const disabled = !mine || !c || (side && hasSide);
    const inner = side
      ? `<span class="who">Side bet</span><b>${key === 'yes' ? 'Yes' : 'No'}</b><span class="kind">${money(SIDE_PAY)}</span>`
      : `<span class="who">${face(key)}${MASCOTS[key].name}</span><b class="num">${c ? c.pay.join(' / ') : 'Gone'}</b>
         <span class="kind">${TIERS.length - s.taken.filter((id) => id.startsWith(`${key}-`)).length} left</span>`;
    return `<button class="bc${side ? ' side' : ''}" style="${side ? '' : `--m:${MASCOTS[key].color}`}" data-act="select" data-key="${key}" aria-pressed="${pick === key}" ${disabled ? 'disabled' : ''}>${inner}</button>`;
  }).join('');
  const sel = mine && pick != null ? takeable(s, pick) : null;
  return `<h2 class="title">${mine ? 'Your pick' : `${esc(s.players[turn]?.name ?? '')} is picking`}</h2>
    <p class="muted">Pick ${s.pick + 1} of ${s.draft.length}${upNext ? ` · then ${upNext}` : ''}</p>
    <div class="market">${cards}</div>
    ${sel ? `<div class="takes">
      <button class="btn wide" data-act="take" data-risky="0">Safe · ${sel.side ? `${money(SIDE_PAY)} if right` : sel.pay.map(money).join(' / ')}</button>
      <button class="btn primary wide" data-act="take" data-risky="1">Risky · ${sel.side ? `${money(SIDE_PAY * RISKY)} or −${money(SIDE_PAY)}` : riskyPays(sel.pay).map(money).join(' / ')}</button>
    </div>` : `<p class="muted">${mine ? 'Tap a card, then take it safe or risky' : 'Risky pays double for a win, a little more for 2nd and nothing for 3rd'}</p>`}`;
}

// Your corner of the table: your bets, your hand, the side bet and your money.
function corner(s, p) {
  let hand = '';
  if (s.phase === 'playing' && !p.played) {
    hand = `<div class="group"><h3>Your hand · pick one for the pile</h3><div class="hand">${p.hand.map((c, i) => raceCard(c, `data-act="play" data-i="${i}"`)).join('')}</div></div>`;
  } else if (p.played && (s.phase === 'playing' || s.phase === 'revealing')) {
    const waiting = Object.values(s.players).filter((q) => !q.played).length;
    hand = `<div class="group"><h3>${s.phase === 'playing' && waiting ? `Your card is in · waiting for ${waiting}` : 'Your card is in the pile'}</h3><div class="hand">${raceCard(p.played, 'disabled')}</div></div>`;
  }
  const bets = p.bets.length
    ? p.bets.map((b) => betCard(b)).join('')
    : `<div class="bc empty">${s.phase === 'drafting' ? 'Your betting cards land here' : 'No bets this race'}</div>`;
  return `
    <div class="group"><h3>Your betting cards</h3><div class="bets">${bets}</div></div>
    ${hand}
    ${s.side && !['over', 'results'].includes(s.phase) ? `<div class="sticky"><small>Side bet this race</small><b>${s.side.text}</b></div>` : ''}
    <div class="wallet"><h3>${esc(p.name)}${isHost() ? ' · host' : ''}</h3><span class="cash num${p.money < 0 ? ' neg' : ''}">${money(p.money)}</span>
      ${s.phase === 'results' && p.bets.length ? won(p.delta) : ''}</div>`;
}

app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || !state) return;
  switch (b.dataset.act) {
    case 'select': pick = ['yes', 'no'].includes(b.dataset.key) ? b.dataset.key : Number(b.dataset.key); render(); break;
    case 'take': send({ type: 'take', card: pick, risky: b.dataset.risky === '1' }); pick = null; break;
    case 'play': send({ type: 'play', i: Number(b.dataset.i) }); break;
    case 'start': case 'next': case 'reveal': send({ type: b.dataset.act }); break;
  }
});

// Rejoin straight away after a refresh when we already know the room and our name.
const savedName = store.get('hs-name');
const hashCode = location.hash.slice(1).toUpperCase();
if (savedName && /^[A-Z]{4}$/.test(hashCode)) enter(hashCode, savedName, false);
else renderHome();
