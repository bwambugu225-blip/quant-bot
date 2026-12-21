import React from 'react';
import { fmtCurrency } from '../lib/format.js';

const FAMILY_LABELS = { touch: 'TOUCH' };
const STATE_LABELS = {
  off: 'OFF',
  armed: 'ARMED',
  trade: 'IN TRADE',
  win: 'WIN',
  loss: 'LOSS',
  wait: 'SCANNING',
  login: 'LOGIN',
  auth: 'RECONNECTING',
  feed: 'FEED',
  open: 'WAITING',
  flight: 'IN FLIGHT',
  cooldown: 'COOLDOWN',
  limit: 'CAP',
  'loss-limit': 'LOSS CAP',
  'daily-limit': 'DAILY CAP',
  streak: 'STREAK',
  halted: 'HALTED',
  'lane-halted': 'LANE HALTED',
  'lane-limit': 'LANE CAP',
  target: 'TARGET',
  balance: 'BALANCE',
  rejected: 'REJECTED',
  'real-guard': 'REAL GUARD',
  error: 'ERROR',
};

function winRate(row) {
  const trades = Number(row?.trades || 0);
  return trades ? (Number(row.wins || 0) / trades) * 100 : null;
}

function bestMarket(markets) {
  const rows = Object.entries(markets || {})
    .filter(([, v]) => v && v.trades)
    .map(([sym, v]) => ({ sym, ...v, wr: winRate(v) }))
    .sort((a, b) => (b.wr ?? 0) - (a.wr ?? 0));
  return rows[0] || null;
}

function worstMarket(markets) {
  const rows = Object.entries(markets || {})
    .filter(([, v]) => v && v.trades)
    .map(([sym, v]) => ({ sym, ...v, wr: winRate(v) }))
    .sort((a, b) => (a.wr ?? 0) - (b.wr ?? 0));
  return rows[0] || null;
}

export default function AutopilotPanel({
  snap, state, onArm, onDisarm, onResetLearning, onConfig, onLogin,
}) {
  const [realConfirmed, setRealConfirmed] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [confirmReset, setConfirmReset] = React.useState(false);

  React.useEffect(() => { setRealConfirmed(false); }, [snap?.accountType]);

  if (!snap) {
    return <section className="auto"><div className="auto__eyebrow"><span>AUTOPILOT</span><span>loading</span></div></section>;
  }

  const cfg = snap.effective || snap.config || {};
  const learning = snap.learning || {};
  const session = learning.session || {};
  const totals = learning.totals || {};
  const status = snap.status || { state: 'off', reason: 'Autopilot is off.' };
  const real = (snap.accountType || state?.accountType) === 'real';
  const enabled = !!cfg.enabled;
  const loggedIn = !!state?.loggedIn;
  const wr = totals.trades ? (totals.wins / totals.trades) * 100 : null;
  const best = bestMarket(learning.markets);
  const worst = worstMarket(learning.markets);
  const pending = snap.pending;
  const pendings = Object.values(snap.pendings || (pending ? { [pending.family]: pending } : {}));
  const lane = learning.lanes?.touch || {};
  const openTouch = snap.openByFamily?.touch || 0;
  const laneCap = Math.max(1, Math.round(cfg.maxTrades || 12));
  const lastDecision = snap.lastDecision;
  const autoExpiry = pending?.expiryLabel
    || lastDecision?.candidate?.expiryLabel
    || (lastDecision?.expiry ?? 'AUTO');

  const arm = () => {
    if (!loggedIn) { onLogin?.(); return; }
    if (enabled) { onDisarm('Autopilot disarmed by trader.'); return; }
    const result = onArm({ realConfirmed });
    if (result?.ok === false) setRealConfirmed(false);
  };

  return (
    <section className={`auto${enabled ? ' is-armed' : ''}${real ? ' is-real' : ''}`}>
      <div className="auto__eyebrow">
        <span>AUTOPILOT</span>
        <span className="auto__eyebrow-sub">TOUCH / NO TOUCH · A+ only · {real ? 'REAL' : 'DEMO'}</span>
      </div>

      <div className="auto__head">
        <div className={`auto__state auto__state--${status.state}`}>
          <span className={`dot ${enabled ? 'is-live' : status.state === 'halted' ? 'is-err' : ''}`} />
          {STATE_LABELS[status.state] || status.state.toUpperCase()}
        </div>
        <div className={`auto__mode ${real ? 'is-real' : 'is-demo'}`}>{real ? 'REAL MONEY' : 'DEMO'}</div>
      </div>

      <p className="auto__reason">{status.reason}</p>

      {real && !enabled && (
        <label className="auto__confirm">
          <input type="checkbox" checked={realConfirmed} onChange={e => setRealConfirmed(e.target.checked)} />
          <span>I understand this bot can place real-money contracts.</span>
        </label>
      )}

      <button
        type="button"
        className={`auto__arm${enabled ? ' is-disarm' : ''}${real && !enabled ? ' is-real' : ''}`}
        onClick={arm}
        disabled={real && !enabled && !realConfirmed}
      >
        {!loggedIn ? 'LOG IN TO ARM' : enabled ? 'DISARM AUTOPILOT' : real ? 'ARM REAL AUTOPILOT' : 'ARM AUTOPILOT'}
      </button>

      <p className="auto__note">EV uses conservative payout estimates; the venue quote is authoritative.</p>

      <div className="auto__grid">
        <div><span>TRADES</span><b>{session.trades ?? 0}<i>/{cfg.maxTrades ?? '—'}</i></b></div>
        <div><span>OPEN TOUCH</span><b>{openTouch}</b></div>
        <div><span>AUTO EXPIRY</span><b>{autoExpiry}</b></div>
        <div><span>SESSION</span><b className={(session.pnl ?? 0) >= 0 ? 'is-up' : 'is-down'}>{(session.pnl ?? 0) >= 0 ? '+' : ''}{Number(session.pnl || 0).toFixed(2)} <i>{state?.currency || 'USD'}</i></b></div>
        <div><span>STREAK</span><b className={session.consecutiveLosses ? 'is-down' : ''}>{session.consecutiveLosses ?? 0}L</b></div>
        <div><span>THRESHOLD</span><b>{snap.threshold ?? cfg.minConfidence}%</b></div>
      </div>

      <div className="auto__learning">
        <div className="auto__learning-head">
          <span>LEARNING</span>
          <span className={wr == null ? '' : wr >= 50 ? 'is-up' : 'is-down'}>
            {wr == null ? 'NO SETTLED TRADES' : `${wr.toFixed(0)}% WIN · ${totals.wins}W / ${totals.losses}L`}
          </span>
        </div>
        <div className="auto__weights">
          <div className="auto__weight">
            <span>TOUCH / NO TOUCH</span>
            <i><b style={{ width: `${Math.min(100, (Number(learning.weights?.touch || 1) / 1.6) * 100)}%` }} /></i>
            <em>{Number(learning.weights?.touch || 1).toFixed(2)}×</em>
          </div>
        </div>
        <div className="auto__markets">
          <span>BEST {best ? `${best.sym} ${best.wr.toFixed(0)}%` : '—'}</span>
          <span>WORST {worst ? `${worst.sym} ${worst.wr.toFixed(0)}%` : '—'}</span>
        </div>
        <div className="auto__markets">
          <span>SECONDS {learning.durations?.seconds?.trades || 0}T · {learning.durations?.seconds?.wins || 0}W</span>
          <span>MINUTES {learning.durations?.minutes?.trades || 0}T · {learning.durations?.minutes?.wins || 0}W</span>
        </div>
      </div>

      <div className="auto__lanes">
        <div className="auto__lanes-head"><span>TOUCH LANE</span><span>AUTO EXPIRY</span></div>
        <div className={`auto__lane${openTouch ? ' is-open' : ''}${lane.halted ? ' is-halted' : ''}`}>
          <span>{FAMILY_LABELS.touch}</span>
          <b>{lane.trades || 0}/{laneCap}</b>
          <em>{lane.wins || 0}W/{lane.losses || 0}L · {fmtCurrency(lane.pnl || 0, snap.currency || 'USD')}</em>
          <i>{lane.halted ? 'HALTED' : openTouch ? 'OPEN' : lane.trades ? 'LEARNING' : 'READY'}</i>
        </div>
      </div>

      {!!pendings.length && (
        <div className="auto__pending auto__pending--list">
          {pendings.map(p => (
            <div className="auto__pending-row" key={`${p.family}:${p.key}`}>
              <span>{p.expiryLabel || FAMILY_LABELS[p.family] || 'LIVE'}</span>
              <b>{p.label} · {p.symbol}</b>
              <em>{p.confidence}% · EV {(p.ev * 100).toFixed(0)}%</em>
            </div>
          ))}
        </div>
      )}

      {!!(learning.mistakes || []).length && (
        <div className="auto__list">
          <div className="auto__list-head"><span>MISTAKES → ADJUSTMENTS</span><span>{learning.mistakes.length}</span></div>
          {learning.mistakes.slice(0, 3).map((m, i) => (
            <div className="auto__list-row is-loss" key={`${m.at}-${i}`}>
              <span>{m.reason}</span>
              <b>{m.symbol} {String(m.key || '').split(':').join(' ')}{m.expiry ? ` · ${m.expiry}` : ''}</b>
            </div>
          ))}
        </div>
      )}

      {!!(learning.decisions || []).length && (
        <div className="auto__list">
          <div className="auto__list-head"><span>LAST DECISIONS</span><span>{lastDecision?.scanned ?? '—'} scanned</span></div>
          {learning.decisions.slice(0, 3).map((d, i) => (
            <div className={`auto__list-row is-${d.state}`} key={`${d.at}-${i}`}>
              <span>{STATE_LABELS[d.state] || d.state}</span>
              <b>{d.label ? `${d.label} ${d.symbol}${d.expiry ? ` · ${d.expiry}` : ''}` : d.reason}</b>
            </div>
          ))}
        </div>
      )}

      <button type="button" className="auto__settings-toggle" onClick={() => setSettingsOpen(v => !v)}>
        {settingsOpen ? 'HIDE RISK CONTROLS' : 'RISK CONTROLS'}
      </button>

      {settingsOpen && (
        <div className="auto__settings">
          <label className="auto__field">
            <span>CONFIDENCE GATE <b>{cfg.minConfidence}%</b></span>
            <input type="range" min="50" max="90" value={cfg.minConfidence} onChange={e => onConfig({ minConfidence: +e.target.value })} />
          </label>
          <label className="auto__field">
            <span>BASE STAKE · USD <b>{Number(cfg.baseStake).toFixed(2)}</b></span>
            <input type="range" min="0.35" max={real ? 0.5 : 5} step="0.05" value={cfg.baseStake} onChange={e => onConfig({ baseStake: +e.target.value })} />
          </label>
          <div className="auto__two">
            <label className="auto__field">
              <span>MAX TRADES</span>
              <input type="number" min="1" max="100" value={cfg.maxTrades} onChange={e => onConfig({ maxTrades: +e.target.value })} />
            </label>
            <label className="auto__field">
              <span>COOLDOWN · S</span>
              <input type="number" min="0" max="3600" value={cfg.cooldownSec} onChange={e => onConfig({ cooldownSec: +e.target.value })} />
            </label>
          </div>
          <div className="auto__two">
            <label className="auto__field">
              <span>MAX STAKE · USD</span>
              <input type="number" min="0.35" max={real ? 0.5 : 50} step="0.05" value={cfg.maxStake} onChange={e => onConfig({ maxStake: +e.target.value })} />
            </label>
            <label className="auto__field">
              <span>MAX SESSION LOSS · USD</span>
              <input type="number" min="0.35" max="1000" step="0.35" value={cfg.maxSessionLoss} onChange={e => onConfig({ maxSessionLoss: +e.target.value })} />
            </label>
          </div>
          <div className="auto__two">
            <label className="auto__field">
              <span>MIN EXPIRY · S</span>
              <input type="number" min="15" max="3600" step="15" value={cfg.minExpirySec} onChange={e => onConfig({ minExpirySec: +e.target.value })} />
            </label>
            <label className="auto__field">
              <span>MAX EXPIRY · S</span>
              <input type="number" min="15" max="86400" step="15" value={cfg.maxExpirySec} onChange={e => onConfig({ maxExpirySec: +e.target.value })} />
            </label>
          </div>
          <p className="auto__note">Touch/No Touch only. The bot picks seconds or minutes from the volatility model and the venue's duration range.</p>
          {confirmReset ? (
            <div className="auto__reset-confirm">
              <span>Clear all learned weights and mistakes?</span>
              <button type="button" onClick={() => { onResetLearning(); setConfirmReset(false); }}>YES, RESET</button>
              <button type="button" onClick={() => setConfirmReset(false)}>CANCEL</button>
            </div>
          ) : (
            <button type="button" className="auto__reset" onClick={() => setConfirmReset(true)}>RESET LEARNING</button>
          )}
        </div>
      )}

    </section>
  );
}
