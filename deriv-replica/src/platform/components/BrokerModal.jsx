import React from 'react';
import Modal from './Modal.jsx';
import Icon from './Icon.jsx';
import { fmtPrice } from '../format.js';
import { tfSeconds } from '../periods.js';
import { barrierFromPercent } from '../../lib/contracts.js';
import { planTouch, sigmaPerSecond } from '../../lib/touch.js';

const REGIME = { Expanding: 'expansion', Compressed: 'compression', Normal: 'normal' };

function money(value, currency = 'USD') {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${currency} ${n.toFixed(2)}`;
}

export default function BrokerModal({ open, onClose, broker, symbolInfo, lastPrice, decimals, timeframeId, analysis }) {
  const [tab, setTab] = React.useState('connect');
  const [token, setToken] = React.useState('');
  const [side, setSide] = React.useState('touch');
  const [direction, setDirection] = React.useState('above');
  const [barrierPct, setBarrierPct] = React.useState(0.5);
  const [stake, setStake] = React.useState(1);
  const [duration, setDuration] = React.useState(5);
  const [unit, setUnit] = React.useState('m');
  const [autoPlan, setAutoPlan] = React.useState(true);
  const [allowReal, setAllowReal] = React.useState(false);
  const [quote, setQuote] = React.useState(null);
  const [quoting, setQuoting] = React.useState(false);
  const [quoteError, setQuoteError] = React.useState('');
  const [quoteNonce, setQuoteNonce] = React.useState(0);
  const [bounds, setBounds] = React.useState(null);
  const [message, setMessage] = React.useState('');
  const [notice, setNotice] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open || !broker?.broker?.subscribe) return undefined;
    return broker.broker.subscribe((_state, event) => {
      if (event === 'bought') setNotice('Order filled by venue.');
      else if (event === 'proposal-error' || event === 'buy-error') setNotice('');
    });
  }, [open, broker?.broker]);

  const state = broker.state;
  const connected = !!state.auth;
  const currency = state.currency || 'USD';
  const real = state.accountType === 'real';

  React.useEffect(() => {
    if (!open) return;
    setTab(connected ? 'trade' : 'connect');
  }, [open, connected]);

  React.useEffect(() => {
    if (!open || !connected || !symbolInfo?.symbol || !broker.getTouchBounds) {
      setBounds(null);
      return undefined;
    }
    let cancelled = false;
    broker.getTouchBounds(symbolInfo.symbol).then(b => {
      if (!cancelled) setBounds(b || null);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [open, connected, symbolInfo?.symbol, broker]);

  const plan = React.useMemo(() => {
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
      payout: side === 'touch' ? 1.75 : 1.35,
      minEdge: 0.04,
      minSeconds: bounds?.minSeconds,
      maxSeconds: bounds?.maxSeconds,
    });
  }, [autoPlan, analysis, lastPrice, timeframeId, side, bounds]);

  const effectivePct = autoPlan && plan?.pct ? plan.pct : barrierPct;
  const effectiveDuration = autoPlan && plan?.chosen ? plan.chosen.duration : duration;
  const effectiveUnit = autoPlan && plan?.chosen ? plan.chosen.unit : unit;
  const barrier = barrierFromPercent(lastPrice, direction, effectivePct, decimals);
  const canTrade = connected && state.status !== 'trading' && !!symbolInfo?.symbol && Number(lastPrice) > 0 && Number.isFinite(Number(barrier)) && Number(stake) > 0 && (!real || allowReal);

  React.useEffect(() => {
    if (!open || tab !== 'trade' || !connected || !canTrade) { setQuote(null); setQuoteError(''); setQuoting(false); return undefined; }
    const quoteBarrier = barrierFromPercent(lastPrice, direction, effectivePct, decimals);
    if (!Number.isFinite(Number(quoteBarrier))) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setQuoting(true);
      setQuote(null);
      setQuoteError('');
      try {
        const p = await broker.quoteTouch({
          contract_type: side === 'touch' ? 'ONETOUCH' : 'NOTOUCH',
          underlying_symbol: symbolInfo?.symbol,
          amount: Number(stake),
          basis: 'stake',
          currency,
          duration: effectiveDuration,
          duration_unit: effectiveUnit,
          barrier: String(quoteBarrier),
          spot: Number(lastPrice),
          direction,
          decimals,
          market: symbolInfo?.market,
        });
        if (cancelled) return;
        const ask = Number(p.ask_price) || 0;
        const payout = Number(p.payout) || 0;
        const multiple = ask > 0 ? payout / ask : null;
        setQuote({ ask, payout, multiple, breakeven: multiple > 0 ? 1 / multiple : null });
      } catch (err) {
        if (!cancelled) { setQuote(null); setQuoteError(err.message || 'Quote failed'); }
      } finally {
        if (!cancelled) setQuoting(false);
      }
    }, 650);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open, tab, connected, canTrade, side, symbolInfo?.symbol, symbolInfo?.market, stake, currency, direction, effectiveDuration, effectiveUnit, effectivePct, decimals, quoteNonce]);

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
    try {
      broker.placeTouch({
        side,
        barrier: Number(barrier),
        stake: Number(stake),
        duration: effectiveDuration,
        unit: effectiveUnit,
        symbol: symbolInfo?.symbol,
        spot: Number(lastPrice),
        direction,
        decimals,
        market: symbolInfo?.market,
        source: 'manual',
      });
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
            <h3>Touch / No Touch</h3>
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
                  <option value="s">seconds</option>
                  <option value="m">minutes</option>
                  <option value="h">hours</option>
                </select>
              </div>
            </div>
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
            <button type="button" className="btn btn--primary btn--block" onClick={place} disabled={!canTrade}>
              <Icon name="zap" size={15} /> Place {side === 'touch' ? 'Touch' : 'No Touch'}
            </button>
            {notice ? <p className="broker-notice">{notice}</p> : null}
            {message ? <p className="broker-error">{message}</p> : null}
          </section>

          <section className="settings-card">
            <h3>Ticket</h3>
            <div className="settings-kv"><span>Market</span><strong>{symbolInfo?.symbol} · {symbolInfo?.name}</strong></div>
            <div className="settings-kv"><span>Spot</span><strong>{fmtPrice(lastPrice, decimals)}</strong></div>
            <div className="settings-kv"><span>Barrier</span><strong>{fmtPrice(barrier, decimals)}</strong></div>
            <div className="settings-kv"><span>Distance</span><strong>{Number(effectivePct).toFixed(2)}%</strong></div>
            <div className="settings-kv"><span>Expiry</span><strong>{effectiveDuration}{effectiveUnit}</strong></div>
            <div className="settings-kv"><span>Quote</span><strong>{quoting ? 'quoting…' : quote ? `${quote.multiple?.toFixed(2) ?? '—'}× · ${money(quote.payout, currency)}` : '—'}</strong></div>
            {quote?.breakeven != null ? <div className="settings-kv"><span>Breakeven win rate</span><strong>{(quote.breakeven * 100).toFixed(1)}%</strong></div> : null}
            {bounds ? <div className="settings-kv"><span>Venue expiry range</span><strong>{bounds.minSeconds}s – {Math.round(bounds.maxSeconds / 60)}m</strong></div> : null}
            {connected ? <button type="button" className="text-btn" onClick={() => setQuoteNonce(n => n + 1)}>Refresh quote</button> : null}
            {autoPlan && plan?.chosen ? <p className="settings-note">Auto plan: {plan.chosen.label} · modelled win {((plan.chosen.prob || 0) * 100).toFixed(0)}% · EV {(plan.chosen.ev * 100).toFixed(1)}%.</p> : null}
            {quoteError ? <p className="broker-error">{quoteError}</p> : null}
            {state.error ? <p className="broker-error">{state.error}</p> : null}
            {!connected ? <p className="settings-note">Connect an account to quote and place contracts.</p> : null}
            <div className="broker-disclaimer"><Icon name="warning" size={14} /> Touch contracts are binary options. The barrier is a price level, not a forecast.</div>
          </section>
        </div>
      ) : null}

      {tab === 'positions' ? (
        <div className="broker-positions">
          {state.positions?.length ? state.positions.map(p => (
            <div className="broker-position" key={p.id}>
              <div>
                <strong>{p.contractType} · {p.symbol}</strong>
                <span>{p.side} · {p.duration}{p.unit} · barrier {fmtPrice(p.barrier, decimals)}</span>
              </div>
              <div className="broker-position__right">
                <span className={`broker-status is-${p.status}`}>{p.status}</span>
                <strong className={p.profit >= 0 ? 'up' : 'down'}>{p.profit >= 0 ? '+' : ''}{Number(p.profit || 0).toFixed(2)} {currency}</strong>
              </div>
            </div>
          )) : <p className="settings-note">No contracts yet. Place a Touch or No Touch ticket to open one.</p>}
        </div>
      ) : null}
    </Modal>
  );
}
