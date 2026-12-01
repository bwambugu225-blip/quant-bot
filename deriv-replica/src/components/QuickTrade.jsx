import React from 'react';
import { usePayout } from '../lib/usePayout.js';
import { useProposal } from '../lib/useProposal.js';
import { CURRENCY, DEFAULT_STAKE, money, venueMin, convert } from '../lib/format.js';
import { decimalsFor, modesFor, multiplierPresets, touchPresets, symbolInfo } from '../lib/symbols.js';
import { PENDING_TYPES, pendingSpec, pendingTriggerPrice, validatePendingOrder } from '../lib/pendingOrders.js';
import AiAutoPanel from './AiAutoPanel.jsx';

// One-click execution sitting over the full-screen chart. It uses the same
// barrier, stake and mode as the desk; the only difference is that the trader
// does not have to leave the chart.
export default function QuickTrade({
  auth, ready = true, onLogin, onTrade, onMultiplier = () => {}, client, symbol, price,
  accountCurrency = CURRENCY, displayCurrency = CURRENCY,
  barrier, stakeQuote = DEFAULT_STAKE, mode = 'touch', onMode, onExit,
  multiplier = 100, onMultiplierChange = () => {},
  pendingOrders = [], onPending = () => ({}), onCancelPending = () => {},
  duration: durationProp = null, unit: unitProp = null, onDurationChange = () => {},
  aiAuto = null, aiPlan = null, aiTrades = 0,
  onAiAutoToggle = () => {}, onAiConfidence = () => {}, onAiDistance = () => {}, onAiReset = () => {},
  aiProvider = 'local',
}) {
  const pip = decimalsFor(symbol);
  const availableModes = modesFor(symbol);
  const activeMode = availableModes.includes(mode) ? mode : availableModes[0];
  const quoteCurrency = auth ? (accountCurrency || 'USD') : 'USD';
  const stake = Math.max(Number(stakeQuote) || DEFAULT_STAKE, venueMin(quoteCurrency, activeMode, symbolInfo(symbol).group));
  const quoteStake = +convert(stake, quoteCurrency, 'USD').toFixed(2);
  const expiries = React.useMemo(() => touchPresets(symbol), [symbol]);
  const duration = durationProp ?? touchPresets(symbol)[0][0];
  const unit = unitProp ?? touchPresets(symbol)[0][1];
  const setDuration = d => onDurationChange(d, unit);
  const setUnit = u => onDurationChange(duration, u);
  const setMultiplier = v => onMultiplierChange(v);
  const multPresets = React.useMemo(() => multiplierPresets(symbol), [symbol]);
  const [orderType, setOrderType] = React.useState('market');
  const [pendingTrigger, setPendingTrigger] = React.useState(null);
  const [pendingPct, setPendingPct] = React.useState(0.25);
  const [pendingErr, setPendingErr] = React.useState(null);
  const pendingType = pendingSpec(orderType);
  const isPending = orderType !== 'market';

  const seedKey = React.useRef('');
  React.useEffect(() => {
    if (orderType === 'market' || !Number.isFinite(price)) return;
    const key = `${orderType}|${symbol}|${pendingPct}`;
    if (seedKey.current === key) return;
    seedKey.current = key;
    setPendingTrigger(pendingTriggerPrice(orderType, price, pendingPct, decimalsFor(symbol)));
    setPendingErr(null);
  }, [orderType, symbol, price, pendingPct]);

  const applyPendingPct = p => {
    setPendingPct(p);
    setPendingErr(null);
    if (Number.isFinite(price)) setPendingTrigger(pendingTriggerPrice(orderType, price, p, decimalsFor(symbol)));
  };

  const armPending = () => {
    if (!auth) { onLogin?.(); return; }
    const check = validatePendingOrder({ type: orderType, trigger: pendingTrigger, price, pip: decimalsFor(symbol) });
    if (!check.ok) { setPendingErr(check.reason); return; }
    setPendingErr(null);
    const res = onPending({ type: orderType, trigger: check.trigger, stake, multiplier });
    if (res && res.ok === false) setPendingErr(res.reason || 'Could not arm the order.');
  };

  React.useEffect(() => {
    if (!multPresets.includes(multiplier)) setMultiplier(multPresets[0]);
  }, [multPresets, multiplier]);
  React.useEffect(() => {
    if (!availableModes.includes(mode)) onMode?.(availableModes[0]);
    const first = touchPresets(symbol)[0];
    onDurationChange(first[0], first[1]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, mode]);

  const touchBase = {
    underlying_symbol: symbol,
    amount: quoteStake,
    basis: 'stake',
    currency: 'USD',
    duration,
    duration_unit: unit,
    barrier: barrier != null ? String(barrier) : undefined,
  };
  const touchDeps = [client, symbol, stake, duration, unit, quoteCurrency, barrier, activeMode];
  const touchPayout = usePayout(client, activeMode === 'touch' && barrier != null ? { ...touchBase, contract_type: 'ONETOUCH' } : null, touchDeps);
  const noTouchPayout = usePayout(client, activeMode === 'touch' && barrier != null ? { ...touchBase, contract_type: 'NOTOUCH' } : null, touchDeps);

  const multBase = {
    underlying_symbol: symbol,
    amount: quoteStake,
    basis: 'stake',
    currency: 'USD',
    multiplier: String(multiplier),
  };
  const multDeps = [client, symbol, stake, quoteCurrency, multiplier, activeMode];
  const longQuote = useProposal(client, activeMode === 'multiplier' ? { ...multBase, contract_type: 'MULTUP' } : null, multDeps);
  const shortQuote = useProposal(client, activeMode === 'multiplier' ? { ...multBase, contract_type: 'MULTDOWN' } : null, multDeps);

  const payoutText = p => (p === undefined ? 'Quoting…' : p == null ? 'No quote' : money(p, 'USD', displayCurrency));
  const quoteText = q => {
    if (q.status === 'quoting') return 'Quoting…';
    if (q.status !== 'ok') return 'Unavailable';
    return `comm. ${money(q.proposal?.commission || 0, 'USD', displayCurrency)}`;
  };
  const pctOf = p => (p == null || quoteStake <= 0 ? null : (p / quoteStake - 1) * 100);

  const place = side => {
    if (!auth) { onLogin?.(); return; }
    if (!ready || barrier == null || !Number.isFinite(price)) return;
    onTrade?.({ side, barrier, stake, duration, unit });
  };
  const placeMultiplier = side => {
    if (!auth) { onLogin?.(); return; }
    if (!ready) return;
    onMultiplier({ side, stake, multiplier, kind: 'multiplier' });
  };

  return (
    <div className="quick-trade" role="region" aria-label="One click trading">
      <div className="quick-trade__head">
        <span>ONE-CLICK <b>{activeMode === 'multiplier' ? 'MULTIPLIERS' : 'TOUCH / NO TOUCH'}</b></span>
        <span className="quick-trade__sym">{symbol} · {Number.isFinite(price) ? Number(price).toFixed(pip) : '—'}</span>
        <button type="button" onClick={onExit} title="Exit full screen">EXIT ⤡</button>
      </div>

      <div className="quick-trade__modes">
        {availableModes.length > 1 && (
          <>
            <button type="button" className={`chip${activeMode === 'touch' ? ' is-on' : ''}`} onClick={() => onMode?.('touch')}>Touch</button>
            <button type="button" className={`chip${activeMode === 'multiplier' ? ' is-on' : ''}`} onClick={() => onMode?.('multiplier')}>Multipliers</button>
          </>
        )}
        <span>{activeMode === 'multiplier' ? 'no expiry' : `${duration}${unit}`}</span>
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

      {activeMode === 'touch' ? (
        <>
          <div className="quick-trade__row">
            {expiries.map(([d, u, label]) => (
              <button key={label} type="button" className={`chip${duration === d && unit === u ? ' is-on' : ''}`} onClick={() => onDurationChange(d, u)}>{label}</button>
            ))}
          </div>
          <div className="quick-trade__run">
            <button className="quick-btn quick-btn--touch" type="button" onClick={() => place('touch')} disabled={(auth && !ready) || barrier == null}>
              <span>TOUCH</span>
              <b>{payoutText(touchPayout)}</b>
              <i>{touchPayout != null && pctOf(touchPayout) != null ? `${pctOf(touchPayout) >= 0 ? '+' : ''}${pctOf(touchPayout).toFixed(0)}%` : ''}</i>
            </button>
            <button className="quick-btn quick-btn--no" type="button" onClick={() => place('no_touch')} disabled={(auth && !ready) || barrier == null}>
              <span>NO TOUCH</span>
              <b>{payoutText(noTouchPayout)}</b>
              <i>{noTouchPayout != null && pctOf(noTouchPayout) != null ? `${pctOf(noTouchPayout) >= 0 ? '+' : ''}${pctOf(noTouchPayout).toFixed(0)}%` : ''}</i>
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="quick-trade__row">
            {multPresets.map(v => (
              <button key={v} type="button" className={`chip${multiplier === v ? ' is-on' : ''}`} onClick={() => setMultiplier(v)}>x{v}</button>
            ))}
          </div>
          <div className="quick-trade__row">
            <button type="button" className={`chip${orderType === 'market' ? ' is-on' : ''}`} onClick={() => setOrderType('market')}>Market</button>
            {PENDING_TYPES.map(t => (
              <button key={t.id} type="button" className={`chip${orderType === t.id ? ' is-on' : ''}`} onClick={() => setOrderType(t.id)}>{t.label}</button>
            ))}
          </div>
          {isPending && pendingType ? (
            <>
              <div className="quick-trade__row">
                {[0.1, 0.25, 0.5, 1, 2].map(p => (
                  <button key={p} type="button" className={`chip${pendingPct === p ? ' is-on' : ''}`} onClick={() => applyPendingPct(p)}>{p}%</button>
                ))}
              </div>
              <div className="quick-trade__run" style={{ gridTemplateColumns: '1fr' }}>
                <button
                  type="button"
                  className={`quick-btn ${pendingType.side === 'up' ? 'quick-btn--up' : 'quick-btn--down'}`}
                  onClick={armPending}
                  disabled={(auth && !ready) || pendingTrigger == null}
                >
                  <span>{pendingType.label.toUpperCase()}</span>
                  <b>{pendingTrigger != null ? `@ ${Number(pendingTrigger).toFixed(pip)}` : 'SET TRIGGER'}</b>
                  <i>{pendingType.side === 'up' ? 'LONG' : 'SHORT'}</i>
                </button>
              </div>
              {pendingErr && <div className="chat__error">{pendingErr}</div>}
            </>
          ) : (
            <div className="quick-trade__run">
              <button className="quick-btn quick-btn--up" type="button" onClick={() => placeMultiplier('up')} disabled={auth && !ready}>
                <span>LONG</span>
                <b>{quoteText(longQuote)}</b>
                <i>x{multiplier}</i>
              </button>
              <button className="quick-btn quick-btn--down" type="button" onClick={() => placeMultiplier('down')} disabled={auth && !ready}>
                <span>SHORT</span>
                <b>{quoteText(shortQuote)}</b>
                <i>x{multiplier}</i>
              </button>
            </div>
          )}
        </>
      )}

      <div className="quick-trade__foot">
        {activeMode === 'touch'
          ? `${barrier != null ? `barrier ${Number(barrier).toFixed(pip)}` : 'no barrier'} · stake ${money(stake, quoteCurrency, displayCurrency)}`
          : `stake ${money(stake, quoteCurrency, displayCurrency)} · leverage x${multiplier}`}
        {pendingOrders.length > 0 ? ` · ${pendingOrders.length} pending` : ''}
        {!auth ? <b> · log in to place</b> : !ready ? <b> · connecting…</b> : null}
      </div>
    </div>
  );
}
