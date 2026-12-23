import React from 'react';
import Modal from './Modal.jsx';
import Icon from './Icon.jsx';
import { fmtPrice } from '../format.js';
import { tfSeconds } from '../periods.js';
import { TOUCH_UNITS, barrierFromPercent, multiplierLimitFromPrices } from '../../lib/contracts.js';
import { planTouch, sigmaPerSecond, touchDurationAllowed, tickSecondsFor } from '../../lib/touch.js';
import { riseFallExpiry } from '../pro/risefall.js';
import { isVolatilitySymbol } from '../pro/multiplier.js';

const REGIME = { Expanding: 'expansion', Compressed: 'compression', Normal: 'normal' };

function money(value, currency = 'USD') {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${currency} ${n.toFixed(2)}`;
}

function rfOptions(contracts, symbol) {
  const w = contracts?.riseFall?.windows || {};
  const tick = Number(contracts?.riseFall?.tickSeconds) || tickSecondsFor(symbol);
  const out = [];
  if (w.tick) {
    const duration = Math.max(Math.max(1, Number(w.tick.minTicks) || 1), Math.min(5, Math.max(1, Number(w.tick.maxTicks) || 10)));
    out.push({ key: 'tick', duration, unit: 't', label: `${duration} ticks`, seconds: duration * tick });
  }
  if (w.intraday) {
    const seconds = Math.max(60, Number(w.intraday.minSeconds) || 900);
    const unit = seconds >= 3600 && seconds % 3600 === 0 ? 'h' : 'm';
    const duration = Math.max(1, Math.round(seconds / (unit === 'h' ? 3600 : 60)));
    out.push({ key: 'intraday', duration, unit, label: `${duration}${unit}`, seconds });
  }
  if (w.daily) out.push({ key: 'daily', duration: 1, unit: 'd', label: '1 day', seconds: 86400 });
  return out;
}

export default function BrokerModal({ open, onClose, broker, symbolInfo, contracts, lastPrice, decimals, timeframeId, analysis }) {
  const [tab, setTab] = React.useState('connect');
  const [token, setToken] = React.useState('');
  const [tradeMode, setTradeMode] = React.useState('touch');
  const [side, setSide] = React.useState('touch');
  const [direction, setDirection] = React.useState('above');
  const [barrierPct, setBarrierPct] = React.useState(0.5);
  const [stake, setStake] = React.useState(1);
  const [duration, setDuration] = React.useState(5);
  const [unit, setUnit] = React.useState('m');
  const [autoPlan, setAutoPlan] = React.useState(true);
  const [rfSide, setRfSide] = React.useState('rise');
  const [rfKey, setRfKey] = React.useState('auto');
  const [multSide, setMultSide] = React.useState('up');
  const [multiplier, setMultiplier] = React.useState(100);
  const [stopPct, setStopPct] = React.useState(1);
  const [targetPct, setTargetPct] = React.useState(2);
  const [allowReal, setAllowReal] = React.useState(false);
  const [quote, setQuote] = React.useState(null);
  const [quoting, setQuoting] = React.useState(false);
  const [quoteError, setQuoteError] = React.useState('');
  const [quoteNonce, setQuoteNonce] = React.useState(0);
  const [bounds, setBounds] = React.useState(null);
  const [notice, setNotice] = React.useState('');
  const [message, setMessage] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  const state = broker.state;
  const connected = !!state.auth;
  const currency = state.currency || 'USD';
  const real = state.accountType === 'real';
  const symbol = symbolInfo?.symbol;

  React.useEffect(() => {
    if (!open) return;
    setTab(connected ? 'trade' : 'connect');
  }, [open, connected]);

  React.useEffect(() => {
    if (!open || !broker?.broker?.subscribe) return undefined;
    return broker.broker.subscribe((_state, event) => {
      if (event === 'bought') setNotice('Order filled by venue.');
      else if (event === 'proposal-error' || event === 'buy-error') setNotice('');
    });
  }, [open, broker?.broker]);

  React.useEffect(() => {
    if (!open || !connected || !symbol || !broker.getTouchBounds) {
      setBounds(null);
      return undefined;
    }
    let cancelled = false;
    broker.getTouchBounds(symbol).then(b => { if (!cancelled) setBounds(b || null); }).catch(() => {});
    return () => { cancelled = true; };
  }, [open, connected, symbol, broker]);

  React.useEffect(() => {
    const list = contracts?.multipliers || [];
    if (list.length && !list.includes(multiplier)) setMultiplier(list[0]);
  }, [contracts, multiplier]);

  React.useEffect(() => {
    if (tradeMode === 'risefall' && contracts && !contracts.hasRiseFall) setTradeMode('touch');
    if (tradeMode === 'multiplier' && contracts && !contracts.hasMultiplier) setTradeMode('touch');
  }, [contracts, tradeMode]);

  const touchPlan = React.useMemo(() => {
    if (!autoPlan || !analysis || !(Number(lastPrice) > 0)) return null;
    const atr = analysis.snap?.atr;
    const atrPct = analysis.confluence?.volatility?.atrPct;
    const sigma = sigmaPerSecond({ atr, atrPct, price: Number(lastPrice), barSeconds: tfSeconds(timeframeId) });
    if (!(sigma > 0)) return null;
    return planTouch({
      side,
      price: Number(lastPrice),
      sigma,
      regime: REGIME[analysis.confluence?.volatility?.label] || 'normal',
      payout: side === 'touch' ? 1.6 : 1.3,
      minEdge: 0.04,
      minSeconds: bounds?.minSeconds,
      maxSeconds: bounds?.maxSeconds,
      rules: contracts || undefined,
    });
  }, [autoPlan, analysis, lastPrice, timeframeId, side, contracts, bounds]);

  const effectivePct = autoPlan && touchPlan?.pct ? touchPlan.pct : barrierPct;
  const effectiveDuration = autoPlan && touchPlan?.chosen ? touchPlan.chosen.duration : duration;
  const effectiveUnit = autoPlan && touchPlan?.chosen ? touchPlan.chosen.unit : unit;
  const barrierDecimals = Number.isInteger(contracts?.barrierDecimals) ? contracts.barrierDecimals : decimals;
  const barrier = barrierFromPercent(lastPrice, direction, effectivePct, barrierDecimals);
  const durationOk = !contracts || touchDurationAllowed(contracts, { duration: effectiveDuration, unit: effectiveUnit });

  const rfList = React.useMemo(() => rfOptions(contracts, symbol), [contracts, symbol]);
  const rfExpiry = rfKey === 'auto'
    ? riseFallExpiry(contracts, symbol)
    : rfList.find(o => o.key === rfKey) || riseFallExpiry(contracts, symbol);

  const multList = contracts?.multipliers || [];
  const long = multSide === 'up';
  const multEntry = Number(lastPrice) > 0 ? Number(lastPrice) : 0;
  const stopPrice = multEntry > 0 ? +(long ? multEntry * (1 - stopPct / 100) : multEntry * (1 + stopPct / 100)).toFixed(8) : null;
  const targetPrice = multEntry > 0 ? +(long ? multEntry * (1 + targetPct / 100) : multEntry * (1 - targetPct / 100)).toFixed(8) : null;
  const multLimits = multEntry > 0 && stopPrice && targetPrice
    ? multiplierLimitFromPrices({ side: multSide, entry: multEntry, stop: stopPrice, target: targetPrice, stake: Number(stake), multiplier })
    : null;

  const touchReady = tradeMode === 'touch'
    && contracts && contracts.hasTouch !== false && durationOk
    && Number(lastPrice) > 0 && Number.isFinite(Number(barrier));
  const rfReady = tradeMode === 'risefall'
    && contracts?.hasRiseFall && rfExpiry && Number(lastPrice) > 0;
  const multReady = tradeMode === 'multiplier'
    && contracts?.hasMultiplier && !isVolatilitySymbol(symbol) && multList.length && multLimits && Number(lastPrice) > 0;
  const canTrade = connected && state.status !== 'trading' && !!symbol && Number(stake) >= 0.35
    && (touchReady || rfReady || multReady) && (!real || allowReal);

  React.useEffect(() => {
    if (!open || tab !== 'trade' || !connected || !canTrade) { setQuote(null); setQuoteError(''); setQuoting(false); return undefined; }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setQuoting(true);
      setQuote(null);
      setQuoteError('');
      try {
        let fields;
        if (tradeMode === 'touch') {
          fields = {
            contract_type: side === 'touch' ? 'ONETOUCH' : 'NOTOUCH',
            underlying_symbol: symbol,
            amount: Number(stake),
            basis: 'stake',
            currency,
            duration: effectiveDuration,
            duration_unit: effectiveUnit,
            barrier: String(barrier),
            spot: Number(lastPrice),
            direction,
            decimals: barrierDecimals,
            market: symbolInfo?.market,
          };
        } else if (tradeMode === 'risefall') {
          fields = {
            contract_type: rfSide === 'rise' ? 'CALL' : 'PUT',
            underlying_symbol: symbol,
            amount: Number(stake),
            basis: 'stake',
            currency,
            duration: rfExpiry.duration,
            duration_unit: rfExpiry.unit,
          };
        } else {
          fields = {
            contract_type: multSide === 'up' ? 'MULTUP' : 'MULTDOWN',
            underlying_symbol: symbol,
            amount: Number(stake),
            basis: 'stake',
            currency,
            multiplier: String(multiplier),
            ...(multLimits ? { limit_order: { stop_loss: multLimits.stopLoss, take_profit: multLimits.takeProfit } } : {}),
          };
        }
        const p = await broker.quoteTouch(fields);
        if (cancelled) return;
        const ask = Number(p.ask_price) || 0;
        const payout = Number(p.payout) || 0;
        const multiple = ask > 0 && payout > 0 ? payout / ask : null;
        setQuote({ ask, payout, multiple, breakeven: multiple > 0 ? 1 / multiple : null });
      } catch (err) {
        if (!cancelled) { setQuote(null); setQuoteError(err.message || 'Quote failed'); }
      } finally {
        if (!cancelled) setQuoting(false);
      }
    }, 700);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open, tab, connected, canTrade, tradeMode, side, rfSide, multSide, multiplier, symbol, symbolInfo?.market, stake, currency, direction, autoPlan, duration, unit, barrierPct, barrierDecimals, effectiveDuration, effectiveUnit, effectivePct, rfExpiry?.duration, rfExpiry?.unit, multLimits?.stopLoss, multLimits?.takeProfit, quoteNonce]);

  const connectToken = async () => {
    setBusy(true);
    setMessage('');
    try {
      await broker.connectToken(token);
      setToken('');
      setTab('trade');
    } catch (err) {
      setMessage(err.message || 'Could not connect');
    } finally {
      setBusy(false);
    }
  };

  const place = () => {
    setMessage('');
    setNotice('');
    const onResult = result => { if (!result?.ok) setMessage(result.error || 'Order rejected'); };
    try {
      if (tradeMode === 'touch') {
        broker.placeTouch({
          side,
          barrier: Number(barrier),
          stake: Number(stake),
          duration: effectiveDuration,
          unit: effectiveUnit,
          symbol,
          source: 'manual',
          spot: Number(lastPrice),
          direction,
          barrierPct: effectivePct,
          barrierDecimals,
          rules: contracts || undefined,
          onResult,
        });
      } else if (tradeMode === 'risefall') {
        broker.placeRiseFall({
          side: rfSide,
          stake: Number(stake),
          duration: rfExpiry.duration,
          unit: rfExpiry.unit,
          symbol,
          source: 'manual',
          onResult,
        });
      } else {
        broker.placeMultiplier({
          side: multSide,
          stake: Number(stake),
          multiplier,
          stopLoss: multLimits?.stopLoss,
          takeProfit: multLimits?.takeProfit,
          symbol,
          source: 'manual',
          onResult,
        });
      }
      setNotice('Sending order. Waiting for venue confirmation…');
    } catch (err) {
      setMessage(err.message || 'Order rejected');
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Deriv broker" subtitle="Authenticated trading socket, separate from the public market feed." size="lg">
      <div className="broker-tabs" role="tablist">
        {[
          ['connect', 'Connection'],
          ['trade', 'Trade'],
          ['positions', `Positions${state.positions?.length ? ` ${state.positions.length}` : ''}`],
        ].map(([id, label]) => (
          <button key={id} type="button" className={`broker-tab ${tab === id ? 'is-active' : ''}`} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {tab === 'connect' ? (
        <div className="broker-grid">
          <section className="settings-card">
            <h3>Account</h3>
            {connected ? (
              <>
                <div className="broker-account">
                  <span className={`broker-dot ${real ? 'is-real' : 'is-demo'}`} />
                  <div>
                    <strong>{state.accountId}</strong>
                    <span>{real ? 'Real account' : 'Demo account'} · {currency}</span>
                  </div>
                  <span className="broker-balance">{money(state.balance, currency)}</span>
                </div>
                <div className="settings-row">
                  <span>Account class</span>
                  <div className="segmented">
                    <button type="button" className={!real ? 'is-active' : ''} onClick={() => broker.switchAccountType('demo').catch(err => setMessage(err.message))}>Demo</button>
                    <button type="button" className={real ? 'is-active' : ''} onClick={() => broker.switchAccountType('real').catch(err => setMessage(err.message))}>Real</button>
                  </div>
                </div>
                {state.accounts?.length > 1 ? (
                  <div className="settings-row">
                    <span>Account</span>
                    <select className="select" value={state.accountId || ''} onChange={e => broker.switchAccount(e.target.value).catch(err => setMessage(err.message))}>
                      {state.accounts.map(a => <option key={a.id} value={a.id}>{a.id} · {a.isDemo ? 'demo' : 'real'} · {a.currency}</option>)}
                    </select>
                  </div>
                ) : null}
                <button type="button" className="btn btn--danger btn--sm" onClick={() => { setMessage(''); broker.logout(); }}><Icon name="lock" size={14} /> Disconnect</button>
              </>
            ) : (
              <>
                <p className="settings-note">Connect with Deriv OAuth, or paste a Personal Access Token with trade scope. Demo accounts are selected first.</p>
                <button type="button" className="btn btn--primary" onClick={() => broker.connectOAuth('login').catch(err => setMessage(err.message))}><Icon name="external" size={15} /> Connect with Deriv</button>
                <div className="broker-token">
                  <input className="input" value={token} onChange={e => setToken(e.target.value)} placeholder="Paste a Deriv API token" type="password" autoComplete="off" />
                  <button type="button" className="btn btn--soft" onClick={connectToken} disabled={busy || !token.trim()}>{busy ? 'Connecting…' : 'Use token'}</button>
                </div>
              </>
            )}
            {state.error || message ? <p className="broker-error">{state.error || message}</p> : null}
          </section>

          <section className="settings-card">
            <h3>Session</h3>
            <div className="settings-kv"><span>State</span><strong className={`state-${state.status}`}>{state.status}</strong></div>
            <div className="settings-kv"><span>Trading socket</span><strong>{state.auth ? `authorized (${state.protocol || 'v4'})` : 'not authorized'}</strong></div>
            <div className="settings-kv"><span>Balance</span><strong>{money(state.balance, currency)}</strong></div>
            <div className="settings-kv"><span>Account</span><strong>{state.accountId || '—'}</strong></div>
            <p className="settings-note">The broker socket is only used for balance, proposals, buys and settlements. Market candles continue on the public feed.</p>
          </section>
        </div>
      ) : null}

      {tab === 'trade' ? (
        <div className="broker-grid">
          <section className="settings-card">
            <h3>Trade ticket</h3>
            <div className="settings-row">
              <span>Family</span>
              <div className="segmented">
                <button type="button" className={tradeMode === 'touch' ? 'is-active' : ''} onClick={() => setTradeMode('touch')}>Touch</button>
                <button type="button" className={tradeMode === 'risefall' ? 'is-active' : ''} onClick={() => setTradeMode('risefall')} disabled={!!contracts && !contracts.hasRiseFall}>Rise/Fall</button>
                <button type="button" className={tradeMode === 'multiplier' ? 'is-active' : ''} onClick={() => setTradeMode('multiplier')} disabled={!!contracts && !contracts.hasMultiplier}>Multipliers</button>
              </div>
            </div>

            {tradeMode === 'touch' ? (
              <>
                <div className="settings-row">
                  <span>Contract</span>
                  <div className="segmented">
                    <button type="button" className={side === 'touch' ? 'is-active' : ''} onClick={() => setSide('touch')}>Touch</button>
                    <button type="button" className={side === 'no_touch' ? 'is-active' : ''} onClick={() => setSide('no_touch')}>No Touch</button>
                  </div>
                </div>
                <div className="settings-row">
                  <span>Barrier</span>
                  <div className="segmented">
                    <button type="button" className={direction === 'above' ? 'is-active' : ''} onClick={() => setDirection('above')}>Above</button>
                    <button type="button" className={direction === 'below' ? 'is-active' : ''} onClick={() => setDirection('below')}>Below</button>
                  </div>
                </div>
                <div className="settings-row">
                  <span>Auto plan</span>
                  <label className="switch">
                    <input type="checkbox" checked={autoPlan} onChange={e => setAutoPlan(e.target.checked)} />
                    <span />
                  </label>
                </div>
                <div className="settings-row">
                  <span>Barrier distance</span>
                  <div className="input-suffix">
                    <input className="input" type="number" step="0.05" min="0.05" max="2" value={effectivePct} onChange={e => { setAutoPlan(false); setBarrierPct(Number(e.target.value)); }} disabled={autoPlan} />
                    <span>%</span>
                  </div>
                </div>
                <div className="settings-row">
                  <span>Expiry</span>
                  <div className="broker-inline">
                    <input className="input input--tiny" type="number" min="1" value={effectiveDuration} onChange={e => { setAutoPlan(false); setDuration(Number(e.target.value)); }} disabled={autoPlan} />
                    <select className="select select--compact" value={effectiveUnit} onChange={e => { setAutoPlan(false); setUnit(e.target.value); }} disabled={autoPlan}>
                      {TOUCH_UNITS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                    </select>
                  </div>
                </div>
              </>
            ) : null}

            {tradeMode === 'risefall' ? (
              <>
                <div className="settings-row">
                  <span>Direction</span>
                  <div className="segmented">
                    <button type="button" className={rfSide === 'rise' ? 'is-active' : ''} onClick={() => setRfSide('rise')}>Rise</button>
                    <button type="button" className={rfSide === 'fall' ? 'is-active' : ''} onClick={() => setRfSide('fall')}>Fall</button>
                  </div>
                </div>
                <div className="settings-row">
                  <span>Expiry</span>
                  <select className="select select--compact" value={rfKey} onChange={e => setRfKey(e.target.value)}>
                    <option value="auto">Auto · {rfExpiry?.label || '—'}</option>
                    {rfList.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
                  </select>
                </div>
              </>
            ) : null}

            {tradeMode === 'multiplier' ? (
              <>
                <div className="settings-row">
                  <span>Direction</span>
                  <div className="segmented">
                    <button type="button" className={multSide === 'up' ? 'is-active' : ''} onClick={() => setMultSide('up')}>Long</button>
                    <button type="button" className={multSide === 'down' ? 'is-active' : ''} onClick={() => setMultSide('down')}>Short</button>
                  </div>
                </div>
                <div className="settings-row">
                  <span>Leverage</span>
                  <select className="select select--compact" value={multiplier} onChange={e => setMultiplier(Number(e.target.value))}>
                    {multList.map(m => <option key={m} value={m}>x{m}</option>)}
                  </select>
                </div>
                <div className="settings-row">
                  <span>Stop distance</span>
                  <div className="input-suffix">
                    <input className="input" type="number" step="0.1" min="0.1" max="20" value={stopPct} onChange={e => setStopPct(Number(e.target.value))} />
                    <span>%</span>
                  </div>
                </div>
                <div className="settings-row">
                  <span>Target distance</span>
                  <div className="input-suffix">
                    <input className="input" type="number" step="0.1" min="0.2" max="40" value={targetPct} onChange={e => setTargetPct(Number(e.target.value))} />
                    <span>%</span>
                  </div>
                </div>
                <p className="settings-note">Multipliers have no expiry. The stop and target are sent as limit-order amounts; the venue owns the exit.</p>
              </>
            ) : null}

            <div className="settings-row">
              <span>Stake ({currency})</span>
              <input className="input input--tiny" type="number" min="0.35" step="0.05" value={stake} onChange={e => setStake(Number(e.target.value))} />
            </div>
            {real ? (
              <label className="broker-confirm">
                <input type="checkbox" checked={allowReal} onChange={e => setAllowReal(e.target.checked)} />
                I understand this is a real-money order.
              </label>
            ) : null}
            {tradeMode === 'touch' && contracts?.hasTouch === false ? <p className="broker-error">This market does not list Touch / No Touch contracts.</p> : null}
            {tradeMode === 'touch' && contracts && contracts.hasTouch !== false && !durationOk ? <p className="broker-error">This expiry is outside the venue range for {symbol}. Use auto plan or pick a listed expiry.</p> : null}
            {tradeMode === 'risefall' && contracts && !contracts.hasRiseFall ? <p className="broker-error">This market does not list Rise / Fall contracts.</p> : null}
            {tradeMode === 'multiplier' && contracts && !contracts.hasMultiplier ? <p className="broker-error">This market does not list Multipliers.</p> : null}
            {tradeMode === 'multiplier' && isVolatilitySymbol(symbol) ? <p className="broker-error">Multipliers are reserved for non-volatility markets on this desk.</p> : null}
            <button type="button" className="btn btn--primary btn--block" onClick={place} disabled={!canTrade}>
              <Icon name="zap" size={15} /> Place {tradeMode === 'touch' ? (side === 'touch' ? 'Touch' : 'No Touch') : tradeMode === 'risefall' ? rfSide === 'rise' ? 'Rise' : 'Fall' : long ? 'Long' : 'Short'}
            </button>
            {notice ? <p className="broker-notice">{notice}</p> : null}
            {message ? <p className="broker-error">{message}</p> : null}
          </section>

          <section className="settings-card">
            <h3>Ticket</h3>
            <div className="settings-kv"><span>Market</span><strong>{symbol} · {symbolInfo?.name}</strong></div>
            <div className="settings-kv"><span>Spot</span><strong>{fmtPrice(lastPrice, decimals)}</strong></div>
            {tradeMode === 'touch' ? (
              <>
                <div className="settings-kv"><span>Barrier</span><strong>{fmtPrice(barrier, decimals)}</strong></div>
                <div className="settings-kv"><span>Distance</span><strong>{Number(effectivePct).toFixed(2)}%</strong></div>
                <div className="settings-kv"><span>Expiry</span><strong>{effectiveDuration}{effectiveUnit}</strong></div>
              </>
            ) : tradeMode === 'risefall' ? (
              <>
                <div className="settings-kv"><span>Contract</span><strong>{rfSide === 'rise' ? 'CALL' : 'PUT'}</strong></div>
                <div className="settings-kv"><span>Expiry</span><strong>{rfExpiry?.label || '—'}</strong></div>
              </>
            ) : (
              <>
                <div className="settings-kv"><span>Contract</span><strong>{long ? 'MULTUP' : 'MULTDOWN'} · x{multiplier}</strong></div>
                <div className="settings-kv"><span>Stop</span><strong>{fmtPrice(stopPrice, decimals)} · {money(multLimits?.stopLoss, currency)}</strong></div>
                <div className="settings-kv"><span>Target</span><strong>{fmtPrice(targetPrice, decimals)} · {money(multLimits?.takeProfit, currency)}</strong></div>
                <div className="settings-kv"><span>Risk / reward</span><strong>{multLimits ? `${multLimits.riskReward}:1` : '—'}</strong></div>
              </>
            )}
            <div className="settings-kv"><span>Quote</span><strong>{quoting ? 'quoting…' : quote ? `${quote.multiple ? `${quote.multiple.toFixed(2)}× · ` : ''}${money(quote.payout || quote.ask, currency)}` : '—'}</strong></div>
            {quote?.breakeven != null ? <div className="settings-kv"><span>Breakeven win rate</span><strong>{(quote.breakeven * 100).toFixed(1)}%</strong></div> : null}
            {bounds ? <div className="settings-kv"><span>Venue expiry range</span><strong>{bounds.minSeconds}s – {Math.round(bounds.maxSeconds / 60)}m</strong></div> : null}
            {connected ? <button type="button" className="text-btn" onClick={() => setQuoteNonce(n => n + 1)}>Refresh quote</button> : null}
            {tradeMode === 'touch' && autoPlan && touchPlan?.chosen ? <p className="settings-note">Auto plan: {touchPlan.chosen.label} · modelled win {((touchPlan.chosen.prob || 0) * 100).toFixed(0)}% · EV {(touchPlan.chosen.ev * 100).toFixed(1)}%.</p> : null}
            {quoteError ? <p className="broker-error">{quoteError}</p> : null}
            {state.error ? <p className="broker-error">{state.error}</p> : null}
            {!connected ? <p className="settings-note">Connect an account to quote and place contracts.</p> : null}
            {connected && !contracts ? <p className="settings-note">Loading the venue contract rules for this market…</p> : null}
            <div className="broker-disclaimer"><Icon name="warning" size={14} /> Binary contracts can lose the full stake. Multipliers have no expiry and can stop out at the limit order.</div>
          </section>
        </div>
      ) : null}

      {tab === 'positions' ? (
        <div className="broker-positions">
          {state.positions?.length ? state.positions.map(p => (
            <div className="broker-position" key={p.id}>
              <div>
                <strong>{p.contractType} · {p.symbol}</strong>
                <span>{p.side} · {p.kind === 'multiplier' ? `x${p.multiplier}` : `${p.duration}${p.unit}`} · {p.barrier != null ? `barrier ${fmtPrice(p.barrier, decimals)}` : 'no barrier'}</span>
              </div>
              <div className="broker-position__right">
                <span className={`broker-status is-${p.status}`}>{p.status}</span>
                <strong className={p.profit >= 0 ? 'up' : 'down'}>{p.profit >= 0 ? '+' : ''}{Number(p.profit || 0).toFixed(2)} {currency}</strong>
                {p.kind === 'multiplier' && p.status === 'open' ? (
                  <button type="button" className="btn btn--soft btn--sm" onClick={() => broker.closePosition(p.id).catch(err => setMessage(err.message))}>Close</button>
                ) : null}
              </div>
            </div>
          )) : <p className="settings-note">No contracts yet. Place a Touch, Rise/Fall or Multiplier ticket to open one.</p>}
        </div>
      ) : null}
    </Modal>
  );
}
