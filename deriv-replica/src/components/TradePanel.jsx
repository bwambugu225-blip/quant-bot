import React from 'react';
import { TOUCH_UNITS, TRADE_MODES, barrierFromPercent, percentFromBarrier } from '../lib/contracts.js';
import { PENDING_TYPES, pendingPercent, pendingSpec, pendingTriggerPrice, validatePendingOrder } from '../lib/pendingOrders.js';
import {
  CURRENCY, DEFAULT_STAKE, stakeLabel, convert, roundMoney, money, addComma, venueMin,
} from '../lib/format.js';
import { decimalsFor, barrierDecimals, defaultTouchPct, modesFor, multiplierPresets, touchPresets, symbolInfo } from '../lib/symbols.js';
import { useProposal } from '../lib/useProposal.js';
import { usePayout } from '../lib/usePayout.js';
import AiAutoPanel from './AiAutoPanel.jsx';

// Manual trade desk: Touch / No Touch and Multipliers.
//
// Touch sets a barrier as a percentage away from spot (or picked straight off
// the chart) and places ONETOUCH / NOTOUCH at that barrier. Multipliers choose a
// leverage ladder and place MULTUP / MULTDOWN with no expiry. Both families are
// quoted live from the public proposal gateway before the trader commits.
const PCT_PRESETS = [0.1, 0.25, 0.5, 1, 2];
const STAKE_PRESETS = [0.35, 0.5, 1, 5];

export default function TradePanel({
  auth, ready = true, onLogin, onTrade, client, symbol, price,
  accountCurrency = CURRENCY, displayCurrency = CURRENCY,
  barrier, setBarrier, pickBarrier, setPickBarrier,
  positions = [], reports = [], pnl = 0, wins = 0, losses = 0,
  stakeQuote: initialStake = DEFAULT_STAKE, onStakeChange, locked = false, onLock = () => {},
  mode = 'touch', onMode, onMultiplier = () => {}, onClose = () => {},
  multiplier = 100, onMultiplierChange = () => {},
  pendingOrders = [], onPending = () => ({}), onCancelPending = () => {},
  duration: durationProp = null, unit: unitProp = null, onDurationChange = () => {},
  positionBox = null, onClearPositionBox = () => {},
  aiAuto = null, aiPlan = null, aiTrades = 0,
  onAiAutoToggle = () => {}, onAiConfidence = () => {}, onAiDistance = () => {}, onAiReset = () => {},
  aiProvider = 'local', setup = null,
}) {
  const pip = decimalsFor(symbol);
  const barrierPip = barrierDecimals(symbol);
  const availableModes = modesFor(symbol);
  const activeMode = availableModes.includes(mode) ? mode : availableModes[0];
  // Previews are priced in USD: the public gateway rejects KES. The placed order
  // still uses the account currency, and the switcher only changes display.
  const quoteCurrency = auth ? (accountCurrency || 'USD') : 'USD';
  const [direction, setDirection] = React.useState('above');
  const [pct, setPct] = React.useState(() => defaultTouchPct(symbol));
  const durationPresets = React.useMemo(() => touchPresets(symbol), [symbol]);
  const duration = durationProp ?? touchPresets(symbol)[0][0];
  const unit = unitProp ?? touchPresets(symbol)[0][1];
  const setDuration = d => onDurationChange(d, unit);
  const setUnit = u => onDurationChange(duration, u);
  const setMultiplier = v => onMultiplierChange(v);
  const [stakeQuote, setStakeQuoteState] = React.useState(() => Number(initialStake) || DEFAULT_STAKE);
  const [busy, setBusy] = React.useState(false);
  const [orderType, setOrderType] = React.useState('market');
  const [pendingTrigger, setPendingTrigger] = React.useState(null);
  const [pendingPct, setPendingPct] = React.useState(0.25);
  const [pendingErr, setPendingErr] = React.useState(null);
  const isPending = orderType !== 'market';
  const pendingType = pendingSpec(orderType);

  const seedKey = React.useRef('');
  React.useEffect(() => {
    if (orderType === 'market' || !Number.isFinite(price)) return;
    const key = `${orderType}|${symbol}|${pendingPct}`;
    if (seedKey.current === key) return;
    seedKey.current = key;
    setPendingTrigger(pendingTriggerPrice(orderType, price, pendingPct, pip));
    setPendingErr(null);
  }, [orderType, symbol, price, pendingPct, pip]);

  const applyPendingPct = p => {
    setPendingPct(p);
    setPendingErr(null);
    if (Number.isFinite(price)) setPendingTrigger(pendingTriggerPrice(orderType, price, p, pip));
  };

  const armPending = () => {
    if (!auth) { onLogin(); return; }
    const check = validatePendingOrder({ type: orderType, trigger: pendingTrigger, price, pip });
    if (!check.ok) { setPendingErr(check.reason); return; }
    setPendingErr(null);
    setBusy(true);
    const res = onPending({ type: orderType, trigger: check.trigger, stake, multiplier });
    if (res && res.ok === false) setPendingErr(res.reason || 'Could not arm the order.');
    setTimeout(() => setBusy(false), 500);
  };

  const multPresets = React.useMemo(() => multiplierPresets(symbol), [symbol]);
  React.useEffect(() => {
    if (!multPresets.includes(multiplier)) setMultiplier(multPresets[0]);
  }, [multPresets, multiplier]);

  React.useEffect(() => {
    if (!availableModes.includes(mode)) onMode?.(availableModes[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, mode]);

  React.useEffect(() => {
    const first = touchPresets(symbol)[0];
    onDurationChange(first[0], first[1]);
    setPct(defaultTouchPct(symbol));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);

  const stake = stakeQuote;
  const quoteStake = +convert(stakeQuote, quoteCurrency, 'USD').toFixed(2);
  const minQuote = venueMin(quoteCurrency, activeMode, symbolInfo(symbol).group);
  const stakeShown = roundMoney(convert(stakeQuote, quoteCurrency, displayCurrency), displayCurrency);
  const minShown = roundMoney(convert(minQuote, quoteCurrency, displayCurrency), displayCurrency);
  const applyStake = q => { const next = Math.max(minQuote, Number(q) || minQuote); setStakeQuoteState(next); onStakeChange?.(next); };
  const setStakeFromDisplay = v => applyStake(Math.max(minQuote, roundMoney(convert(+v || 0, displayCurrency, quoteCurrency), quoteCurrency)));
  React.useEffect(() => { setStakeQuoteState(Number(initialStake) || DEFAULT_STAKE); }, [initialStake]);
  const stakePreset = v => (quoteCurrency === 'KES' ? roundMoney(convert(v, 'USD', 'KES'), 'KES') : v);

  // A quote amount belongs to the account currency. Convert it when the session
  // restores a different account, and never leave it below the venue minimum.
  const quoteRef = React.useRef(quoteCurrency);
  React.useEffect(() => {
    const prev = quoteRef.current;
    if (prev !== quoteCurrency) {
      quoteRef.current = quoteCurrency;
      applyStake(Math.max(roundMoney(convert(stakeQuote, prev, quoteCurrency), quoteCurrency), minQuote));
    } else if (stakeQuote < minQuote - 1e-9) {
      applyStake(minQuote);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteCurrency, minQuote]);

  // Seed the barrier against the first real price for this market.
  React.useEffect(() => {
    if (barrier == null) onLock(false);
    if (barrier == null && Number.isFinite(price)) {
      selfSet.current = true;
      setBarrier(barrierFromPercent(price, direction, pct, barrierPip));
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
    if (Number.isFinite(price)) setBarrier(barrierFromPercent(price, nextDir, nextPct, barrierPip));
  };

  const livePct = price != null && barrier != null ? percentFromBarrier(price, barrier) : null;
  const effectiveDir = barrier != null && price != null ? (barrier >= price ? 'above' : 'below') : direction;

  const base = {
    underlying_symbol: symbol,
    amount: quoteStake,
    basis: 'stake',
    currency: 'USD',
    duration,
    duration_unit: unit,
    barrier: barrier != null ? String(barrier) : undefined,
  };
  const deps = [client, symbol, stakeQuote, duration, unit, quoteCurrency, barrier, activeMode];
  const touchActive = activeMode === 'touch';
  const touchPayout = usePayout(client, touchActive && barrier != null ? { ...base, contract_type: 'ONETOUCH' } : null, deps);
  const noTouchPayout = usePayout(client, touchActive && barrier != null ? { ...base, contract_type: 'NOTOUCH' } : null, deps);

  const multBase = {
    underlying_symbol: symbol,
    amount: quoteStake,
    basis: 'stake',
    currency: 'USD',
    multiplier: String(multiplier),
  };
  const multDeps = [client, symbol, stakeQuote, quoteCurrency, multiplier, activeMode];
  const longQuote = useProposal(client, activeMode === 'multiplier' ? { ...multBase, contract_type: 'MULTUP' } : null, multDeps);
  const shortQuote = useProposal(client, activeMode === 'multiplier' ? { ...multBase, contract_type: 'MULTDOWN' } : null, multDeps);

  const place = side => {
    if (!auth) { onLogin(); return; }
    if (!ready || barrier == null || !Number.isFinite(price)) return;
    setBusy(true);
    onTrade({ side, barrier, stake, duration, unit });
    setTimeout(() => setBusy(false), 700);
  };

  const placeMultiplier = side => {
    if (!auth) { onLogin(); return; }
    if (!ready) return;
    setBusy(true);
    onMultiplier({ side, stake, multiplier, kind: 'multiplier' });
    setTimeout(() => setBusy(false), 700);
  };

  const fmtPx = v => (v == null || !Number.isFinite(+v) ? '—' : Number(v).toFixed(pip));
  const pctOf = v => (v == null || quoteStake <= 0 ? null : (v / quoteStake - 1) * 100);
  const payoutText = p => (p === undefined ? 'Quoting…' : p == null ? 'No quote' : money(p, 'USD', displayCurrency));
  const quoteText = q => {
    if (q.status === 'quoting') return 'Quoting…';
    if (q.status !== 'ok') return 'Unavailable';
    return `comm. ${money(q.proposal?.commission || 0, 'USD', displayCurrency)}`;
  };
  const stopOutText = q => {
    const v = Number(q.proposal?.limit_order?.stop_out?.value);
    return Number.isFinite(v) ? `stop-out ${fmtPx(v)}` : '';
  };
  const contractLabel = ct => {
    const s = String(ct || '');
    if (s === 'MULTUP') return 'LONG';
    if (s === 'MULTDOWN') return 'SHORT';
    if (s.includes('NO TOUCH') || s === 'NOTOUCH') return 'NO TOUCH';
    return 'TOUCH';
  };

  return (
    <div className="trade">
      <>
      <div className="quote">
        <div className="quote__k">Spot</div>
        <div className="quote__v">{fmtPx(price)}</div>
        <div className="quote__meta">
          {activeMode === 'multiplier'
            ? 'no expiry · close at market'
            : livePct != null
              ? <>barrier <b>{fmtPx(barrier)}</b> · {livePct.toFixed(2)}% {effectiveDir}{locked && <span className="lock-badge">LOCKED</span>}</>
              : 'waiting for the feed'}
        </div>
      </div>

      <div className="seg seg--wide trade-mode">
        {TRADE_MODES.map(m => (
          <button
            key={m.id}
            className={activeMode === m.id ? 'is-active' : ''}
            onClick={() => onMode?.(m.id)}
            disabled={!availableModes.includes(m.id)}
            title={availableModes.includes(m.id) ? m.label : `Not offered on ${symbolInfo(symbol).name}`}
            type="button"
          >{m.label}</button>
        ))}
      </div>

      <AiAutoPanel
        enabled={!!aiAuto?.enabled}
        plan={aiPlan}
        confidence={aiAuto?.minConfidence ?? 72}
        distance={aiAuto?.distancePct ?? null}
        trades={aiTrades}
        maxTrades={aiAuto?.maxTrades ?? 3}
        aiProvider={aiProvider}
        onToggle={onAiAutoToggle}
        onConfidence={onAiConfidence}
        onDistance={onAiDistance}
        onReset={onAiReset}
      />

      {setup && setup.strategy && setup.strategy.side !== 'wait' && activeMode === 'touch' && (
        <div className={`strat-pill is-${setup.bias === 'up' ? 'up' : 'down'}`}>
          <div className="strat-pill__head">
            <span>STRATEGY · {String(setup.regime || '').toUpperCase()}</span>
            <b>{setup.quality}%</b>
          </div>
          <div className="strat-pill__body">
            <span>{setup.strategy.reason}</span>
            {Number.isFinite(price) && setup.strategy.distancePct && (
              <button
                type="button"
                className="strat-pill__btn"
                onClick={() => applyDistance(setup.strategy.distancePct, setup.strategy.direction)}
              >
                Apply {setup.strategy.distancePct}%
              </button>
            )}
          </div>
        </div>
      )}

      {positionBox && (() => {
        const long = positionBox.side === 'long';
        const rr = Math.abs(positionBox.target - positionBox.entry) / Math.max(1e-9, Math.abs(positionBox.entry - positionBox.stop));
        return (
          <div className={`box-summary is-${positionBox.side}`}>
            <div className="box-summary__head">
              <b>{long ? 'LONG' : 'SHORT'} BOX</b>
              <span>R:R {rr.toFixed(1)}</span>
              <button type="button" onClick={onClearPositionBox} title="Remove position box">×</button>
            </div>
            <div className="box-summary__levels">
              <span>TP <b>{Number(positionBox.target).toFixed(pip)}</b></span>
              <span>ENTRY <b>{Number(positionBox.entry).toFixed(pip)}</b></span>
              <span>SL <b>{Number(positionBox.stop).toFixed(pip)}</b></span>
            </div>
          </div>
        );
      })()}

      {activeMode === 'touch' && (<>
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
          {durationPresets.map(([d, u, label]) => (
            <button
              key={label}
              className={`chip${duration === d && unit === u ? ' is-on' : ''}`}
              onClick={() => onDurationChange(d, u)}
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
      </>)}

      {activeMode === 'multiplier' && (
        <section className="panel-block">
          <div className="block-head">
            <span>Multiplier</span>
            <span className="block-head__hint">leverage · no expiry</span>
          </div>
          <div className="chip-row">
            {multPresets.map(v => (
              <button key={v} className={`chip${multiplier === v ? ' is-on' : ''}`} onClick={() => setMultiplier(v)} type="button">x{v}</button>
            ))}
          </div>
          <div className="trade__row">
            <label className="field">
              <span className="field__lbl">Leverage</span>
              <input type="number" min="1" step="1" value={multiplier} onChange={e => setMultiplier(Math.max(1, Math.round(+e.target.value || 1)))} />
            </label>
            <div className="mult-meta">
              <span>{quoteText(longQuote)}</span>
              <span>{stopOutText(longQuote)}</span>
            </div>
          </div>
        </section>
      )}

      {activeMode === 'multiplier' && (
        <section className="panel-block">
          <div className="block-head">
            <span>Execution</span>
            <span className="block-head__hint">market · stop · limit</span>
          </div>
          <div className="chip-row">
            <button className={`chip${orderType === 'market' ? ' is-on' : ''}`} onClick={() => setOrderType('market')} type="button">Market</button>
            {PENDING_TYPES.map(t => (
              <button key={t.id} className={`chip${orderType === t.id ? ' is-on' : ''}`} onClick={() => setOrderType(t.id)} type="button">{t.label}</button>
            ))}
          </div>
          {isPending && pendingType && (
            <>
              <div className="trade__row">
                <label className="field">
                  <span className="field__lbl">Trigger ({pendingType.dir})</span>
                  <input
                    type="number"
                    step={Math.pow(10, -pip)}
                    value={pendingTrigger ?? ''}
                    onChange={e => { setPendingTrigger(+e.target.value); setPendingErr(null); }}
                  />
                </label>
                <div className="mult-meta">
                  <span>{pendingTrigger != null && Number.isFinite(price) ? `${Math.abs(pendingPercent(orderType, price, pendingTrigger) || 0).toFixed(2)}% from spot` : 'set a trigger'}</span>
                  <span>{pendingType.side === 'up' ? 'LONG' : 'SHORT'} on cross</span>
                </div>
              </div>
              <div className="chip-row">
                {PCT_PRESETS.map(p => (
                  <button key={p} className={`chip${pendingPct === p ? ' is-on' : ''}`} onClick={() => applyPendingPct(p)} type="button">{p}%</button>
                ))}
              </div>
              <div className="trade__hint">{pendingType.desc}</div>
              {pendingErr && <div className="chat__error">{pendingErr}</div>}
            </>
          )}
        </section>
      )}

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
            if (q < minQuote - 1e-9) return null;
            const shown = roundMoney(convert(q, quoteCurrency, displayCurrency), displayCurrency);
            return (
              <button key={v} className={`chip${Math.abs(stakeShown - shown) < 0.02 ? ' is-on' : ''}`} onClick={() => applyStake(q)} type="button">
                {money(q, quoteCurrency, displayCurrency)}
              </button>
            );
          })}
        </div>
      </section>

      {activeMode === 'touch' ? (
        <div className="trade__btns">
          <button className="trade-btn trade-btn--touch" onClick={() => place('touch')} disabled={busy || (auth && !ready) || barrier == null} type="button">
            <span className="trade-btn__label">Touch</span>
            <span className="trade-btn__sub">{payoutText(touchPayout)}</span>
            <span className="trade-btn__pct">{touchPayout != null && pctOf(touchPayout) != null ? `${pctOf(touchPayout) >= 0 ? '+' : ''}${pctOf(touchPayout).toFixed(0)}%` : ''}</span>
          </button>
          <button className="trade-btn trade-btn--notouch" onClick={() => place('no_touch')} disabled={busy || (auth && !ready) || barrier == null} type="button">
            <span className="trade-btn__label">No Touch</span>
            <span className="trade-btn__sub">{payoutText(noTouchPayout)}</span>
            <span className="trade-btn__pct">{noTouchPayout != null && pctOf(noTouchPayout) != null ? `${pctOf(noTouchPayout) >= 0 ? '+' : ''}${pctOf(noTouchPayout).toFixed(0)}%` : ''}</span>
          </button>
        </div>
      ) : isPending && pendingType ? (
        <div className="trade__btns">
          <button
            className={`trade-btn trade-btn--pending ${pendingType.side === 'up' ? 'trade-btn--up' : 'trade-btn--down'}`}
            onClick={armPending}
            disabled={busy || (auth && !ready) || pendingTrigger == null}
            type="button"
          >
            <span className="trade-btn__label">Arm {pendingType.label}</span>
            <span className="trade-btn__sub">{pendingTrigger != null ? `@ ${fmtPx(pendingTrigger)}` : 'set trigger'}</span>
            <span className="trade-btn__pct">{pendingType.side === 'up' ? 'LONG' : 'SHORT'}</span>
          </button>
        </div>
      ) : (
        <div className="trade__btns">
          <button className="trade-btn trade-btn--up" onClick={() => placeMultiplier('up')} disabled={busy || (auth && !ready)} type="button">
            <span className="trade-btn__label">Long</span>
            <span className="trade-btn__sub">{quoteText(longQuote)}</span>
            <span className="trade-btn__pct">x{multiplier}</span>
          </button>
          <button className="trade-btn trade-btn--down" onClick={() => placeMultiplier('down')} disabled={busy || (auth && !ready)} type="button">
            <span className="trade-btn__label">Short</span>
            <span className="trade-btn__sub">{quoteText(shortQuote)}</span>
            <span className="trade-btn__pct">x{multiplier}</span>
          </button>
        </div>
      )}

      <p className="trade__desc">
        {activeMode === 'touch'
          ? 'Touch wins if the price reaches the barrier before expiry. No Touch wins if it never does. Both sides are quoted live before you commit.'
          : 'Market orders fill now. Stop and limit entries wait for the trigger price, then place the same MULTUP / MULTDOWN at market. Commission and stop-out are quoted live.'}
      </p>
      {!auth ? (
        <button className="btn btn--primary trade__login" onClick={onLogin} type="button">
          Log in to place trades
        </button>
      ) : !ready ? (
        <button className="btn trade__login" disabled type="button">
          Connecting to the trading socket…
        </button>
      ) : null}

      <div className="trade__hint">
        {activeMode === 'touch'
          ? `Payout quoted for ${addComma(stakeShown, 2)} ${displayCurrency}. “No quote” means the venue offers no return at this distance. Drag the barrier on the chart to lock a target.`
          : `Stake ${addComma(stakeShown, 2)} ${displayCurrency} at x${multiplier}. Long profits when price rises; Short profits when it falls. A stop-out closes the position automatically.`}
      </div>
      </>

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
        ) : positions.slice(0, 6).map(p => {
          const label = contractLabel(p.contractType);
          const sideClass = label === 'NO TOUCH' ? 'is-no' : label === 'SHORT' ? 'is-down' : 'is-touch';
          return (
            <div className={`pos${p.kind === 'multiplier' ? ' pos--mult' : ''}`} key={p.id}>
              <span className={`pos__side ${sideClass}`}>{label}</span>
              <span className="pos__sym">{p.symbol}</span>
              <span className="pos__stake">{money(p.stake, accountCurrency, displayCurrency)}</span>
              <span className={`pos__pnl ${p.profit > 0 ? 'is-up' : p.profit < 0 ? 'is-down' : ''}`}>
                {p.profit >= 0 ? '+' : ''}{money(p.profit || 0, accountCurrency, displayCurrency)}
              </span>
              {p.kind === 'multiplier' && (
                <button className="pos__close" onClick={() => onClose(p.id)} title="Close at market" aria-label={`Close ${p.symbol} position`} type="button">×</button>
              )}
            </div>
          );
        })}
      </section>

      {pendingOrders.length > 0 && (
        <section className="stack">
          <div className="stack__head"><span>Pending</span><b>{pendingOrders.length}</b></div>
          {pendingOrders.map(o => {
            const spec = pendingSpec(o.type);
            return (
              <div className="pos" key={o.id}>
                <span className={`pos__side ${o.side === 'up' ? 'is-touch' : 'is-down'}`}>{spec?.label || o.type}</span>
                <span className="pos__sym">{o.symbol}</span>
                <span className="pos__stake">@ {Number(o.trigger).toFixed(decimalsFor(o.symbol))}</span>
                <span className="pos__pnl">{o.source === 'ai' ? 'AI' : ''}</span>
                <button className="pos__close" onClick={() => onCancelPending(o.id)} title="Cancel pending order" aria-label={`Cancel ${spec?.label || 'pending order'} on ${o.symbol}`} type="button">×</button>
              </div>
            );
          })}
        </section>
      )}

      {reports.length > 0 && (
        <section className="stack">
          <div className="stack__head"><span>Recent</span><b>{reports.length}</b></div>
          {reports.slice(0, 4).map((r, i) => (
            <div className="pos pos--closed" key={`${r.id || i}`}>
              <span className={`pos__dot ${r.won ? 'is-up' : 'is-down'}`} />
              <span className="pos__sym">{r.symbol || symbol}</span>
              <span className="pos__stake">{contractLabel(r.contractType)}</span>
              <span className={`pos__pnl ${r.won ? 'is-up' : 'is-down'}`}>{r.won ? '+' : '−'}{money(Math.abs(r.profit || 0), accountCurrency, displayCurrency)}</span>
            </div>
          ))}
        </section>
      )}

    </div>
  );
}
