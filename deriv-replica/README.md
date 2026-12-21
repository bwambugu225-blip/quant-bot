# SYNTH DESK — PULSE edition

A deliberately minimal Deriv synthetics terminal. Twelve digit markets, one
15-tick chart, one confluence engine, three contract families:

- **Rise / Fall** — `CALL` / `PUT` on 1–10 ticks.
- **Over / Under** — `DIGITOVER` / `DIGITUNDER` on over 2/3/4 and under 6/7/8.
- **Touch / No Touch** — percentage barrier with an expiry in seconds or
  minutes.

The optional **autopilot trades Touch / No Touch only**. It turns ATR into a
per-second volatility, calibrates the barrier so the modelled touch probability
sits in a sensible band, and picks the shortest viable expiry from a
seconds/minutes ladder. The venue's `contracts_for` duration range and any
learned floor narrow that ladder, and a rejected duration moves the bot to the
next rung.

## PULSE

`PULSE` scores three measured things on the 15-tick tape: trend (EMA 9/21 plus
slope), momentum (RSI 14 plus MACD histogram) and market structure (confirmed
swings via `analyzePriceAction`). Volatility is classified as expansion, normal
or compression. The score runs −100…+100 and drives:

- the Rise/Fall side, refused when the components disagree;
- the Touch direction and the manual Touch plan (side, barrier distance from
  ATR); the autopilot re-plans the barrier and expiry in `touch.js`;
- a separate digit read: the last-digit frequency of the recent tape, tested
  against each contract's base rate with a binomial z-score.

PULSE is a filter, not a forecast. The desk shows the measured hit rate next to
the live payout and the resulting expected value; nothing is guaranteed.

## Run

```bash
npm install
npm run dev       # http://localhost:3000 (PORT=12000 in the sandbox)
npm test          # node --test tests/*.test.mjs
npm run build
```

Market data needs no login. Placing any contract needs a Deriv session (OAuth or
an API token with Read + Trade scope).

## Design

Deep-space glass, neon reserved for live state: mint for up, rose for down, cyan
for over, violet for under. The chart is 15-tick candles with EMA 9/21, a
draggable Touch barrier and a digit rail showing the last 42 digits and a
10-bin frequency histogram.
