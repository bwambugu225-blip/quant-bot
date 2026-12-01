import React from 'react';
import { TOUCH_UNITS, barrierFromPercent, percentFromBarrier } from '../lib/contracts.js';
import {
  CURRENCY, DEFAULT_STAKE, stakeLabel, convert, roundMoney, money, addComma, venueMin,
} from '../lib/format.js';
import { decimalsFor } from '../lib/symbols.js';
import { usePayout } from '../lib/usePayout.js';
import AutoDesk from './AutoDesk.jsx';

// Manual Touch / No Touch desk.
//
// The barrier is set as a percentage away from spot (or picked straight off the
// chart) and the two buttons place Touch or No Touch at that barrier. Deriv
// rejects a barrier that sits too close to the current price, so a percentage
// keeps the control in a range the venue will quote. Both payouts are quoted
// live from the public proposal gateway before the trader commits.
const PCT_PRESETS = [0.1, 0.25, 0.5, 1, 2];
const DEFAULT_PCT = 0.25;
const STAKE_PRESETS = [0.35, 1, 5, 10];
const DURATION_PRESETS = [
  [1, 'm', '1m'], [3, 'm', '3m'], [5, 'm', '5m'], [15, 'm', '15m'], [1, 'h', '1h'],
];

export default function TradePanel({
  auth, onLogin, onTrade, client, symbol, price,
  accountCurrency = CURRENCY, displayCurrency = CURRENCY,
  barrier, setBarrier, pickBarrier, setPickBarrier,
  positions = [], reports = [], pnl = 0, wins = 0, losses = 0,
  auto = null, onAuto = () => {}, locked = false, onLock = () => {},
}) {
  const pip = decimalsFor(symbol);
  // Before login there is no account to price against, so quote in USD. Once
  // authenticated the quote and the order use the account's own currency; the
  // switcher only changes how the numbers are displayed.
  const quoteCurrency = auth ? (accountCurrency || 'USD') : (auto?.currency || 'USD');
  const [direction, setDirection] = React.useState('above');
  const [pct, setPct] = React.useState(DEFAULT_PCT);
  const [duration, setDuration] = React.useState(5);
  const [unit, setUnit] = React.useState('m');
  const [stakeQuote, setStakeQuoteState] = React.useState(() => Number(auto?.stake) || DEFAULT_STAKE);
  const [busy, setBusy] = React.useState(false);
  const [tab, setTab] = React.useState('manual');

  const stake = stakeQuote;
  const minQuote = venueMin(quoteCurrency);
  const stakeShown = roundMoney(convert(stakeQuote, quoteCurrency, displayCurrency), displayCurrency);
  const minShown = roundMoney(convert(minQuote, quoteCurrency, displayCurrency), displayCurrency);
  // Manual and auto share one stake; a user change is mirrored into the bot
  // config so a reload keeps the size the trader last chose.
  const applyStake = q => { setStakeQuoteState(q); onAuto?.({ stake: q }); };
  const setStakeFromDisplay = v => applyStake(roundMoney(convert(+v || 0, displayCurrency, quoteCurrency), quoteCurrency));
  React.useEffect(() => {
    const q = Number(auto?.stake);
    if (!Number.isFinite(q) || q <= 0) return;
    if (Math.abs(q - stakeQuote) > 0.005) setStakeQuoteState(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteCurrency, auto?.stake]);
  const stakePreset = v => (quoteCurrency === 'KES' ? roundMoney(convert(v, 'USD', 'KES'), 'KES') : v);

  // The quote currency changes when the session restores a non-USD account.
  React.useEffect(() => {
    if (stakeQuote < minQuote - 1e-9) setStakeQuoteState(minQuote);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minQuote]);

  // Seed the barrier against the first real price for this market.
  React.useEffect(() => {
    if (barrier == null) onLock(false);
    if (barrier == null && Number.isFinite(price)) {
      selfSet.current = true;
      setBarrier(barrierFromPercent(price, direction, pct, pip));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, barrier == null, price != null]);

  // A barrier set from the chart, the AI play button or a picked price should
  // be reflected in the distance field. Only react when the barrier itself
  // changes, otherwise the field would chase the spot tick by tick.
  const lastBarrier = React.useRef(barrier);
  const selfSet = React.useRef(false);
  React.useEffect(() => {
    if (barrier === lastBarrier.current) return;
    lastBarrier.current = barrier;
    if (selfSet.current) { selfSet.current = false; return; }
    if (barrier == null) { onLock(false); return; }
    if (barrier != null && Number.isFinite(price)) {
      const p = percentFromBarrier(price, barrier);
      if (p != null && p > 0) setPct(+p.toFixed(3));
    }
  }, [barrier, price]);

  const applyDistance = (nextPct, nextDir = direction) => {
    selfSet.current = true;
    onLock(false);
    setPct(nextPct);
    setDirection(nextDir);
    if (Number.isFinite(price)) setBarrier(barrierFromPercent(price, nextDir, nextPct, pip));
  };

  const livePct = price != null && barrier != null ? percentFromBarrier(price, barrier) : null;
  const effectiveDir = barrier != null && price != null ? (barrier >= price ? 'above' : 'below') : direction;

  const base = {
    underlying_symbol: symbol,
    amount: +stake.toFixed(2),
    basis: 'stake',
    currency: quoteCurrency,
    duration,
    duration_unit: unit,
    barrier: barrier != null ? String(barrier) : undefined,
  };
  const deps = [client, symbol, stakeQuote, duration, unit, quoteCurrency, barrier];
  const touchPayout = usePayout(client, barrier != null ? { ...base, contract_type: 'ONETOUCH' } : null, deps);
  const noTouchPayout = usePayout(client, barrier != null ? { ...base, contract_type: 'NOTOUCH' } : null, deps);

  const place = side => {
    if (!auth) { onLogin(); return; }
    if (barrier == null || !Number.isFinite(price)) return;
    setBusy(true);
    onTrade({ side, barrier, stake, duration, unit });
    setTimeout(() => setBusy(false), 700);
  };

  const fmtPx = v => (v == null || !Number.isFinite(+v) ? '—' : Number(v).toFixed(pip));
  const pctOf = v => (v == null || stake <= 0 ? null : (v / stake - 1) * 100);
  const payoutText = p => (p === undefined ? 'Quoting…' : p == null ? 'No quote' : money(p, quoteCurrency, displayCurrency));

  return (
    <div className="trade">
      <div className="dock-tabs">
        <button className={tab === 'manual' ? 'is-on' : ''} onClick={() => setTab('manual')} type="button">Manual</button>
        <button className={tab === 'auto' ? 'is-on' : ''} onClick={() => setTab('auto')} type="button">
          AI Auto
          <span className={`dock-tabs__dot${auto?.enabled ? ' is-on' : ''}`} />
        </button>
      </div>

      {tab === 'manual' && (<>
      <div className="quote">
        <div className="quote__k">Spot</div>
        <div className="quote__v">{fmtPx(price)}</div>
        <div className="quote__meta">
          {livePct != null
            ? <>barrier <b>{fmtPx(barrier)}</b> · {livePct.toFixed(2)}% {effectiveDir}{locked && <span className="lock-badge">LOCKED</span>}</>
            : 'waiting for the feed'}
        </div>
      </div>

      <section className="panel-block">
        <div className="block-head">
          <span>Barrier</span>
          <span className="block-head__hint">distance from spot</span>
        </div>
        <div className="seg seg--wide">
          <button className={effectiveDir === 'above' ? 'is-active' : ''} onClick={() => applyDistance(pct, 'above')} type="button">Above</button>
          <button className={effectiveDir === 'below' ? 'is-active' : ''} onClick={() => applyDistance(pct, 'below')} type="button">Below</button>
        </div>
        <div className="pct-row">
          <label className="field field--pct">
            <span className="field__lbl">Distance</span>
            <div className="field__unit">
              <input type="number" min="0.05" step="0.05" value={pct} onChange={e => applyDistance(+e.target.value || 0.05)} />
              <span>%</span>
            </div>
          </label>
          <button
            className={`pick${pickBarrier ? ' is-on' : ''}`}
            onClick={() => setPickBarrier(!pickBarrier)}
            type="button"
          >
            <span className="pick__dot" />
            {pickBarrier ? 'Click chart' : 'Pick on chart'}
          </button>
        </div>
        <div className="chip-row">
          {PCT_PRESETS.map(p => (
            <button key={p} className={`chip${Math.abs(pct - p) < 1e-9 ? ' is-on' : ''}`} onClick={() => applyDistance(p, effectiveDir)} type="button">{p}%</button>
          ))}
        </div>
      </section>

      <section className="panel-block">
        <div className="block-head">
          <span>Expiry</span>
          <span className="block-head__hint">{duration}{unit} from now</span>
        </div>
        <div className="chip-row">
          {DURATION_PRESETS.map(([d, u, label]) => (
            <button
              key={label}
              className={`chip${duration === d && unit === u ? ' is-on' : ''}`}
              onClick={() => { setDuration(d); setUnit(u); }}
              type="button"
            >{label}</button>
          ))}
        </div>
        <div className="trade__row">
          <label className="field">
            <span className="field__lbl">Duration</span>
            <input type="number" min="1" value={duration} onChange={e => setDuration(+e.target.value || 1)} />
          </label>
          <label className="field">
            <span className="field__lbl">Unit</span>
            <select value={unit} onChange={e => setUnit(e.target.value)}>
              {TOUCH_UNITS.map(u => <option key={u.id} value={u.id}>{u.label}</option>)}
            </select>
          </label>
        </div>
      </section>

      <section className="panel-block">
        <div className="block-head">
          <span>{stakeLabel('Stake', displayCurrency)}</span>
          <span className="block-head__hint">venue minimum {money(minQuote, quoteCurrency, displayCurrency)}</span>
        </div>
        <div className="stake-row">
          <input className="stake-input" type="number" min={minShown} step="0.01" value={stakeShown} onChange={e => setStakeFromDisplay(e.target.value)} />
          <span className="stake-cur">{displayCurrency}</span>
        </div>
        <div className="chip-row">
          {STAKE_PRESETS.map(v => {
            const q = stakePreset(v);
            const shown = roundMoney(convert(q, quoteCurrency, displayCurrency), displayCurrency);
            return (
              <button key={v} className={`chip${Math.abs(stakeShown - shown) < 0.02 ? ' is-on' : ''}`} onClick={() => applyStake(q)} type="button">
                {money(q, quoteCurrency, displayCurrency)}
              </button>
            );
          })}
        </div>
      </section>

      <div className="trade__btns">
        <button className="trade-btn trade-btn--touch" onClick={() => place('touch')} disabled={busy || barrier == null || touchPayout === null} type="button">
          <span className="trade-btn__label">Touch</span>
          <span className="trade-btn__sub">{payoutText(touchPayout)}</span>
          <span className="trade-btn__pct">{touchPayout != null && pctOf(touchPayout) != null ? `${pctOf(touchPayout) >= 0 ? '+' : ''}${pctOf(touchPayout).toFixed(0)}%` : ''}</span>
        </button>
        <button className="trade-btn trade-btn--notouch" onClick={() => place('no_touch')} disabled={busy || barrier == null || noTouchPayout === null} type="button">
          <span className="trade-btn__label">No Touch</span>
          <span className="trade-btn__sub">{payoutText(noTouchPayout)}</span>
          <span className="trade-btn__pct">{noTouchPayout != null && pctOf(noTouchPayout) != null ? `${pctOf(noTouchPayout) >= 0 ? '+' : ''}${pctOf(noTouchPayout).toFixed(0)}%` : ''}</span>
        </button>
      </div>

      <p className="trade__desc">
        Touch wins if the price reaches the barrier before expiry. No Touch wins if it never does.
        Both sides are quoted live before you commit.
      </p>
      {!auth && (
        <button className="btn btn--primary trade__login" onClick={onLogin} type="button">
          Log in to place trades
        </button>
      )}

      <div className="trade__hint">
        Payout quoted for {addComma(stakeShown, 2)} {displayCurrency}. “No quote” means the venue offers no return at this distance. Drag the barrier on the chart to lock a target.
      </div>
      </>)}

      {tab === 'auto' && (
        <AutoDesk
          auto={auto || {}}
          auth={auth}
          onLogin={onLogin}
          onAuto={onAuto}
          accountCurrency={accountCurrency}
          displayCurrency={displayCurrency}
          symbol={symbol}
          price={price}
          setStakeQuote={applyStake}
          stakeShown={stakeShown}
          minShown={minShown}
        />
      )}

      <section className="stack">
        <div className="stack__head">
          <span>Open</span>
          <b>{positions.length}</b>
          <span className="stack__sep" />
          <span>Net</span>
          <b className={pnl > 0 ? 'is-up' : pnl < 0 ? 'is-down' : ''}>{pnl >= 0 ? '+' : ''}{money(pnl, accountCurrency, displayCurrency)}</b>
          <span className="stack__sep" />
          <span>W/L</span>
          <b>{wins}/{losses}</b>
        </div>
        {positions.length === 0 ? (
          <div className="stack__empty">Flat — no open contracts.</div>
        ) : positions.slice(0, 6).map(p => (
          <div className="pos" key={p.id}>
            <span className={`pos__side ${String(p.contractType).includes('NO') ? 'is-no' : 'is-touch'}`}>
              {String(p.contractType).includes('NO') ? 'NO TOUCH' : 'TOUCH'}
            </span>
            <span className="pos__sym">{p.symbol}</span>
            <span className="pos__stake">{money(p.stake, accountCurrency, displayCurrency)}</span>
            <span className={`pos__pnl ${p.profit > 0 ? 'is-up' : p.profit < 0 ? 'is-down' : ''}`}>
              {p.profit >= 0 ? '+' : ''}{money(p.profit || 0, accountCurrency, displayCurrency)}
            </span>
          </div>
        ))}
      </section>

      {reports.length > 0 && (
        <section className="stack">
          <div className="stack__head"><span>Recent</span><b>{reports.length}</b></div>
          {reports.slice(0, 4).map((r, i) => (
            <div className="pos pos--closed" key={`${r.id || i}`}>
              <span className={`pos__dot ${r.won ? 'is-up' : 'is-down'}`} />
              <span className="pos__sym">{r.symbol || symbol}</span>
              <span className="pos__stake">{String(r.contractType || 'TOUCH').replace('ONE', '')}</span>
              <span className={`pos__pnl ${r.won ? 'is-up' : 'is-down'}`}>{r.won ? '+' : '−'}{money(Math.abs(r.profit || 0), accountCurrency, displayCurrency)}</span>
            </div>
          ))}
        </section>
      )}

    </div>
  );
}
