import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/+esm';
import { apply, newRoom, cardText, STARS, CHECKPOINTS, FINISH, ROWS, ROUNDS, MAX_PLAYERS, RULE_OPTIONS, rulesOf, themeOf, sideBetText, TIERS, RISKY, ORD, riskyPays, takeable, byPlace, betText } from './game.js';
import { THEMES, THEME_IDS, DEFAULT_THEME, getTheme } from './themes.js';
import { sfx, isMuted, setMuted } from './sound.js';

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

let state = null; // latest game state
let shown = null; // the state currently on screen; lags behind while a card animation plays
let queue = Promise.resolve();
let channel = null;
let timer = null;
let pilot = null;
let online = new Set(); // player ids with an open tab, from realtime presence
let presenceReady = false;
const offSince = {};
const GRACE = 10000; // how long someone can be gone (a refresh, a blip) before the game moves on without them
let playedFrom = null; // where the race card you just played sat in your hand
let pick = null; // betting card selected in the draft: a mascot index, 'yes' or 'no'
let prefTheme = THEMES[store.get('hs-theme')] ? store.get('hs-theme') : DEFAULT_THEME;

const isHost = () => state?.hostId === me;
// Big screen rooms: the host is the shared screen (tv) and every player holds a phone controller (pad).
const isTV = (s) => !!s.screen && s.hostId === me;
const isPad = (s) => !!s.screen && s.hostId !== me;
let qr = ''; // join code for the big screen, as an SVG
const activeTheme = (s = state) => (s ? themeOf(s) : getTheme(prefTheme));
const applyTheme = (theme) => {
  document.documentElement.dataset.theme = theme.id;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.metaColor);
};
const money = (n) => `${n < 0 ? '−' : ''}$${Math.abs(n) % 1 ? Math.abs(n).toFixed(1) : Math.abs(n)}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// ---------- network ----------

async function enter(code, name, create, theme = prefTheme, screen = false) {
  if (create) {
    state = newRoom(code, me, name, theme, screen);
    const { error } = await sb.from('rooms').insert({ code, state });
    if (error) return renderHome(error.code === '23505' ? 'That code is taken, try again' : error.message);
  } else {
    const { data, error } = await sb.from('rooms').select('state').eq('code', code).maybeSingle();
    if (error) return renderHome(error.message);
    if (!data) history.replaceState(null, '', location.pathname); // a dead invite shouldn't stick around
    if (!data) return renderHome(`No room called ${code}`);
    state = data.state;
  }
  if (name) store.set('hs-name', name);
  history.replaceState(null, '', `#${code}`);
  if (isTV(state)) { store.set('hs-screen', code); loadQR(); }
  keepAwake();
  renderRoomShell();
  shown = state;
  render(state);

  channel = sb.channel(`heat-streak:${code}`, { config: { broadcast: { self: false }, presence: { key: me } } });
  channel
    // Only the host broadcasts state, and that includes a new host taking over, so take every one.
    .on('broadcast', { event: 'state' }, ({ payload }) => show(payload))
    .on('broadcast', { event: 'intent' }, ({ payload }) => { if (isHost()) dispatch(payload); })
    .on('presence', { event: 'sync' }, () => {
      online = new Set(Object.keys(channel.presenceState()));
      presenceReady = true;
      if (shown) render(shown);
    })
    .subscribe((status) => {
      if (status !== 'SUBSCRIBED') return;
      channel.track({ at: Date.now() });
      send({ type: 'join', name });
    });
  pilot = setInterval(autopilot, 2000);
}

async function loadQR() {
  qr = '';
  try {
    const { default: qrcode } = await import('https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/+esm');
    const q = qrcode(0, 'M');
    q.addData(location.href);
    q.make();
    qr = q.createSvgTag({ scalable: true, margin: 0 });
    if (shown) render(shown);
  } catch (err) { console.error('no QR code, the address and room code still work', err); }
}

// Phones sit untouched while everyone watches the race; a locked phone drops out and gets its pick skipped.
function keepAwake() {
  if (state?.screen && !document.hidden) navigator.wakeLock?.request('screen').catch(() => {});
}
document.addEventListener('visibilitychange', keepAwake);

function send(msg) {
  msg = { ...msg, id: me };
  if (isHost()) dispatch(msg);
  else channel.send({ type: 'broadcast', event: 'intent', payload: msg });
}

// Host only: apply, show, share, save. Always rebroadcast so a fresh joiner gets the current state.
async function dispatch(msg) {
  const prev = state;
  const next = apply(prev, msg);
  show(next);
  // Phones hear about a new race or a result only once the big screen has shown it.
  if (next.screen && next.phase !== prev.phase && ['drafting', 'results'].includes(next.phase)) queue.then(share);
  else share();
  const { error } = await sb.from('rooms').update({ state: next, updated_at: new Date().toISOString() }).eq('code', next.code);
  if (error) console.error('save failed', error);
}

const share = () => state && channel?.send({ type: 'broadcast', event: 'state', payload: state });

function raceClock() {
  const racing = isHost() && state?.phase === 'revealing';
  // The first flip waits for everyone's shuffle and countdown, then there's room for each card to pop up and land.
  if (racing && !timer) timer = setTimeout(() => { timer = setInterval(() => dispatch({ type: 'tick', id: me }), 2400); }, 9200);
  if (!racing && timer) { clearTimeout(timer); clearInterval(timer); timer = null; }
}

// The host skips whoever dropped out, and if the host drops, the next player still here takes over.
function autopilot() {
  const s = state;
  if (!s || !channel || !presenceReady) return;
  const now = Date.now();
  for (const id of s.order) {
    if (online.has(id)) delete offSince[id];
    else offSince[id] ??= now;
  }
  const gone = (id) => id !== me && offSince[id] != null && now - offSince[id] > GRACE;
  if (!isHost()) {
    const next = s.order.find((id) => id === me || !gone(id));
    if (gone(s.hostId) && next === me) {
      state = { ...s, hostId: me, last: `${s.players[me]?.name ?? 'Someone'} is hosting now` };
      dispatch({ type: 'sync', id: me });
    }
    return;
  }
  if (s.phase === 'drafting' && gone(s.draft[s.pick])) dispatch({ type: 'skip', id: me });
  if (s.phase === 'playing' && Object.entries(s.players).some(([id]) => gone(id))
    && Object.entries(s.players).every(([id, q]) => q.played || gone(id))) dispatch({ type: 'reveal', id: me });
  if (s.screen && s.phase === 'results' && Object.values(s.players).some((q) => q.ready)
    && Object.entries(s.players).every(([id, q]) => q.ready || gone(id))) dispatch({ type: 'next', id: me });
}

async function leave() {
  if (!confirm(isTV(state) ? 'Close the big screen? The game stops for everyone.' : 'Leave this game? Your betting cards for this race are dropped.')) return;
  send({ type: 'leave' });
  await channel.untrack();
  setTimeout(() => {
    sb.removeChannel(channel);
    clearInterval(pilot);
    clearTimeout(timer);
    clearInterval(timer);
    channel = timer = pilot = state = shown = null;
    history.replaceState(null, '', location.pathname);
    renderHome();
  }, 300); // let the leave message go out first
}

// ---------- showing a new state: card pop-up, then put down, then the board moves ----------

function show(next) {
  state = next;
  raceClock();
  queue = queue.then(() => present(next)).catch(console.error);
}

async function present(next) {
  const prev = shown;
  if (isPad(next)) { // the show is on the big screen, the phone just keeps up
    render(next);
    shown = next;
    if (prev) turnCue(prev, next);
    if (prev && prev.phase !== 'results' && next.phase === 'results') await payoutOverlay(next);
    return;
  }
  const card = flippedCard(prev, next);
  if (card) await flyCard(card, { theme: themeOf(next) });
  if (prev?.phase === 'playing' && next.phase === 'revealing') await shuffleIn(prev, next);
  render(next);
  if (prev?.phase === 'playing' && next.phase === 'playing' && prev.round === next.round) await dealIn(prev, next);
  shown = next;
  if (prev && next.phase === 'drafting' && (prev.phase !== 'drafting' || prev.race !== next.race)) await raceIntro(next);
  if (prev && prev.phase === 'playing' && next.phase === 'revealing') await countdown(next);
  if (prev) sounds(prev, next, card);
  if (card && next.mascots.some((x, i) => x.out?.row != null && !prev?.mascots[i]?.out)) await wait(1200); // let the fall finish before the next card covers it
  if (prev && prev.phase !== 'results' && next.phase === 'results') await payoutOverlay(next);
}

// End of a race: your own result, with confetti for a win and an aww for a loss. Tap or wait to dismiss.
async function payoutOverlay(s) {
  const p = s.players[me];
  if (!p?.bets.length) return;
  await wait(1400); // let the last move and the winner fanfare land first
  const theme = themeOf(s);
  const up = p.delta > 0, down = p.delta < 0;
  const layer = document.createElement('div');
  layer.className = 'overlay intro payout';
  layer.innerHTML = `<div class="scrim"></div><div class="banner ${up ? 'up' : down ? 'down' : ''}">
    <small>Race ${s.race} of ${rulesOf(s).races} · ${esc(theme.mascots[s.winner].name)} won</small>
    <h2>${up ? `You've won ${money(p.delta)}!` : down ? `You've lost ${money(-p.delta)}` : 'You broke even'}</h2>
    <p>${p.bets.map((b) => `${esc(betText(b, theme))}: ${b.won > 0 ? '+' : ''}${money(b.won)}`).join(' · ')}</p>
    <p class="tap">Tap anywhere to carry on</p></div>`;
  document.body.append(layer);
  const [scrim, banner] = layer.children;
  scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, fill: 'forwards' });
  banner.animate([{ transform: 'scale(0.5) rotate(-8deg)', opacity: 0 }, { transform: 'scale(1.08) rotate(1deg)', opacity: 1, offset: 0.7 }, { transform: 'scale(1) rotate(-1deg)', opacity: 1 }], { duration: 420, easing: 'ease-out', fill: 'forwards' });
  if (up) { sfx.confetti(); confetti(layer, theme); } else if (down) sfx.aww();
  await Promise.race([wait(4200), new Promise((r) => layer.addEventListener('click', r, { once: true }))]);
  await layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, fill: 'forwards' }).finished;
  layer.remove();
}

// Paper confetti in the theme's colours, tossed up and fluttering down.
function confetti(layer, theme = activeTheme()) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = [...theme.mascots.map((m) => m.color), ...theme.confetti];
  for (let i = 0; i < 140; i++) {
    const bit = document.createElement('i');
    bit.className = 'confetti';
    bit.style.background = colors[i % colors.length];
    bit.style.left = `${Math.random() * 100}vw`;
    layer.append(bit);
    const drift = (Math.random() - 0.5) * 240;
    const spin = (Math.random() - 0.5) * 1440;
    bit.animate([
      { transform: `translate(0, ${-20 - Math.random() * 30}vh) rotate(0deg)` },
      { transform: `translate(${drift}px, ${105 + Math.random() * 10}vh) rotate(${spin}deg)` },
    ], { duration: 2200 + Math.random() * 1800, delay: Math.random() * 500, easing: 'cubic-bezier(0.2, 0.6, 0.4, 1)', fill: 'forwards' });
  }
}

// A new race: drum roll, the 8 race cards dealt into the row one by one, then the call to bet.
async function raceIntro(s) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const theme = themeOf(s);
  const slots = [...document.querySelectorAll('.row8 > .rc')];
  const sideSlot = document.querySelector('.row8 > .side-slot');
  const handSlots = [...document.querySelectorAll('#corner .hand > .rc')];
  [...slots, ...handSlots, sideSlot].forEach((el) => el && (el.style.visibility = 'hidden'));
  const layer = document.createElement('div');
  layer.className = 'overlay intro'; // blocks clicks until the intro is done
  layer.innerHTML = `<div class="scrim"></div><div class="banner"><small>Race ${s.race} of ${rulesOf(s).races}</small>
    <h2>${s.race === 1 ? 'The game is about to begin' : 'The next race is about to begin'}</h2><p>Here are the ${theme.nouns}' moves</p></div>`;
  document.body.append(layer);
  const [scrim, banner] = layer.children;
  scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, fill: 'forwards' });
  banner.animate([{ transform: 'scale(0.6) rotate(-6deg)', opacity: 0 }, { transform: 'scale(1) rotate(-2deg)', opacity: 1 }], { duration: 420, easing: 'ease-out', fill: 'forwards' });
  sfx.drumroll(2.2);
  await wait(2300);
  sfx.crash();
  document.getElementById('corner')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  await banner.animate([{ transform: 'scale(1) rotate(-2deg)' }, { transform: 'translateY(-32vh) scale(0.7) rotate(-2deg)' }], { duration: 400, easing: 'ease-in-out', fill: 'forwards' }).finished;
  for (const [k, c] of s.base.entries()) {
    await flyCard(c, { target: slots[k], hold: 260, scrim: false, theme });
    if (slots[k]) slots[k].style.visibility = '';
  }
  slots.forEach((el) => (el.style.visibility = ''));
  // Then each player is dealt their own hand.
  const hand = s.players[me]?.hand ?? [];
  if (hand.length) {
    banner.innerHTML = `<small>Your hand</small><h2>Here's your hand</h2><p>You'll slip one into the pile after the bets</p>`;
    banner.animate([{ transform: 'translateY(-32vh) scale(0.7) rotate(-2deg)' }, { transform: 'translateY(-30vh) scale(0.76) rotate(2deg)' }], { duration: 300, fill: 'forwards' });
    await wait(500);
    for (const [k, c] of hand.entries()) {
      await flyCard(c, { target: handSlots[k], hold: 380, scrim: false, theme });
      if (handSlots[k]) handSlots[k].style.visibility = '';
    }
  }
  handSlots.forEach((el) => (el.style.visibility = ''));
  // Then the side bet, with its own drum roll.
  banner.innerHTML = `<small>Side bet</small><h2>The side bet is…</h2><p>Yes or no, three cards each</p>`;
  banner.animate([{ transform: 'translateY(-32vh) scale(0.7) rotate(-2deg)' }, { transform: 'translateY(-30vh) scale(0.76) rotate(1deg)' }], { duration: 300, fill: 'forwards' });
  sfx.drumroll(1.6);
  await wait(1700);
  sfx.crash();
  await flyCard(null, { target: sideSlot, hold: 1200, scrim: false, theme, html: `<div class="sticky big-side"><small>The side bet is</small><b>${esc(sideBetText(s.side, theme))}</b></div>` });
  if (sideSlot) sideSlot.style.visibility = '';
  const first = s.draft[0];
  banner.innerHTML = `<small>Betting cards</small><h2>It's time for the gamblers to bet!</h2>
    <p>${first === me ? 'You pick first' : `${esc(s.players[first]?.name ?? 'Someone')} picks first`}</p>`;
  sfx.win();
  await banner.animate([{ transform: 'translateY(-32vh) scale(0.7) rotate(-2deg)' }, { transform: 'scale(1.06) rotate(1deg)' }, { transform: 'scale(1) rotate(1deg)' }], { duration: 480, easing: 'ease-out', fill: 'forwards' }).finished;
  await wait(1700);
  await layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: 'forwards' }).finished;
  layer.remove();
}

// Everyone has slipped a card in: drum roll, then 3, 2, 1, go.
const roundTitle = (s) => (s.round === 1 ? "The race is about to start" : `Round ${s.round} is about to start`);
async function countdown(s) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const layer = document.createElement('div');
  layer.className = 'overlay intro';
  layer.innerHTML = `<div class="scrim"></div><div class="banner"><small>Race ${s.race} of ${rulesOf(s).races}</small><h2>${roundTitle(s)}</h2><p>All the cards are in the pile</p></div>`;
  document.body.append(layer);
  const [scrim, banner] = layer.children;
  scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, fill: 'forwards' });
  banner.animate([{ transform: 'scale(0.6) rotate(5deg)', opacity: 0 }, { transform: 'scale(1) rotate(-1deg)', opacity: 1 }], { duration: 400, easing: 'ease-out', fill: 'forwards' });
  sfx.drumroll(1.8);
  await wait(1900);
  for (const n of ['3', '2', '1', 'Go!']) {
    banner.innerHTML = `<h2 class="count">${n}</h2>`;
    sfx.count(n === 'Go!');
    if (n === 'Go!') sfx.crash();
    banner.animate([{ transform: 'scale(1.5) rotate(-6deg)', opacity: 0.4 }, { transform: 'scale(1) rotate(-1deg)', opacity: 1 }], { duration: 300, easing: 'ease-out', fill: 'forwards' });
    await wait(750);
  }
  await layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: 'forwards' }).finished;
  layer.remove();
}

// Who slipped a card in between two states.
const newlyPlayed = (a, b) => Object.keys(b.players).filter((id) => b.players[id].played && b.players[id].played !== 'pass' && !a.players[id]?.played);

// A card just went into the pile: yours slides over from your hand, other people's pop in face down.
async function dealIn(a, b) {
  for (const id of newlyPlayed(a, b)) {
    const el = document.querySelector(`.row8 [data-pid="${id}"]`);
    if (!el) continue;
    sfx.place();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) continue;
    const from = id === me ? playedFrom : null;
    const r = el.getBoundingClientRect();
    el.animate(from
      ? [{ transform: `translate(${from.left - r.left}px, ${from.top - r.top}px) scale(${from.width / r.width})` }, { transform: 'none' }]
      : [{ transform: 'translateY(-40px) scale(0.6)', opacity: 0 }, { transform: 'none', opacity: 1 }],
    { duration: 420, easing: 'cubic-bezier(0.3, 0, 0.2, 1.2)' });
  }
  playedFrom = null;
}

// Everyone's in: the 8 race cards and the played ones slide together, flip face down, get shuffled, and go to the pile.
async function shuffleIn(a, b) {
  render({ ...b, phase: 'playing' }); // the row with every card in, including the last one just played
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cards = [...document.querySelectorAll('.row8 > .rc')];
  if (!cards.length) return;
  const layer = document.createElement('div');
  layer.className = 'overlay intro';
  layer.innerHTML = '<div class="scrim"></div>';
  document.body.append(layer);
  layer.firstChild.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, fill: 'forwards' });
  const cx = innerWidth / 2, cy = innerHeight / 2;
  const clones = cards.map((el, i) => {
    const r = el.getBoundingClientRect();
    const c = el.cloneNode(true);
    Object.assign(c.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, margin: 0, rotate: '0deg' });
    layer.append(c);
    el.style.visibility = 'hidden';
    // Where this card sits in the stack in the middle of the screen.
    return { c, r, home: `translate(${cx - r.left - r.width / 2 - i}px, ${cy - r.top - r.height / 2 - i}px)`, spin: (Math.random() - 0.5) * 10 };
  });
  // Slide together.
  await Promise.all(clones.map(({ c, home, spin }, i) => c.animate([{ transform: 'none' }, { transform: `${home} rotate(${spin}deg) scale(1.3)` }],
    { duration: 480, delay: i * 45, easing: 'cubic-bezier(0.5, 0, 0.2, 1)', fill: 'forwards' }).finished));
  sfx.place();
  // Flip face down.
  await Promise.all(clones.map(({ c, home, spin }) => c.animate([{ transform: `${home} rotate(${spin}deg) scale(1.3)` }, { transform: `${home} rotate(${spin}deg) scale(0, 1.3)` }], { duration: 140, fill: 'forwards' }).finished));
  for (const { c } of clones) { c.className = 'rc back small'; c.innerHTML = ''; }
  await Promise.all(clones.map(({ c, home, spin }) => c.animate([{ transform: `${home} rotate(${spin}deg) scale(0, 1.3)` }, { transform: `${home} rotate(${spin}deg) scale(1.3)` }], { duration: 140, fill: 'forwards' }).finished));
  // Riffle three times: split left and right, then back together in a new order.
  for (let k = 0; k < 3; k++) {
    sfx.shuffle();
    await Promise.all(clones.map(({ c, home, spin }, i) => {
      const side = (i + k) % 2 ? 1 : -1;
      return c.animate([
        { transform: `${home} rotate(${spin}deg) scale(1.3)` },
        { transform: `${home} translateX(${side * 70}px) rotate(${spin + side * 8}deg) scale(1.3)` },
        { transform: `${home} rotate(${spin}deg) scale(1.3)` },
      ], { duration: 420, easing: 'ease-in-out', fill: 'forwards' }).finished;
    }));
    clones.forEach(({ c }) => (c.style.zIndex = Math.floor(Math.random() * clones.length)));
  }
  // Then the whole stack goes to the pile.
  render(b);
  const pileEl = document.querySelector('#stage .pile');
  const t = pileEl?.getBoundingClientRect();
  if (pileEl) pileEl.style.visibility = 'hidden';
  layer.firstChild.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: 'forwards' });
  await Promise.all(clones.map(({ c, r, home, spin }, i) => {
    const to = t ? `translate(${t.left + t.width / 2 - r.left - r.width / 2}px, ${t.top + t.height / 2 - r.top - r.height / 2}px) scale(${t.width / r.width})` : `${home} scale(0.5)`;
    return c.animate([{ transform: `${home} rotate(${spin}deg) scale(1.3)` }, { transform: `${to} rotate(${spin / 2}deg)` }],
      { duration: 460, delay: i * 25, easing: 'cubic-bezier(0.5, 0, 0.2, 1)', fill: 'forwards' }).finished;
  }));
  sfx.place();
  if (pileEl) pileEl.style.visibility = '';
  layer.remove();
}

const flippedCard = (a, b) => (b.step > 0 && ['revealing', 'results'].includes(b.phase)
  && !(a && a.race === b.race && a.round === b.round && a.step === b.step) ? b.pile[b.step - 1] : null);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function flyCard(c, { target, hold = 560, scrim: dim = true, html, theme = activeTheme() } = {}) {
  sfx.flip();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !document.getElementById('stage')) return;
  const layer = document.createElement('div');
  layer.className = 'overlay';
  layer.innerHTML = `<div class="scrim"${dim ? '' : ' hidden'}></div>${html ?? raceCard(c, 'disabled tabindex="-1"', 'big', theme)}`;
  document.body.append(layer);
  const [scrim, el] = layer.children;
  scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, fill: 'forwards' });
  await el.animate([
    { transform: 'scale(0.4) rotate(-16deg)', opacity: 0 },
    { transform: 'scale(1.08) rotate(-1deg)', opacity: 1, offset: 0.7 },
    { transform: 'scale(1) rotate(-3deg)', opacity: 1 },
  ], { duration: 340, easing: 'ease-out', fill: 'forwards' }).finished;
  await wait(hold);
  // Put it down on the dealer spot, where the last flipped card (or the face-down one) sits.
  target ??= document.querySelector('#stage .rc.flipped') ?? document.querySelector('#stage .pile');
  const r = el.getBoundingClientRect();
  const t = target?.getBoundingClientRect();
  const dx = t ? t.left + t.width / 2 - (r.left + r.width / 2) : 0;
  const dy = t ? t.top + t.height / 2 - (r.top + r.height / 2) : 200;
  const scale = t ? Math.min(1, t.width / r.width) : 0.5;
  scrim.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 360, fill: 'forwards' });
  await el.animate([
    { transform: 'scale(1) rotate(-3deg)' },
    { transform: `translate(${dx}px, ${dy}px) scale(${scale}) rotate(4deg)` },
  ], { duration: 380, easing: 'cubic-bezier(0.5, 0, 0.2, 1)', fill: 'forwards' }).finished;
  sfx.place();
  layer.remove();
}

function sounds(a, b, card) {
  if (card) {
    const was = (i) => a.mascots[i] ?? {};
    const moved = b.mascots.map((x, i) => x.col - (was(i).col ?? 0));
    if (b.mascots.some((x, i) => x.out && !was(i).out)) setTimeout(sfx.fall, 500);
    else if (b.mascots.some((x, i) => x.tripped && !was(i).tripped)) setTimeout(sfx.bump, 300);
    else if (card.kind === 'star') sfx.star();
    else if (card.kind === 'spin') sfx.spin();
    else if (moved.some((d) => d > 0)) sfx.step(Math.max(...moved));
    else if (moved.some((d) => d < 0)) sfx.back(-Math.min(...moved));
  }
  if ((b.fold ?? 0) > (a.fold ?? 0)) sfx.fold();
  const homes = (s) => s.mascots.filter((x) => x.done != null).length;
  if (homes(b) > homes(a)) setTimeout(sfx.win, 500); // someone locked in a place
  if (b.phase === 'results' && a.phase !== 'results') {
    if (homes(b) === homes(a)) setTimeout(sfx.win, 600); // no double fanfare when the last place was just locked in
  }
  turnCue(a, b);
}

// It's your move: a sound, and a buzz on phones that can.
function turnCue(a, b) {
  const myPick = (s) => s.phase === 'drafting' && s.draft[s.pick] === me;
  if ((myPick(b) && !(myPick(a) && a.pick === b.pick))
    || (b.phase === 'playing' && !(a.phase === 'playing' && a.round === b.round) && b.players[me])) {
    sfx.turn();
    navigator.vibrate?.(120);
  }
}

// ---------- pieces ----------

const COLS = FINISH + 1;
const fragmentFrom = (html) => document.createRange().createContextualFragment(html);

function face(m, cls = 'face', theme = activeTheme()) {
  const item = theme.mascots[m];
  if (!item) return '';
  return item.img
    ? `<img class="${cls} sprite" src="${item.img}" alt="" aria-hidden="true" draggable="false">`
    : `<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true"><use href="${item.svg}"/></svg>`;
}

function themePickerHTML(selectedId, { disabled = false, act = 'rule' } = {}) {
  return `<div class="theme-picks">${THEME_IDS.map((id) => {
    const t = THEMES[id];
    const attr = act === 'rule' ? `data-act="rule" data-key="theme" data-value="${id}"` : `data-home-theme="${id}"`;
    return `<button type="button" class="theme-opt" ${attr} aria-pressed="${selectedId === id}" ${disabled ? 'disabled' : ''}>
      <span class="theme-title">${esc(t.name)}</span>
      <span class="theme-cast">${t.mascots.map((_, i) => face(i, 'face', t)).join('')}</span>
    </button>`;
  }).join('')}</div>`;
}

function boardHTML(theme = activeTheme()) {
  const tiles = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const star = STARS.some(([sr, sc]) => sr === r && sc === c);
      tiles.push(`<i class="tile${(r + c) % 2 ? ' alt' : ''}${c === FINISH ? ' finish' : ''}${star ? ' star' : ''}" data-c="${c}" style="--c:${c}"></i>`);
    }
  }
  return `<div class="board" data-theme="${theme.id}"><div class="grid" style="--cols:${COLS}">${tiles.join('')}
      ${CHECKPOINTS.map((c, i) => `<span class="line" data-c="${c}" style="--c:${c}"><b>Line ${i + 1}</b></span>`).join('')}
      ${theme.mascots.map((m, i) => `<div class="piece" data-piece="${i}" title="${esc(m.name)}">${face(i, 'face', theme)}<span class="tag"></span></div>`).join('')}
    </div></div>`;
}

function paintBoard(root, mascots, fold = 0, lines = true, theme = activeTheme()) {
  const board = root.querySelector('.board');
  if (board && board.dataset.theme !== theme.id) {
    board.dataset.theme = theme.id;
    theme.mascots.forEach((m, i) => {
      const piece = board.querySelector(`[data-piece="${i}"]`);
      if (!piece) return;
      piece.title = m.name;
      piece.querySelector('.face')?.replaceWith(fragmentFrom(face(i, 'face', theme)));
    });
  }
  // Columns behind a passed line fold up out of the way.
  root.querySelectorAll('.tile').forEach((t) => t.classList.toggle('folded', +t.dataset.c < fold));
  root.querySelectorAll('.line').forEach((l) => l.classList.toggle('passed', !lines || +l.dataset.c <= fold));
  mascots.forEach((x, i) => {
    const piece = root.querySelector(`[data-piece="${i}"]`);
    piece.style.setProperty('--r', x.out?.row ?? x.row);
    piece.style.setProperty('--c', x.out?.col ?? x.col);
    piece.classList.toggle('fell', x.out?.row != null); // slides off the edge, then tumbles away
    piece.classList.toggle('tripped', !!x.tripped);
    piece.classList.toggle('back', x.facing < 0);
    piece.classList.toggle('out', !!x.out);
    piece.querySelector('.tag').textContent = x.done != null ? ORD[x.done] : x.tripped ? 'tripped' : '';
  });
}

function statusOf(x) {
  if (x.out) return x.out.kind === 'dnf' ? 'Ran off the track' : 'Missed a line';
  if (x.col >= FINISH) return 'Finished';
  return [x.tripped && 'Tripped', x.facing < 0 && 'Spun'].filter(Boolean).join(', ');
}

// A race card. Global cards have no mascot.
function raceCard(c, attrs = '', cls = '', theme = activeTheme()) {
  const m = c.m != null ? theme.mascots[c.m] : theme.everyone;
  const all = c.kind === 'all';
  return `<button class="rc${all ? ' everyone' : ''} ${cls}" style="--m:${m.color}" ${attrs}>
    <span class="who">${c.m != null ? face(c.m, 'face', theme) : ''}${esc(m.name)}</span>
    <span class="act">${cardText(c)}${all ? '<small>No finish, no falling</small>' : ''}</span>
  </button>`;
}

// A betting card someone holds.
// The coloured strip on top says how the card was taken: Safe or Risky (blank while it's still on the table).
const strip = (risky) => `<span class="strip"><b>${risky == null ? '' : risky ? 'Risky' : 'Safe'}</b></span>`;

// A betting card. `b` is a held bet, or a card from the table when shown in the safe/risky chooser.
function betCard(b, cls = '', tag = 'div', attrs = '', theme = activeTheme()) {
  const side = !!b.side;
  const m = side ? null : theme.mascots[b.m];
  const head = side ? `<span class="who">Side bet</span><b>${b.side === 'yes' ? 'Yes' : 'No'}</b>` : `<span class="who">${face(b.m, 'face', theme)}${esc(m.name)}</span>`;
  const pays = side
    ? (b.risky ? `${money(b.pay * RISKY)} or −${money(b.pay)}` : money(b.pay))
    : (b.risky ? riskyPays(b.pay) : b.pay).join(' / ');
  return `<${tag} class="bc${side ? ' side' : ''}${b.risky ? ' risky' : ''} ${cls}" style="${side ? '' : `--m:${m.color}`}" ${attrs}>
    ${strip(b.risky)}${head}<b class="num pays">${pays}</b>${b.note ? `<span class="kind">${b.note}</span>` : ''}${b.won != null ? won(b.won) : ''}</${tag}>`;
}

// Tapping a card on the table: show it big as a safe card and a risky card, and let the player pick one.
function openChoice() {
  closeChoice();
  const c = pick != null && takeable(state, pick);
  if (!c) return;
  const theme = themeOf(state);
  const el = document.createElement('div');
  el.className = 'overlay choose';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Take this card safe or risky');
  const safe = { ...c, risky: false, note: c.side ? 'Paid if you’re right, nothing if wrong' : 'Pays for 1st, 2nd or 3rd' };
  const risky = { ...c, risky: true, note: c.side ? `Double if you’re right, lose ${money(c.pay)} if wrong` : 'Double for a win, +$2 for 2nd, nothing for 3rd' };
  el.innerHTML = `<div class="scrim" data-act="close"></div><div class="choice-box">
    <h2>${c.side ? `Side bet: ${esc(sideBetText(state.side, theme))}` : `${esc(theme.mascots[c.m].name)}`}</h2>
    <p>Pick a side</p>
    <div class="choices">${betCard(safe, 'big', 'button', 'data-act="take" data-risky="0"', theme)}${betCard(risky, 'big', 'button', 'data-act="take" data-risky="1"', theme)}</div>
    <button class="btn" data-act="close">Cancel</button></div>`;
  app.append(el);
  el.querySelector('.choices .bc').focus();
}
const closeChoice = () => document.querySelector('.choose')?.remove();
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.querySelector('.choose')) { pick = null; closeChoice(); }
});
const won = (n) => `<span class="won ${n > 0 ? 'up' : n < 0 ? 'down' : ''}">${n > 0 ? '+' : ''}${money(n)}</span>`;

// Line icons (lucide), drawn in the current text colour.
const ICONS = {
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  sound: '<path d="M11 4.7a.7.7 0 0 0-1.2-.5L6.4 7.6A1.4 1.4 0 0 1 5.4 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.4a1.4 1.4 0 0 1 1 .4l3.4 3.4a.7.7 0 0 0 1.2-.5z"/><path d="M16 9a5 5 0 0 1 0 6"/><path d="M19.4 18.4a9 9 0 0 0 0-12.8"/>',
  mute: '<path d="M11 4.7a.7.7 0 0 0-1.2-.5L6.4 7.6A1.4 1.4 0 0 1 5.4 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.4a1.4 1.4 0 0 1 1 .4l3.4 3.4a.7.7 0 0 0 1.2-.5z"/><path d="m22 9-6 6"/><path d="m16 9 6 6"/>',
  leave: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  tv: '<rect width="20" height="15" x="2" y="7" rx="2"/><path d="m17 2-5 5-5-5"/>',
};
const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

// ---------- how to play ----------

const HOWTO = [
  ['1-lobby', 'Bet on the mascots', `Five mascots race and nobody plays one. You bet on who places, then nudge the race with cards. Everyone starts with $10, and whoever has the most money after the last race wins. The host can change the house rules in the lobby before starting.`],
  ['2-cards', 'Meet this race', `Each race opens with 8 race cards dealt face up, so everyone knows some of the moves coming. Then the side bet for this race is drawn, and you get a hand of 3 race cards to keep for the whole race.`],
  ['3-bet', 'Draft two betting cards', `Take turns picking betting cards, one at a time, going round the table and then back. Each mascot has 3 cards, and the first one pays most. Take it safe (pays for 1st, 2nd or 3rd) or risky (double for a win, +$2 for 2nd, nothing for 3rd). You can also take one Yes or No card on the side bet. Risky doubles it, but you lose the amount if you're wrong.`],
  ['4-play', 'Slip a card in', `Each round, add one card from your hand to the 8 race cards, or pass and save it. Your hand has to last all 3 rounds. Nothing is dealt again until the next race. Other players' cards stay face down.`],
  ['5-shuffle', 'Shuffle and race', `Once everyone is in, all the cards get shuffled into one pile. Then they're flipped one by one, and each one moves its mascot.`],
  ['6-reveal', 'Read the cards', `+2 or +3 moves forward and −1 or −2 moves back. "Left" or "right" also changes lane. Off the side of the track is out. Star jumps to the next star, and the last stars are on the finish line. Spin turns the mascot around. Running into someone trips you, and a tripped mascot only moves 1 until a Recover card. Pink Everyone cards move the whole pack, but can't finish the race or trip anyone.`],
  ['7-fold', 'Lines and the fold', `After round 1 and round 2, anyone behind the line is out, and the track behind it folds away. Backing off the folded edge is out too. The first mascot out places last. If only one is left running, it walks home in 1st.`],
  ['8-payout', 'Get paid', `Crossing the finish locks in a place, and the race runs until every place is settled. Then your betting cards pay out and the next race begins.`],
];

function openHowTo() {
  if (document.querySelector('.howto')) return;
  let at = 0;
  const back = document.activeElement;
  const el = document.createElement('div');
  el.className = 'overlay howto';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'How to play');
  el.innerHTML = `<div class="scrim" data-how="close"></div><div class="how-box">
    <div class="how-top"><ol class="how-bar">${HOWTO.map((_, i) => `<li><button data-how="${i}" aria-label="Step ${i + 1}"></button></li>`).join('')}</ol>
      <button class="btn small" data-how="close">Close</button></div>
    <img class="how-img" alt="">
    <div class="how-text"><small class="num"></small><h2></h2><p></p></div>
    <div class="how-nav"><button class="btn" data-how="prev">Back</button><button class="btn primary" data-how="next">Next</button></div></div>`;
  document.body.append(el);
  const close = () => { el.remove(); removeEventListener('keydown', key); back?.focus?.(); };
  const go = (i) => {
    if (i >= HOWTO.length) return close();
    at = Math.max(0, i);
    const [img, title, text] = HOWTO[at];
    el.querySelector('.how-img').src = `howto/${img}.jpg`;
    el.querySelector('.how-img').alt = title;
    el.querySelector('.how-text small').textContent = `Step ${at + 1} of ${HOWTO.length}`;
    el.querySelector('.how-text h2').textContent = title;
    el.querySelector('.how-text p').textContent = text;
    el.querySelectorAll('.how-bar button').forEach((b, k) => { b.classList.toggle('done', k <= at); b.toggleAttribute('aria-current', k === at); });
    el.querySelector('[data-how=prev]').disabled = at === 0;
    el.querySelector('[data-how=next]').textContent = at === HOWTO.length - 1 ? 'Got it' : 'Next';
  };
  const key = (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') go(at + 1);
    if (e.key === 'ArrowLeft') go(at - 1);
  };
  addEventListener('keydown', key);
  el.addEventListener('click', (e) => {
    const a = e.target.closest('[data-how]')?.dataset.how;
    if (a == null) return;
    sfx.click();
    if (a === 'close') close();
    else if (a === 'prev') go(at - 1);
    else if (a === 'next') go(at + 1);
    else go(Number(a));
  });
  go(0);
  el.querySelector('[data-how=next]').focus();
}

// ---------- home ----------

function renderHomePreview(theme) {
  const preview = document.getElementById('preview');
  if (!preview) return;
  preview.innerHTML = `${boardHTML(theme)}
    <div class="fan">${raceCard({ kind: 'move', m: 4, n: 3, shift: 1 }, 'tabindex="-1"', '', theme)}${raceCard({ kind: 'star', m: 3 }, 'tabindex="-1"', '', theme)}${raceCard({ kind: 'all', n: 2 }, 'tabindex="-1"', '', theme)}</div>`;
  paintBoard(preview, [
    { row: 0, col: 5, facing: 1 }, { row: 1, col: 7, facing: 1, tripped: true }, { row: 2, col: 3, facing: -1 },
    { row: 3, col: 6, facing: 1 }, { row: 2, col: 9, facing: 1 },
  ], 0, true, theme);
}

function renderHome(msg = '') {
  const theme = getTheme(prefTheme);
  applyTheme(theme);
  delete document.documentElement.dataset.view;
  const code = location.hash.slice(1).toUpperCase();
  app.innerHTML = `
    <header class="top home-top"><span class="logo">Heat Streak</span>
      <button type="button" class="btn ghost small" id="howto">${icon('help')}How to play</button></header>
    <section class="home${/^[A-Z]{4}$/.test(code) ? ' invited' : ''}">
      <div class="intro">
        <h1>Bet on the race, then rig it</h1>
        <p class="lede">Draft betting cards on five ${theme.nouns}, then slip a race card into the shuffled pile to push yours ahead or trip up the rest. Two to six friends, five races.</p>
        <form id="home" class="panel entry" novalidate>
          <label class="field-label" for="name">Your name</label>
          <input class="field" id="name" maxlength="16" autocomplete="nickname" value="${esc(store.get('hs-name') ?? '')}">
          <div class="theme-field">
            <span class="field-label">Theme</span>
            ${themePickerHTML(theme.id, { act: 'home-theme' })}
          </div>
          <button class="btn primary wide" name="create">Create room</button>
          <div class="or"><span>or join a friend</span></div>
          <div class="join">
            <input class="field" id="code" maxlength="4" placeholder="Room code" aria-label="Room code" autocapitalize="characters" value="${esc(code)}">
            <button class="btn" name="join">Join</button>
          </div>
          <p class="error" role="alert">${esc(msg)}</p>
          <div class="screen-host"><button class="btn ghost wide" name="screen">${icon('tv')}Host on a big screen</button>
            <small>The TV shows the race and everyone plays on their phone</small></div>
        </form>
      </div>
      <div class="showcase" id="preview" aria-hidden="true"></div>
    </section>`;
  renderHomePreview(theme);
  document.getElementById('howto').addEventListener('click', openHowTo);
  const form = document.getElementById('home');
  form.querySelectorAll('[data-home-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sfx.click();
      prefTheme = btn.dataset.homeTheme;
      store.set('hs-theme', prefTheme);
      const t = getTheme(prefTheme);
      applyTheme(t);
      form.querySelectorAll('[data-home-theme]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.homeTheme === t.id));
      const lede = document.querySelector('.home .lede');
      if (lede) lede.textContent = `Draft betting cards on five ${t.nouns}, then slip a race card into the shuffled pile to push yours ahead or trip up the rest. Two to six friends, five races.`;
      renderHomePreview(t);
    });
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = form.querySelector('#name').value.trim();
    const join = e.submitter?.name === 'join';
    const screen = e.submitter?.name === 'screen';
    const code = join ? form.querySelector('#code').value.trim().toUpperCase() : randomCode();
    if (!name && !screen) return renderHome('Add your name first');
    if (join && !/^[A-Z]{4}$/.test(code)) return renderHome('Room codes are four letters');
    form.querySelectorAll('button').forEach((b) => (b.disabled = true));
    enter(code, name, !join, prefTheme, screen);
  });
}

function randomCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  return Array.from(crypto.getRandomValues(new Uint8Array(4)), (n) => letters[n % letters.length]).join('');
}

// ---------- room ----------

// The board is built once so pieces can glide between tiles; everything else re-renders.
function renderRoomShell() {
  const theme = activeTheme();
  applyTheme(theme);
  if (isPad(state)) {
    app.innerHTML = `<div class="pad">
      <header class="pad-top"><div id="pad-me"></div><button class="btn ghost icon-btn" id="leave" aria-label="Leave room" title="Leave room">${icon('leave')}</button></header>
      <main class="pad-main" id="pad-main" aria-live="polite"></main>
      <footer class="pad-dock" id="pad-dock"></footer></div>`;
    document.getElementById('leave').addEventListener('click', leave);
    return;
  }
  app.innerHTML = `
    <header class="top">
      <span class="logo">Heat Streak</span>
      <span class="chip num" id="round"></span>
      <span class="tools">
        <button class="key" id="code" title="Copy invite link">${icon('copy')}<span>${state.code}</span></button>
        <button class="btn ghost icon-btn" id="howto" aria-label="How to play" title="How to play">${icon('help')}</button>
        <button class="btn ghost icon-btn" id="sound" aria-pressed="${!isMuted()}" aria-label="Sound" title="${isMuted() ? 'Sound off' : 'Sound on'}">${icon(isMuted() ? 'mute' : 'sound')}</button>
        <button class="btn ghost icon-btn" id="leave" aria-label="Leave room" title="Leave room">${icon('leave')}</button>
      </span>
    </header>
    <main class="table">
      <div class="play-col">
        <ol class="ranks" id="ranks" aria-label="Standings"></ol>
        <section class="play" id="board" aria-label="Race track">${boardHTML(theme)}<p class="caption" aria-live="polite"><span id="status"></span><span id="last"></span></p></section>
        <section class="corner" id="corner"></section>
      </div>
      <aside class="rail">
        <section class="stage" id="stage"></section>
        <div class="seats" id="seats" aria-label="Other players"></div>
      </aside>
    </main>`;
  document.getElementById('code').addEventListener('click', (e) => {
    const b = e.currentTarget;
    navigator.clipboard?.writeText(location.href).then(() => {
      b.querySelector('span').textContent = 'Copied';
      setTimeout(() => { b.querySelector('span').textContent = state?.code ?? ''; }, 1400);
    });
  });
  document.getElementById('leave').addEventListener('click', leave);
  document.getElementById('howto').addEventListener('click', openHowTo);
  document.getElementById('sound').addEventListener('click', (e) => {
    setMuted(!isMuted());
    e.currentTarget.innerHTML = icon(isMuted() ? 'mute' : 'sound');
    e.currentTarget.title = isMuted() ? 'Sound off' : 'Sound on';
    e.currentTarget.setAttribute('aria-pressed', !isMuted());
  });
}

function render(s = state) {
  if (!document.getElementById('leave')) return; // left the room
  const theme = themeOf(s);
  applyTheme(theme);
  Object.assign(document.documentElement.dataset, { view: isTV(s) ? 'tv' : isPad(s) ? 'pad' : '', phase: s.phase });
  if (pick != null && (s.phase !== 'drafting' || s.draft[s.pick] !== me || !takeable(s, pick))) pick = null; // selection only lives during your turn
  if (pick == null) closeChoice();
  if (isPad(s)) {
    const p = s.players[me];
    patch('pad-me', p ? `<b>${esc(p.name)}</b><span class="cash num${p.money < 0 ? ' neg' : ''}">${money(p.money)}</span>` : '');
    patch('pad-main', pad(s, p));
    patch('pad-dock', p && !['lobby', 'over'].includes(s.phase) ? p.bets.map((b) => betCard(b, '', 'div', '', theme)).join('') : '');
    return;
  }
  document.getElementById('round').textContent = s.race ? `Race ${s.race} of ${rulesOf(s).races}${s.round ? `, round ${s.round} of ${ROUNDS}` : ''}` : 'Lobby';
  paintBoard(document.getElementById('board'), s.mascots, s.fold, rulesOf(s).lines, theme);
  patch('ranks', s.phase === 'lobby' ? '' : ranks(s));
  document.getElementById('status').textContent =
    { lobby: 'Waiting to start', drafting: 'Drafting bets', playing: 'Choosing cards', revealing: `Card ${s.step} of ${s.pile.length}`, results: 'Finished', over: 'Game over' }[s.phase];
  document.getElementById('last').textContent = s.last ?? '';
  document.getElementById('seats').innerHTML = seats(s);
  patch('stage', stage(s));
  patch('corner', isTV(s) ? tvCorner(s) : s.players[me] ? corner(s, s.players[me]) : `<p class="muted">This room already has ${MAX_PLAYERS} players, so you're watching</p>`);
}

// Only touch the DOM when the markup changed, so focus and hover survive the reveal ticks.
function patch(id, html) {
  const el = document.getElementById(id);
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
}

// Live standings: runners by distance (ties share a place), then whoever is out: the first one out is last.
function ranks(s) {
  const theme = themeOf(s);
  const order = s.placing ?? theme.mascots.map((_, i) => i).sort(byPlace(s));
  const running = (x) => !x.out && x.done == null;
  let place = 0;
  const [a, b] = order.map((i) => s.mascots[i]);
  const solo = s.placing || a.done != null || !running(b) || b.col < a.col; // highlight a leader only when one is actually ahead
  return order.map((i, k) => {
    const x = s.mascots[i];
    const prev = s.mascots[order[k - 1]];
    if (k && !(s.placing == null && running(x) && running(prev) && prev.col === x.col)) place = k;
    return `<li class="${x.out ? 'out' : ''}${place === 0 && solo ? ' lead' : ''}" title="${x.out ? 'Knocked out' : ''}"><span class="ord">${ORD[place]}</span>${face(i, 'face', theme)}<span class="nm">${esc(theme.mascots[i].name)}</span></li>`;
  }).join('');
}

function seats(s) {
  const theme = themeOf(s);
  return s.order.filter((id) => s.players[id] && id !== me).map((id) => {
    const p = s.players[id];
    const away = presenceReady && !online.has(id);
    const status = away ? 'Offline'
      : s.phase === 'drafting' && s.draft[s.pick] === id ? 'Picking'
      : s.phase === 'playing' ? (p.played === 'pass' ? 'Passed' : p.played ? 'Card in' : 'Choosing') : id === s.hostId ? 'Host' : '';
    return `<div class="seat${away ? ' away' : ''}">
      <div class="who"><span class="name">${esc(p.name)}</span>${status ? `<span class="status">${status}</span>` : ''}
        <span class="cash num${p.money < 0 ? ' neg' : ''}">${money(p.money)}${s.phase === 'results' && p.delta ? ` ${won(p.delta)}` : ''}</span></div>
      <div class="minis">${p.bets.map((b) => b.side
        ? `<span class="mini side${b.risky ? ' risky' : ''}">${b.side === 'yes' ? 'Yes' : 'No'}</span>`
        : `<span class="mini${b.risky ? ' risky' : ''}" style="--m:${theme.mascots[b.m].color}" title="${esc(theme.mascots[b.m].name)} ${b.risky ? 'risky' : 'safe'}">${face(b.m, 'face', theme)}</span>`).join('')}</div>
    </div>`;
  }).join('');
}

// Big screen, between races: who has tapped Ready on their phone. The next race starts by itself once everyone has.
const unready = (s) => Object.values(s.players).filter((q) => !q.ready).length;
const readyList = (s) => `<ul class="readies" aria-label="Who is ready">${s.order.map((id) => {
  const p = s.players[id];
  const label = p.ready ? 'Ready' : presenceReady && !online.has(id) ? 'Offline' : 'Not ready';
  return `<li class="${p.ready ? 'yes' : ''}"><span>${esc(p.name)}</span><b>${label}</b></li>`;
}).join('')}</ul>`;

// The spot next to the board: whatever the table is looking at right now.
function stage(s) {
  const host = isHost();
  const hostName = esc(s.players[s.hostId]?.name ?? 'the host');
  const theme = themeOf(s);
  switch (s.phase) {
    case 'lobby':
      if (isTV(s)) return `${houseRules(s, true)}<button class="btn primary wide" data-act="start" ${s.order.length ? '' : 'disabled'}>Start game</button>`;
      return `<div class="sticky big"><small>Room code</small><b class="num">${s.code}</b>Send it to your friends, or copy the link from the code up top</div>
        ${houseRules(s, host)}
        ${host ? `<button class="btn primary wide" data-act="start">Start game</button>` : `<p class="muted">${hostName} starts the game</p>`}`;
    case 'drafting': return market(s);
    case 'playing': {
      const waiting = Object.values(s.players).filter((q) => !q.played).length;
      return `<div><h2 class="title">Slip a card in</h2><p class="muted">Add one card from your hand to the ${s.base.length} race cards, or pass. Then they all get shuffled into the pile</p></div>
        ${host && waiting ? `<button class="btn wide" data-act="reveal">Reveal now, ${waiting} still choosing</button>` : ''}`;
    }
    case 'revealing': {
      const c = s.pile[s.step - 1];
      const line = rulesOf(s).lines && CHECKPOINTS[s.round - 1];
      return `<div class="deal">${pile(s.pile.length - s.step)}${c ? raceCard(c, 'disabled', 'flipped', theme) : '<span class="rc back flipped"></span>'}</div>
        <p class="muted">${line ? `After this round, anyone behind line ${s.round} is out` : s.round < ROUNDS ? `Round ${s.round} of ${ROUNDS}` : 'Last round. Whoever hasn’t finished is placed by distance'}</p>`;
    }
    case 'results': {
      const last = s.race >= rulesOf(s).races;
      return `<div class="winner" style="--m:${theme.mascots[s.winner].color}">${face(s.winner, 'face big', theme)}<h2>${esc(theme.mascots[s.winner].name)} wins</h2></div>
        <ol class="placing">${s.placing.slice(1).map((i) => `<li>${face(i, 'face', theme)}<span>${esc(theme.mascots[i].name)}</span><span class="muted">${statusOf(s.mascots[i])}</span></li>`).join('')}</ol>
        <div class="sticky"><small>Side bet: ${esc(sideBetText(s.side, theme))}</small><b>${s.yes ? 'Yes' : 'No'}</b></div>
        ${isTV(s) ? readyList(s) : ''}
        ${host ? `<button class="btn primary wide" data-act="next">${last ? 'Final standings' : 'Next race'}${unready(s) && isTV(s) ? `, ${unready(s)} not ready` : ''}</button>` : `<p class="muted">${hostName} starts the next race</p>`}`;
    }
    case 'over': {
      if (isTV(s)) return `${houseRules(s, true)}<button class="btn primary wide" data-act="start">Play again</button>`;
      const ranked = Object.values(s.players).sort((a, b) => b.money - a.money);
      return `<h2 class="title">${esc(ranked[0].name)} takes it</h2>
        <ol class="standings">${ranked.map((p) => `<li><span>${esc(p.name)}</span><b class="cash num${p.money < 0 ? ' neg' : ''}">${money(p.money)}</b></li>`).join('')}</ol>
        ${houseRules(s, host)}
        ${host ? `<button class="btn primary wide" data-act="start">Play again</button>` : `<p class="muted">${hostName} can start a new game</p>`}`;
    }
  }
}

// The host flips these in the lobby; everyone else sees what was picked.
const RULE_TEXT = {
  edges: { label: 'Off the track', out: ['Out', 'Running off the side knocks you out'], wall: ['Bounce', 'You bounce off the rail and stay in your row'], wrap: ['Wrap', 'You come round on the other side'] },
  trip: { label: 'Bumps trip', true: ['On', 'Running into someone trips you'], false: ['Off', 'Running into someone just stops you'] },
  lines: { label: 'Checkpoint lines', true: ['On', 'Stragglers behind a line are out'], false: ['Off', 'Nobody gets cut, the board never folds'] },
  globals: { label: 'Everyone cards', true: ['On', 'Cards that move the whole pack'], false: ['Off', 'Only single-mascot cards'] },
  races: { label: 'Races', 3: ['3', 'A quick game'], 5: ['5', 'The usual'], 7: ['7', 'A long night'] },
};
function houseRules(s, host) {
  const r = rulesOf(s);
  const theme = themeOf(s);
  const ruleText = (key, val) => (key === 'globals' && !val ? `Only single-${theme.noun} cards` : RULE_TEXT[key][val][1]);
  return `<div class="rules"><h3>House rules${host ? '' : ` <small>set by ${esc(s.players[s.hostId]?.name ?? 'the host')}</small>`}</h3>
    <div class="rule theme-rule"><span class="rule-name">Theme</span>
      ${themePickerHTML(r.theme, { disabled: !host, act: 'rule' })}
      <small>${esc(theme.desc)}</small></div>
    ${Object.entries(RULE_OPTIONS).filter(([key]) => key !== 'theme').map(([key, opts]) => `<div class="rule"><span class="rule-name">${RULE_TEXT[key].label}</span>
      <span class="seg">${opts.map((v) => `<button data-act="rule" data-key="${key}" data-value="${v}" aria-pressed="${r[key] === v}" ${host ? '' : 'disabled'}>${RULE_TEXT[key][v][0]}</button>`).join('')}</span>
      <small>${ruleText(key, r[key])}</small></div>`).join('')}
  </div>`;
}

const pile = (n) => `<div class="pile" title="${n} cards left"><i></i><i></i><i></i><span class="num">${n}</span></div>`;

// The betting cards still on the table, in draft order.
function market(s) {
  const theme = themeOf(s);
  const turn = s.draft[s.pick];
  const mine = turn === me;
  const hasSide = s.players[me]?.bets.some((b) => b.side);
  const upNext = s.draft.slice(s.pick + 1, s.pick + 4).map((id) => esc(s.players[id]?.name ?? '')).join(', ');
  // Each kind of card sits as a little pile, so you can see how many are left.
  const cards = [...theme.mascots.map((_, i) => i), 'yes', 'no'].map((key) => {
    const c = takeable(s, key);
    const side = key === 'yes' || key === 'no';
    const left = TIERS.length - s.taken.filter((id) => id.startsWith(`${key}-`)).length;
    const disabled = !c || (!isTV(s) && (!mine || (side && hasSide)));
    const pays = !c ? 'Gone' : side ? money(c.pay) : c.pay.join(' / ');
    const inner = `<span class="who">${side ? 'Side bet' : `${face(key, 'face', theme)}${esc(theme.mascots[key].name)}`}</span>
      ${side ? `<b>${key === 'yes' ? 'Yes' : 'No'}</b>` : ''}<b class="num pays">${pays}</b><span class="kind">${left} left</span>`;
    return `<div class="pile-of" data-left="${left}">${'<i></i>'.repeat(Math.max(0, left - 1))}
      <button class="bc${side ? ' side' : ''}" style="${side ? '' : `--m:${theme.mascots[key].color}`}" ${isTV(s) ? 'tabindex="-1"' : `data-act="select" data-key="${key}"`} ${disabled ? 'disabled' : ''}>${strip(null)}${inner}</button></div>`;
  });
  if (isPad(s)) cards.splice(theme.mascots.length, 0, `<div class="sticky"><small>Side bet</small><b>${esc(sideBetText(s.side, theme))}</b></div>`);
  return `<h2 class="title">${mine ? 'Your pick' : `${esc(s.players[turn]?.name ?? '')} is picking`}</h2>
    <p class="muted">Pick ${s.pick + 1} of ${s.draft.length}${upNext ? `, then ${upNext}` : ''}</p>
    <div class="market">${cards.join('')}</div>
    <p class="muted">${mine ? 'Tap a card to take it safe or risky' : 'Risky pays double for a win, a little more for 2nd and nothing for 3rd'}</p>`;
}

// Cards slipped in this round: yours face up, everyone else's face down.
const playedRow = (s, theme = themeOf(s)) => Object.entries(s.players).filter(([, q]) => q.played && q.played !== 'pass')
  .map(([id, q]) => (id === me ? raceCard(q.played, `disabled data-pid="${id}"`, 'small', theme) : `<span class="rc back small" data-pid="${id}" title="${esc(q.name)}'s card"></span>`)).join('');

// Under the board on the big screen: how to join, the race cards, the commentary, or the final standings.
function tvCorner(s) {
  const theme = themeOf(s);
  const side = s.side ? `<div class="sticky side-slot"><small>The side bet is</small><b>${esc(sideBetText(s.side, theme))}</b></div>` : '';
  switch (s.phase) {
    case 'lobby': return `<div class="join-panel"><div><h2>Join on your phone</h2><p>${qr ? 'Scan the code, or go to' : 'Go to'} <b>${esc(location.host + location.pathname.replace(/\/$/, ''))}</b> and enter</p>
      <b class="room-code num">${s.code}</b><p>${s.order.length} of ${MAX_PLAYERS} players in</p></div>${qr ? `<div class="qr" role="img" aria-label="QR code to join the room">${qr}</div>` : ''}</div>`;
    case 'over': {
      const ranked = Object.values(s.players).sort((a, b) => b.money - a.money);
      return `<div class="final"><h2 class="title">${esc(ranked[0].name)} takes it</h2>
        <ol class="standings">${ranked.map((p) => `<li><span>${esc(p.name)}</span><b class="cash num${p.money < 0 ? ' neg' : ''}">${money(p.money)}</b></li>`).join('')}</ol></div>`;
    }
    case 'drafting': case 'playing':
      return `<div class="row8">${s.base.map((c) => raceCard(c, 'disabled', 'small', theme)).join('')}${s.phase === 'playing' ? playedRow(s, theme) : ''}${side}</div>`;
    default: return `<p class="call">${esc(s.last ?? '')}</p>${side}`;
  }
}

// The phone in a big screen game: only what you need for your own move. Never taller than the screen.
function pad(s, p) {
  const theme = themeOf(s);
  const note = (title, text = '', more = '') => `<div class="pad-note"><h2>${title}</h2>${text ? `<p>${text}</p>` : ''}${more}</div>`;
  if (presenceReady && !online.has(s.hostId)) return note('The big screen is offline', 'The game carries on when it comes back');
  if (!p) return Object.keys(s.players).length >= MAX_PLAYERS ? note('This room is full', `It already has ${MAX_PLAYERS} players, but you can watch the big screen`) : note('Joining…');
  const hand = (attrs = () => 'disabled') => (p.hand.length ? `<div class="hand">${p.hand.map((c, i) => raceCard(c, attrs(i), '', theme)).join('')}</div>` : '');
  switch (s.phase) {
    case 'lobby': return note(`You're in, ${esc(p.name)}`, 'Look at the big screen. The game starts there.');
    case 'drafting': {
      if (s.draft[s.pick] === me) return `<div class="pad-pick">${market(s)}<div class="chips" aria-label="Your hand"><small>Your hand</small>${p.hand.map((c) => `<span class="chip-card" style="--m:${(theme.mascots[c.m] ?? theme.everyone).color}">${c.m != null ? face(c.m, 'face', theme) : 'All '}${cardText(c)}</span>`).join('')}</div></div>`;
      const ahead = s.draft.slice(s.pick).indexOf(me);
      return note(`${esc(s.players[s.draft[s.pick]]?.name ?? 'Someone')} is picking`, ahead < 0 ? 'Your bets are done' : ahead === 1 ? 'You pick next' : `You pick after ${ahead} more`, `<h3>Your hand for this race</h3>${hand()}`);
    }
    case 'playing': {
      if (!p.played) return note('Slip a card in', `Round ${s.round} of ${ROUNDS}, no refills this race`, `${hand((i) => `data-act="play" data-i="${i}"`)}<button class="btn wide" data-act="pass">Pass and save my cards</button>`);
      const waiting = Object.values(s.players).filter((q) => !q.played).length;
      const text = `Waiting for ${waiting} more`;
      return p.played === 'pass' ? note(p.hand.length ? 'You passed' : 'No cards left', text) : note('Your card is in', text, raceCard(p.played, 'disabled', '', theme));
    }
    case 'revealing': return note('Watch the big screen', `Round ${s.round} of ${ROUNDS}`);
    case 'results': return note(p.delta > 0 ? `You won ${money(p.delta)}` : p.delta < 0 ? `You lost ${money(-p.delta)}` : 'You broke even', `${esc(theme.mascots[s.winner].name)} won the race`, p.ready
      ? `<p class="set">You're ready${unready(s) ? `, waiting for ${unready(s)} more` : '. Look at the big screen'}</p>`
      : `<button class="btn primary wide ready" data-act="ready">${s.race >= rulesOf(s).races ? 'Ready for the final standings' : "I'm ready for the next race"}</button>`);
    case 'over': {
      const all = Object.values(s.players);
      const place = all.filter((q) => q.money > p.money).length + 1;
      return note(place === 1 ? 'You win' : `You came ${ORD[place - 1] ?? `${place}th`}`, `You finished with ${money(p.money)}`);
    }
  }
}

// Your corner of the table: your bets, your hand, the side bet and your money.
function corner(s, p) {
  const theme = themeOf(s);
  // One hand for the whole race: what you play is gone, nothing is dealt after the draft.
  let hand = '';
  const cards = (attrs) => p.hand.map((c, i) => raceCard(c, attrs(i), '', theme)).join('');
  const left = `${p.hand.length} card${p.hand.length === 1 ? '' : 's'} left for this race`;
  if (s.phase === 'playing' && !p.played) {
    hand = `<div class="group hand-group live"><h3>Your hand <small>Play one or pass, ${left}</small></h3>
      <div class="hand">${cards((i) => `data-act="play" data-i="${i}"`)}<button class="btn pass" data-act="pass">Pass this round</button></div></div>`;
  } else if (s.phase === 'drafting' && p.hand.length) {
    hand = `<div class="group hand-group"><h3>Your hand for this race <small>One card a round, no refills</small></h3><div class="hand">${cards(() => 'disabled')}</div></div>`;
  } else if (p.played && (s.phase === 'playing' || s.phase === 'revealing')) {
    const waiting = Object.values(s.players).filter((q) => !q.played).length;
    const passed = p.played === 'pass';
    const title = passed ? (p.hand.length ? 'You passed this round' : 'No cards left, you sit this round out')
      : s.phase === 'playing' && waiting ? `Your card is in, waiting for ${waiting} more` : 'Your card is in the pile';
    hand = `<div class="group hand-group"><h3>${title}</h3><div class="hand">${passed || s.phase === 'playing' ? '' : raceCard(p.played, 'disabled', 'in-pile', theme)}${cards(() => 'disabled')}</div></div>`;
  }
  const bets = p.bets.length
    ? p.bets.map((b) => betCard(b, '', 'div', '', theme)).join('')
    : `<div class="bc empty">${s.phase === 'drafting' ? 'Your betting cards land here' : 'No bets this race'}</div>`;
  const sideText = esc(sideBetText(s.side, theme));
  return `
    ${['drafting', 'playing'].includes(s.phase) ? `<div class="group race8"><h3>Race cards <small>${s.base.length} face up, shuffled in with yours each round</small></h3><div class="row8">${s.base.map((c) => raceCard(c, 'disabled', 'small', theme)).join('')}${s.phase === 'playing' ? playedRow(s, theme) : ''}<div class="sticky side-slot"><small>The side bet is</small><b>${sideText}</b></div></div></div>` : ''}
    <div class="group"><h3>Your betting cards</h3><div class="bets">${bets}</div></div>
    ${hand}
    ${s.side && !['over', 'results', 'drafting', 'playing'].includes(s.phase) ? `<div class="sticky"><small>Side bet this race</small><b>${sideText}</b></div>` : ''}
    <div class="wallet"><h3>${esc(p.name)}${isHost() ? ' <small>Host</small>' : ''}</h3><span class="cash num${p.money < 0 ? ' neg' : ''}">${money(p.money)}</span>
      ${s.phase === 'results' && p.bets.length ? won(p.delta) : ''}</div>`;
}

app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || !state) return;
  sfx.click();
  switch (b.dataset.act) {
    case 'select': pick = ['yes', 'no'].includes(b.dataset.key) ? b.dataset.key : Number(b.dataset.key); openChoice(); break;
    case 'take': send({ type: 'take', card: pick, risky: b.dataset.risky === '1' }); pick = null; closeChoice(); break;
    case 'close': pick = null; closeChoice(); break;
    case 'play': playedFrom = b.getBoundingClientRect(); send({ type: 'play', i: Number(b.dataset.i) }); break;
    case 'pass': case 'ready': send({ type: b.dataset.act }); break;
    case 'rule': {
      const opts = RULE_OPTIONS[b.dataset.key];
      send({ type: 'rules', key: b.dataset.key, value: opts.find((v) => String(v) === b.dataset.value) });
      break;
    }
    case 'start': case 'next': case 'reveal': send({ type: b.dataset.act }); break;
  }
});

// Rejoin straight away after a refresh when we already know the room and our name.
const savedName = store.get('hs-name');
const hashCode = location.hash.slice(1).toUpperCase();
if ((savedName || store.get('hs-screen') === hashCode) && /^[A-Z]{4}$/.test(hashCode)) enter(hashCode, savedName ?? '', false);
else renderHome();
