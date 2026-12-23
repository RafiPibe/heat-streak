# Heat Streak

An online party game for 2 to 6 friends. Five mascots race across a card-driven track. You don't play a mascot: you bet on who places, then slip cards into the pile to push your picks ahead or trip up the rest.

**Play it:** https://heat-streak.vercel.app. Create a room and send your friends the four-letter code or the link.

## How to play

### 1. Bet on the mascots

![The lobby](howto/1-lobby.jpg)

Five mascots race and nobody plays one. You bet on who places, then nudge the race with cards. Everyone starts with $10, and whoever has the most money after the last race wins. The host can change the house rules in the lobby before starting.

### 2. Meet this race

![The 8 race cards, the side bet and your hand](howto/2-cards.jpg)

Each race opens with 8 race cards dealt face up, so everyone knows some of the moves coming. Then the side bet for this race is drawn, and you get a hand of 3 race cards to keep for the whole race.

### 3. Draft two betting cards

![Choosing safe or risky](howto/3-bet.jpg)

Take turns picking betting cards, one at a time, going round the table and then back. Each mascot has 3 cards, and the first one pays most (10/7/3, then 7/5/2, then 5/3/1).

- **Safe** pays for 1st, 2nd or 3rd.
- **Risky** pays double for a win, +$2 for 2nd, and nothing for 3rd.

You can also take one Yes or No card on the side bet ($5, $4 or $3). Taken risky, it pays double if you're right, but you lose the amount if you're wrong.

### 4. Slip a card in

![Playing a card from your hand](howto/4-play.jpg)

Each round, add one card from your hand to the 8 race cards, or pass and save it. Your hand has to last all 3 rounds. Nothing is dealt again until the next race. Other players' cards stay face down.

### 5. Shuffle and race

![The cards merging into one pile](howto/5-shuffle.jpg)

Once everyone is in, all the cards get shuffled into one pile. Then they're flipped one by one, and each one moves its mascot.

### 6. Read the cards

![A race card being revealed](howto/6-reveal.jpg)

| Card | What it does |
| --- | --- |
| +2, +3 | Move forward |
| −1, −2 | Move back |
| +2 left, +3 right | Move, then change lane. Off the side of the track is out |
| Star | Jump to the next star. Past the last one on the track, that's the finish line |
| Spin | Turn around: forward becomes back |
| Recover, Recover +1/+2 | Stand up after a trip, and maybe move |
| Everyone +1/+2 (pink) | Move the whole pack, but they can't finish the race or trip anyone |

Running into another mascot trips you. A tripped mascot only moves 1 space until it gets a Recover card.

### 7. Lines and the fold

![The track folded behind line 1](howto/7-fold.jpg)

After round 1 and round 2, anyone behind the line is out, and the track behind it folds away. Backing off the folded edge is out too. The first mascot out places last. If only one is left running, it walks home in 1st.

### 8. Get paid

![The end-of-race result](howto/8-payout.jpg)

Crossing the finish locks in a place, and the race runs until every place is settled. Then your betting cards pay out and the next race begins.

## Big screen mode

Pick **Host on a big screen** on a laptop or TV. That screen shows the race and runs the game, but gets no cards and no seat.

1. Up to 6 players scan the QR code, or open the site and enter the room code.
2. Each phone shows only that player's own move: betting cards, hand, and winnings. Nothing scrolls.
3. Start the game from the big screen. After each race everyone taps Ready on their phone, the big screen shows who is ready, and the next race starts once all are in. The button on the big screen starts it without waiting.
4. Keep its tab open: the game pauses while it's gone.

## House rules

The host can change these in the lobby:

- **Theme:** Classic mascots or Umamusume.
- **Off the track:** going off the side knocks the mascot out, bounces it back, or wraps it round to the other side.
- **Bumps trip:** on, or off so a bump just stops the mascot.
- **Checkpoint lines:** on, or off so nobody gets cut.
- **Everyone cards:** on or off.
- **Races:** 3, 5 or 7.

## Running it locally

It's a static site with no build step:

```sh
npx serve .     # or: python3 -m http.server
npm test        # game rule tests
```

- **Game rules:** `game.js` holds all the game rules as pure functions.
- **Online play:** `app.js` handles online play and drawing the screen.
  - The host's browser runs the game.
  - Moves go over Supabase Realtime broadcast.
  - Each room's state is saved to the `heat_streak.rooms` table. The schema is in [`supabase/migrations`](supabase/migrations).
- **Sounds:** `sound.js` generates every sound effect with Web Audio.
