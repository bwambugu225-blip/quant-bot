import React from 'react';
import { usePayout } from '../lib/usePayout.js';
import { useProposal } from '../lib/useProposal.js';
import { CURRENCY, DEFAULT_STAKE, money, venueMin, convert } from '../lib/format.js';
import { decimalsFor, modesFor, multiplierPresets, touchPresets, symbolInfo } from '../lib/symbols.js';
import AiAutoPanel from './AiAutoPanel.jsx';

// One-click execution sitting over the full-screen chart. It uses the same
// barrier, stake and mode as the desk; the only difference is that the trader
// does not have to leave the chart.
export default function QuickTrade({
  auth, onLogin, onTrade, onMultiplier = () => {}, client, symbol, price,
  accountCurrency = CURRENCY, displayCurrency = CURRENCY,
  barrier, stakeQuote = DEFAULT_STAKE, mode = 'touch', onMode, onExit,
  multiplier = 100, onMultiplierChange = () => {},
  duration: durationProp = null, unit: unitProp = null, onDurationChange = () => {},
  aiAuto = null, aiPlan = null, aiTrades = 0,
  onAiAutoToggle = () => {}, onAiConfidence = () => {}, onAiDistance = () => {}, onAiReset = () => {},
  hasGroqKey = false, aiProvider = 'local', onOpenAi = () => {},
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
    if (barrier == null || !Number.isFinite(price)) return;
    onTrade?.({ side, barrier, stake, duration, unit });
  };
  const placeMultiplier = side => {
    if (!auth) { onLogin?.(); return; }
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
        hasKey={hasGroqKey}
        aiProvider={aiProvider}
        onToggle={onAiAutoToggle}
        onConfidence={onAiConfidence}
        onDistance={onAiDistance}
        onReset={onAiReset}
        onOpenAi={onOpenAi}
      />

      {activeMode === 'touch' ? (
        <>
          <div className="quick-trade__row">
            {expiries.map(([d, u, label]) => (
              <button key={label} type="button" className={`chip${duration === d && unit === u ? ' is-on' : ''}`} onClick={() => onDurationChange(d, u)}>{label}</button>
            ))}
          </div>
          <div className="quick-trade__run">
            <button className="quick-btn quick-btn--touch" type="button" onClick={() => place('touch')} disabled={barrier == null || touchPayout === null}>
              <span>TOUCH</span>
              <b>{payoutText(touchPayout)}</b>
              <i>{touchPayout != null && pctOf(touchPayout) != null ? `${pctOf(touchPayout) >= 0 ? '+' : ''}${pctOf(touchPayout).toFixed(0)}%` : ''}</i>
            </button>
            <button className="quick-btn quick-btn--no" type="button" onClick={() => place('no_touch')} disabled={barrier == null || noTouchPayout === null}>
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
          <div className="quick-trade__run">
            <button className="quick-btn quick-btn--up" type="button" onClick={() => placeMultiplier('up')} disabled={longQuote.status === 'error'}>
              <span>LONG</span>
              <b>{quoteText(longQuote)}</b>
              <i>x{multiplier}</i>
            </button>
            <button className="quick-btn quick-btn--down" type="button" onClick={() => placeMultiplier('down')} disabled={shortQuote.status === 'error'}>
              <span>SHORT</span>
              <b>{quoteText(shortQuote)}</b>
              <i>x{multiplier}</i>
            </button>
          </div>
        </>
      )}

      <div className="quick-trade__foot">
        {activeMode === 'touch'
          ? `${barrier != null ? `barrier ${Number(barrier).toFixed(pip)}` : 'no barrier'} · stake ${money(stake, quoteCurrency, displayCurrency)}`
          : `stake ${money(stake, quoteCurrency, displayCurrency)} · leverage x${multiplier}`}
        {!auth && <b> · log in to place</b>}
      </div>
    </div>
  );
}
