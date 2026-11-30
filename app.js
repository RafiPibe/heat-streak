import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/+esm';
import { apply, newRoom, cardText, MASCOTS, STARS, CHECKPOINTS, FINISH, ROWS, ROUNDS, RACES, MAX_PLAYERS, TIERS, RISKY, SIDE_PAY, riskyPays, takeable, betText } from './game.js';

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
    if (error) return homeError(error.code === '23505' ? 'That code is taken, try again' : error.message);
  } else {
    const { data, error } = await sb.from('rooms').select('state').eq('code', code).maybeSingle();
    if (error) return homeError(error.message);
    if (!data) return homeError(`No room called ${code}`);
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

// ---------- views ----------

const COLS = FINISH + 1;
const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5-4.8-4.6 6.6-.9z"/></svg>';

function board(footStatus, footLast) {
  return `
    <div class="grid" style="--cols:${COLS};--rows:${ROWS}">
      ${CHECKPOINTS.map((c) => `<span class="checkpoint" style="--c:${c}"></span>`).join('')}
      <span class="finish" style="--c:${FINISH}"></span>
      ${STARS.map(([r, c]) => `<span class="cell star" style="--r:${r};--c:${c}">${STAR_SVG}</span>`).join('')}
      ${MASCOTS.map((m, i) => `<div class="cell piece" data-piece="${i}"><div class="token" style="background:${m.color}" aria-label="${m.name}">${i + 1}</div></div>`).join('')}
    </div>
    <ul class="legend">${MASCOTS.map((m, i) => `<li data-legend="${i}"><span class="dot" style="background:${m.color}"></span>${m.name} <span class="state"></span></li>`).join('')}</ul>
    <div class="track-foot"><span id="status">${footStatus}</span><span class="last" id="last" aria-live="polite">${footLast}</span></div>`;
}

function paintBoard(root, mascots) {
  mascots.forEach((x, i) => {
    const piece = root.querySelector(`[data-piece="${i}"]`);
    piece.style.setProperty('--r', x.row);
    piece.style.setProperty('--c', x.col);
    piece.classList.toggle('tripped', x.tripped);
    piece.classList.toggle('back', x.facing < 0);
    piece.classList.toggle('out', !!x.out);
    root.querySelector(`[data-legend="${i}"] .state`).textContent = statusOf(x);
  });
}

function statusOf(x) {
  if (x.out) return x.out.kind === 'dnf' ? 'DNF' : 'Out';
  if (x.col >= FINISH) return 'Finished';
  return [x.tripped && 'Tripped', x.facing < 0 && 'Spun'].filter(Boolean).join(', ');
}

const EVERYONE = { name: 'Everyone', color: '#f2a33a' };

function card(c, attrs = '') {
  const m = MASCOTS[c.m] ?? EVERYONE;
  return `<button class="hs-card" style="--m:${m.color}" ${attrs}>
    <span class="hs-card-name">${m.name}</span>
    <span class="hs-card-act">${cardText(c)}</span>
  </button>`;
}

function renderHome(msg = '') {
  const code = location.hash.slice(1).toUpperCase();
  app.innerHTML = `
    <section class="home">
      <div>
        <h1>Heat Streak</h1>
        <p class="lede">Draft betting cards on five mascots, then slip a race card into the shuffled pile to push yours ahead or trip up the rest. Two to six friends, five races.</p>
        <form id="home" novalidate>
          <div>
            <label for="name">Your name</label>
            <input class="field" id="name" maxlength="16" autocomplete="nickname" value="${esc(store.get('hs-name') ?? '')}">
          </div>
          <button class="btn primary wide" name="create">Create room</button>
          <span class="or">or join a friend</span>
          <div class="join">
            <input class="field" id="code" maxlength="4" placeholder="Room code" aria-label="Room code" autocapitalize="characters" value="${esc(code)}">
            <button class="btn" name="join">Join</button>
          </div>
          <p class="error" role="alert">${esc(msg)}</p>
        </form>
      </div>
      <div class="track" id="preview" aria-hidden="true">${board('Race 2 of 5 · Round 2', 'Inky bumped into Toastie and tripped')}</div>
    </section>`;
  paintBoard(document.getElementById('preview'), [
    { row: 0, col: 6, facing: 1 }, { row: 2, col: 5, facing: 1 }, { row: 2, col: 9, facing: 1 },
    { row: 2, col: 4, facing: 1, tripped: true }, { row: 4, col: 7, facing: -1 },
  ]);
  const form = document.getElementById('home');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = form.querySelector('#name').value.trim();
    const join = e.submitter?.name === 'join';
    const code = join ? form.querySelector('#code').value.trim().toUpperCase() : randomCode();
    if (!name) return homeError('Add your name first');
    if (join && !/^[A-Z]{4}$/.test(code)) return homeError('Room codes are four letters');
    form.querySelectorAll('button').forEach((b) => (b.disabled = true));
    enter(code, name, !join);
  });
}

function homeError(msg) {
  renderHome(msg);
}

function randomCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  return Array.from(crypto.getRandomValues(new Uint8Array(4)), (n) => letters[n % letters.length]).join('');
}

// The board is built once so pieces can glide between cells.
function renderRoomShell() {
  app.innerHTML = `
    <header class="top">
      <span class="logo">Heat Streak</span>
      <span class="meta num" id="round"></span>
      <button class="key" id="code" title="Copy invite link">${state.code}</button>
    </header>
    <div class="room">
      <section class="track" id="board" aria-label="Race track">${board('', '')}</section>
      <aside class="side">
        <div class="card" id="panel"></div>
        <div class="card"><p class="sidebet" id="side"></p><ul class="players" id="players"></ul></div>
      </aside>
    </div>`;
  document.getElementById('code').addEventListener('click', () => navigator.clipboard?.writeText(location.href));
}

function render() {
  const s = state;
  const meP = s.players[me];
  if (`${s.race}-${s.pick}` !== pickRound) { pick = null; pickRound = `${s.race}-${s.pick}`; } // new turn clears the selection
  document.getElementById('round').textContent = s.race
    ? `Race ${s.race} of ${RACES}${s.round ? ` · Round ${s.round} of ${ROUNDS}` : ''}`
    : 'Lobby';
  paintBoard(document.getElementById('board'), s.mascots);
  document.getElementById('status').textContent =
    { lobby: 'Waiting to start', drafting: 'Picking betting cards', playing: 'Players choosing cards', revealing: `Card ${s.step} of ${s.pile.length}`, results: 'Finished', over: 'Game over' }[s.phase];
  document.getElementById('last').textContent = s.last ?? '';

  const side = document.getElementById('side');
  side.hidden = !s.side || s.phase === 'over';
  side.innerHTML = s.side ? `<span class="label">Side bet</span>${s.side.text}${s.phase === 'results' ? ` · <b>${s.yes ? 'Yes' : 'No'}</b>` : ''}` : '';
  const ranked = Object.entries(s.players).sort((a, b) => b[1].money - a[1].money);
  document.getElementById('players').innerHTML = ranked.map(([id, p]) => `
    <li>
      <span class="who">${esc(p.name)}${id === me ? ' <span class="you">you</span>' : ''}${id === s.hostId ? ' <span class="you">host</span>' : ''}
        <span class="bet">${betLine(p)}</span></span>
      ${s.phase === 'results' && p.delta ? `<span class="delta ${p.delta > 0 ? 'up' : 'down'}">${p.delta > 0 ? '+' : ''}${money(p.delta)}</span>` : ''}
      <span class="coins">${money(p.money)}</span>
    </li>`).join('');

  const html = meP ? panel(s, meP) : `<h2>Room is full</h2><p class="sub">This room already has ${MAX_PLAYERS} players</p>`;
  const panelEl = document.getElementById('panel');
  if (panelEl.dataset.html !== html) { panelEl.innerHTML = html; panelEl.dataset.html = html; } // keeps focus while cards reveal
}

function betLine(p) {
  if (state.phase === 'lobby' || state.phase === 'over') return '';
  const bets = p.bets.map(betText).join(' · ') || (state.phase === 'drafting' ? 'No cards yet' : 'No bets');
  return state.phase === 'playing' ? `${bets} · ${p.played ? 'card in' : 'choosing a card'}` : bets;
}

function panel(s, p) {
  const host = isHost();
  const hostName = esc(s.players[s.hostId]?.name ?? 'the host');
  switch (s.phase) {
    case 'lobby':
      return `<h2>Waiting for players</h2>
        <p class="sub">Send your friends the code <b>${s.code}</b> or click it to copy the link</p>
        ${host ? `<button class="btn primary wide" data-act="start">Start game</button>` : `<p class="sub">${hostName} starts the game</p>`}`;
    case 'drafting': return draftPanel(s);
    case 'playing': {
      const waiting = Object.values(s.players).filter((q) => !q.played).length;
      const forceReveal = host && waiting ? `<button class="btn wide" data-act="reveal">Reveal now · ${waiting} still choosing</button>` : '';
      if (p.played) {
        return `<h2>Your card is in</h2>
          <p class="sub">Waiting for ${waiting} more. Then ${s.base.length} race cards and yours get shuffled together</p>
          <div class="hand">${card(p.played, 'disabled')}</div>${forceReveal}`;
      }
      return `<h2>Play a card</h2>
        <p class="sub">It goes face down into the pile with the ${s.base.length} race cards</p>
        <div class="hand">${p.hand.map((c, i) => card(c, `data-act="play" data-i="${i}"`)).join('')}</div>${forceReveal}`;
    }
    case 'revealing': {
      const c = s.pile[s.step - 1];
      const line = CHECKPOINTS[s.round - 1];
      return `<h2>${c ? `Card ${s.step} of ${s.pile.length}` : 'Shuffling'}</h2>
        <p class="sub">${line ? `After this round, anyone behind the line at ${line} is out` : 'Last round. Furthest mascot wins if nobody finishes'}</p>
        <div class="reveal">${c ? card(c, 'disabled') : '<span class="hs-card back"></span>'}</div>`;
    }
    case 'results': {
      const last = s.race >= RACES;
      return `<h2>${MASCOTS[s.winner].name} wins</h2>
        <p class="sub">${p.bets.length ? `You ${p.delta < 0 ? 'lost' : 'made'} ${money(Math.abs(p.delta))}` : 'You had no betting cards this race'}</p>
        ${p.bets.length ? `<ul class="payouts">${p.bets.map((b) => `<li><span>${betText(b)}</span><span class="num">${money(b.won)}</span></li>`).join('')}</ul>` : ''}
        <ol class="placing">${s.placing.map((i) => `<li><span class="dot" style="background:${MASCOTS[i].color}"></span>${MASCOTS[i].name}<span class="state">${statusOf(s.mascots[i])}</span></li>`).join('')}</ol>
        ${host ? `<button class="btn primary wide" data-act="next">${last ? 'Final standings' : 'Next race'}</button>` : `<p class="sub">${hostName} starts the next race</p>`}`;
    }
    case 'over': {
      const [winner] = Object.values(s.players).sort((a, b) => b.money - a.money);
      return `<h2>${esc(winner.name)} takes it</h2>
        <p class="sub">Finished with ${money(winner.money)} after ${RACES} races</p>
        ${host ? `<button class="btn primary wide" data-act="start">Play again</button>` : ''}`;
    }
  }
}

function draftPanel(s) {
  const turn = s.draft[s.pick];
  const mine = turn === me;
  const hasSide = s.players[me].bets.some((b) => b.side);
  const upNext = s.draft.slice(s.pick + 1, s.pick + 4).map((id) => esc(s.players[id]?.name ?? '')).join(', ');
  const rows = [...MASCOTS.map((_, i) => i), 'yes', 'no'].map((key) => {
    const c = takeable(s, key);
    const side = key === 'yes' || key === 'no';
    const label = side
      ? `<span class="dot side-dot"></span><span class="name">${key === 'yes' ? 'Yes' : 'No'}</span><span class="pays num">${money(SIDE_PAY)}</span>`
      : `<span class="dot" style="background:${MASCOTS[key].color}"></span><span class="name">${MASCOTS[key].name}</span>
         <span class="pays num">${c ? c.pay.join(' / ') : 'none left'}</span>
         <span class="lane-no">${TIERS.length - s.taken.filter((id) => id.startsWith(`${key}-`)).length} left</span>`;
    const disabled = !mine || !c || (side && hasSide);
    return `<button class="pick" data-act="select" data-key="${key}" aria-pressed="${pick === key}" ${disabled ? 'disabled' : ''}>${label}</button>`;
  }).join('');
  const sel = mine && pick != null ? takeable(s, pick) : null;
  const actions = sel ? `<div class="stack">
      <button class="btn wide" data-act="take" data-risky="0">Take safe · ${sel.side ? `${money(SIDE_PAY)} if right` : `pays ${sel.pay.map(money).join(' / ')}`}</button>
      <button class="btn primary wide" data-act="take" data-risky="1">Take risky · ${sel.side ? `${money(SIDE_PAY * RISKY)} or lose ${money(SIDE_PAY)}` : `pays ${riskyPays(sel.pay).map(money).join(' / ')}`}</button>
    </div>` : '';
  return `<h2>${mine ? 'Your pick' : `${esc(s.players[turn]?.name ?? '')} is picking`}</h2>
    <p class="sub">Pick ${s.pick + 1} of ${s.draft.length}${upNext ? ` · next ${upNext}` : ''}. Risky pays double for a win, a bit more for 2nd, nothing for 3rd</p>
    <div class="picks">${rows}</div>${actions}`;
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
