import React from 'react';
import { convert, roundMoney, money, venueMin } from '../lib/format.js';
import { decimalsFor } from '../lib/symbols.js';

const TARGETS = [60, 100, 150, 250, 400, 500];
const STAKE_PRESETS = [0.35, 1, 5, 10];
const LOSS_CAPS = [1, 2, 3, 5];
const LABEL = {
  off: 'OFF', waiting: 'SCANNING', armed: 'ARMED', late: 'LATE — NO CHASE',
  blocked: 'BLOCKED', quoting: 'QUOTING', entered: 'IN TRADE', cooldown: 'COOLDOWN', stopped: 'STOPPED',
};
const tone = s => (s === 'entered' || s === 'quoting' ? 'live' : s === 'late' || s === 'armed' || s === 'cooldown' ? 'warn' : s === 'blocked' || s === 'stopped' ? 'err' : 'idle');

export default function AutoDesk({
  auto = {}, auth, onLogin, onAuto = () => {}, accountCurrency, displayCurrency,
  symbol, price, setStakeQuote, stakeShown, minShown,
}) {
  const enabled = !!auto.enabled;
  const statusLabel = enabled && !auth ? 'LOGIN' : (LABEL[auto.status] || 'OFF');
  const quoteCurrency = auth ? (accountCurrency || 'USD') : (auto.currency || 'USD');
  const minQuote = venueMin(quoteCurrency);
  const stakePreset = v => (quoteCurrency === 'KES' ? roundMoney(convert(v, 'USD', 'KES'), 'KES') : v);
  const pnl = Number(auto.pnl || 0);
  const lastQuote = auto.lastQuote;
  const decision = auto.lastDecision;

  const toggle = () => {
    const next = !enabled;
    onAuto({ enabled: next });
    if (next && !auth) onLogin();
  };
  const loginAndStart = () => { onAuto({ enabled: true }); onLogin(); };

  return (
    <div className="auto-desk">
      <div className="auto-head">
        <div>
          <div className="auto-title">AI AUTOTRADER</div>
          <div className="auto-sub">Structure + price action · confirmed closes only</div>
        </div>
        <button className={`switch${enabled ? ' is-on' : ''}`} onClick={toggle} type="button" aria-pressed={enabled} title={enabled ? 'Stop auto trading' : 'Start auto trading'}>
          <span className="switch__knob" />
        </button>
      </div>

      <div className={`auto-status is-${tone(auto.status)}`}>
        <div className="auto-status__top">
          <span className={`dot ${auto.status === 'entered' || auto.status === 'quoting' ? 'is-live is-pulse' : auto.status === 'blocked' || auto.status === 'stopped' ? 'is-err' : enabled ? 'is-warn' : ''}`} />
          <b>{statusLabel}</b>
          <span className="auto-status__sym">{symbol}{Number.isFinite(+price) ? ` · ${Number(price).toFixed(decimalsFor(symbol))}` : ''}</span>
          {lastQuote && <span className="auto-status__quote">last {lastQuote.pct}%</span>}
        </div>
        <div className="auto-status__reason">{auto.reason || 'Auto trading is off.'}</div>
        {decision?.state && (
          <div className="auto-decision">
            <span className={`setup-badge is-${decision.state}`}>{decision.state.toUpperCase()}</span>
            <span>{decision.reason}</span>
          </div>
        )}
      </div>

      <section className="panel-block">
        <div className="block-head">
          <span>Take profit target</span>
          <span className="block-head__hint">payout band 60–500%</span>
        </div>
        <div className="chip-row">
          {TARGETS.map(t => (
            <button key={t} className={`chip${Number(auto.targetReturn) === t ? ' is-on' : ''}`} onClick={() => onAuto({ targetReturn: t })} type="button">
              {t}%
            </button>
          ))}
        </div>
        <p className="auto-note">
          The bot quotes each distance and only takes a contract whose return lands in the 60–500% band,
          closest to the target. It never buys a quote outside it.
        </p>
      </section>

      <section className="panel-block">
        <div className="block-head">
          <span>Stake</span>
          <span className="block-head__hint">venue minimum {money(minQuote, quoteCurrency, displayCurrency)}</span>
        </div>
        <div className="stake-row">
          <input
            className="stake-input" type="number" min={minShown} step="0.01" value={stakeShown}
            onChange={e => setStakeQuote(roundMoney(convert(+e.target.value || 0, displayCurrency, quoteCurrency), quoteCurrency))}
          />
          <span className="stake-cur">{displayCurrency}</span>
        </div>
        <div className="chip-row">
          {STAKE_PRESETS.map(v => {
            const q = stakePreset(v);
            const shown = roundMoney(convert(q, quoteCurrency, displayCurrency), displayCurrency);
            return (
              <button key={v} className={`chip${Math.abs(stakeShown - shown) < 0.02 ? ' is-on' : ''}`} onClick={() => setStakeQuote(q)} type="button">
                {money(q, quoteCurrency, displayCurrency)}
              </button>
            );
          })}
        </div>
      </section>

      <section className="panel-block">
        <div className="block-head">
          <span>Risk guard</span>
          <span className="block-head__hint">stops the bot, never averages down</span>
        </div>
        <div className="auto-risk">
          <span>Stop after</span>
          {LOSS_CAPS.map(n => (
            <button key={n} className={`chip${Number(auto.maxLosses) === n ? ' is-on' : ''}`} onClick={() => onAuto({ maxLosses: n })} type="button">
              {n} loss{n > 1 ? 'es' : ''}
            </button>
          ))}
        </div>
        <div className="auto-stats">
          <div><span>Trades</span><b>{auto.trades ?? 0}</b></div>
          <div><span>W / L</span><b><i className="is-up">{auto.wins ?? 0}</i>/<i className="is-down">{auto.losses ?? 0}</i></b></div>
          <div><span>Auto P&amp;L</span><b className={pnl > 0 ? 'is-up' : pnl < 0 ? 'is-down' : ''}>{pnl >= 0 ? '+' : ''}{money(pnl, accountCurrency, displayCurrency)}</b></div>
        </div>
      </section>

      {!auth ? (
        <button className="btn btn--primary auto-login" onClick={loginAndStart} type="button">
          Log in to run the auto-trader
        </button>
      ) : enabled ? (
        <button className="btn btn--stop auto-stop" onClick={() => onAuto({ enabled: false })} type="button">
          Stop auto-trader
        </button>
      ) : (
        <button className="btn btn--primary auto-login" onClick={() => onAuto({ enabled: true })} type="button">
          Start auto-trader
        </button>
      )}

      {Array.isArray(auto.log) && auto.log.length > 0 && (
        <div className="auto-log">
          <div className="auto-log__head">AUTO LOG</div>
          {auto.log.slice(0, 5).map((l, i) => (
            <div className={`auto-log__row is-${l.kind || 'i'}`} key={`${l.at}-${i}`}>
              <span>{new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              <span>{l.text}</span>
            </div>
          ))}
        </div>
      )}

      <p className="auto-foot">
        One contract at a time. The bot waits for a closed-bar confirmation at a pullback, refuses
        extended entries, and requires the live read to agree. Contracts settle at expiry; “take profit”
        is the quoted payout return at entry.
      </p>
    </div>
  );
}
