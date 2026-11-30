import React from 'react';
import { TOUCH_SIDES, TOUCH_UNITS, barrierFromPercent, percentFromBarrier } from '../lib/contracts.js';
import {
  CURRENCY, DEFAULT_STAKE, stakeLabel, stakeInKes, stakeFromKes, minStakeKes, money, addComma,
} from '../lib/format.js';
import { decimalsFor } from '../lib/symbols.js';
import { usePayout } from '../lib/usePayout.js';

// Manual Touch / No Touch desk.
//
// The barrier is set as a percentage away from spot (or picked straight off the
// chart) and the two big buttons place Touch or No Touch at that barrier. Deriv
// rejects a barrier that sits too close to the current price, so a percentage
// keeps the control in a range the venue will quote. Both payouts are quoted
// live from the public proposal gateway before the trader commits.
const PCT_PRESETS = [0.1, 0.25, 0.5, 1, 2];
const DEFAULT_PCT = 0.25;

export default function TradePanel({
  auth, onLogin, onTrade, client, symbol, price, currency = CURRENCY,
  barrier, setBarrier, pickBarrier, setPickBarrier,
}) {
  const pip = decimalsFor(symbol);
  // Deriv does not quote synthetic-index proposals in KES, so the desk quotes
  // (and sizes) in the venue's pricing currency and presents the result in
  // shillings. For a USD/EUR account this is the account currency itself.
  const quoteCurrency = currency === 'KES' ? 'USD' : currency;
  const [direction, setDirection] = React.useState('above');
  const [pct, setPct] = React.useState(DEFAULT_PCT);
  const [duration, setDuration] = React.useState(5);
  const [unit, setUnit] = React.useState('m');
  const [stakeKes, setStakeKes] = React.useState(() => stakeInKes(DEFAULT_STAKE, quoteCurrency));
  const [busy, setBusy] = React.useState(false);

  const minKes = minStakeKes(quoteCurrency);
  const stake = stakeFromKes(stakeKes, quoteCurrency);

  // Seed the barrier against the first real price for this market.
  React.useEffect(() => {
    if (barrier == null && Number.isFinite(price)) setBarrier(barrierFromPercent(price, direction, pct, pip));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, barrier == null, price != null]);

  const applyDistance = (nextPct, nextDir = direction) => {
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
  const deps = [client, symbol, stakeKes, duration, unit, currency, barrier];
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
  const payoutText = p => (p === undefined ? 'Quoting…' : p == null ? 'No quote' : `Payout ${money(p, quoteCurrency)}`);

  return (
    <div className="trade">
      <div className="trade__head">
        <div className="trade__title">Touch / No Touch</div>
        <div className="trade__sym">{symbol}</div>
      </div>

      <div className="trade__spot">
        <span className="trade__spot-k">Spot</span>
        <span className="trade__spot-v">{fmtPx(price)}</span>
        {livePct != null && <span className="trade__spot-d">barrier {fmtPx(barrier)} · {livePct.toFixed(2)}%</span>}
      </div>

      <div className="trade__field">
        <div className="form__lbl">Barrier</div>
        <div className="trade__barrier">
          <div className="seg seg--tight">
            <button className={effectiveDir === 'above' ? 'is-active' : ''} onClick={() => applyDistance(pct, 'above')} type="button">Above</button>
            <button className={effectiveDir === 'below' ? 'is-active' : ''} onClick={() => applyDistance(pct, 'below')} type="button">Below</button>
          </div>
          <label className="field field--pts">
            <span className="field__lbl">Distance (%)</span>
            <input type="number" min="0.05" step="0.05" value={pct} onChange={e => applyDistance(+e.target.value || 0.05)} />
          </label>
          <button
            className={`btn btn--sm ${pickBarrier ? 'btn--primary' : 'btn--ghost'}`}
            onClick={() => setPickBarrier(!pickBarrier)}
            type="button"
            title="Click the chart to set the barrier"
          >
            {pickBarrier ? 'Click chart…' : 'Pick on chart'}
          </button>
        </div>
        <div className="trade__presets">
          {PCT_PRESETS.map(p => (
            <button key={p} className={`chip${Math.abs(pct - p) < 1e-9 ? ' is-on' : ''}`} onClick={() => applyDistance(p, effectiveDir)} type="button">{p}%</button>
          ))}
        </div>
        {barrier != null && (
          <div className="trade__barrier-v">
            <span>Level</span><b>{fmtPx(barrier)}</b>
          </div>
        )}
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
        <label className="field">
          <span className="field__lbl">{stakeLabel()}</span>
          <input type="number" min={minKes} step="0.01" value={stakeKes} onChange={e => setStakeKes(+e.target.value)} />
        </label>
      </div>

      <div className="trade__btns">
        <button className="trade-btn trade-btn--touch" onClick={() => place('touch')} disabled={busy || barrier == null} type="button">
          <span className="trade-btn__label">{TOUCH_SIDES[0].label}</span>
          <span className="trade-btn__sub">{payoutText(touchPayout)}</span>
          <span className="trade-btn__pct">{touchPayout != null && pctOf(touchPayout) != null ? `${pctOf(touchPayout) >= 0 ? '+' : ''}${pctOf(touchPayout).toFixed(0)}%` : ''}</span>
        </button>
        <button className="trade-btn trade-btn--notouch" onClick={() => place('no_touch')} disabled={busy || barrier == null} type="button">
          <span className="trade-btn__label">{TOUCH_SIDES[1].label}</span>
          <span className="trade-btn__sub">{payoutText(noTouchPayout)}</span>
          <span className="trade-btn__pct">{noTouchPayout != null && pctOf(noTouchPayout) != null ? `${pctOf(noTouchPayout) >= 0 ? '+' : ''}${pctOf(noTouchPayout).toFixed(0)}%` : ''}</span>
        </button>
      </div>

      <p className="trade__desc">
        {TOUCH_SIDES[0].desc} {TOUCH_SIDES[1].desc}
      </p>
      {!auth && (
        <button className="btn btn--primary trade__login" onClick={onLogin} type="button">
          Log in to place trades
        </button>
      )}
      <div className="trade__hint">
        Min stake {money(minKes, currency)} · payout quoted live for {addComma(stakeKes, 2)} {currency} ·
        “No quote” means the venue offers no return at this distance
      </div>
    </div>
  );
}
