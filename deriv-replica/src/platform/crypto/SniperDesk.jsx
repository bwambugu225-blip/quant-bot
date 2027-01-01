import React from 'react';
import { fmtPct, fmtPrice, pctClass } from '../format.js';

function priceDecimals(value) {
  const n = Math.abs(Number(value));
  if (!Number.isFinite(n) || n === 0) return 2;
  if (n >= 1000) return 2;
  if (n >= 100) return 3;
  if (n >= 1) return 4;
  if (n >= 0.1) return 5;
  if (n >= 0.01) return 6;
  if (n >= 0.001) return 7;
  if (n >= 0.0001) return 8;
  if (n >= 0.00001) return 9;
  if (n >= 0.000001) return 10;
  return 12;
}

function money(value) {
  return fmtPrice(value, priceDecimals(value));
}

function timeAgo(at) {
  if (!at) return '—';
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  return `${Math.round(seconds / 60)}m ago`;
}

function timeLabel(at) {
  if (!at) return '—';
  return new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function Pill({ children, tone: pillTone = 'neutral' }) {
  return <span className={`oracle-chip oracle-chip--${pillTone}`}>{children}</span>;
}

function Stat({ label, value, hint = null, tone: statTone = '' }) {
  return (
    <div className={`oracle-sniper__stat ${statTone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      {hint ? <em>{hint}</em> : null}
    </div>
  );
}

function statusTone(status) {
  if (status === 'LIVE') return 'live';
  if (status === 'INVALID' || status === 'LATE') return 'warn';
  return 'cool';
}

export function SniperCard({ plan, model, notificationsEnabled, notificationsSupported, onEnableNotifications }) {
  const [permissionNote, setPermissionNote] = React.useState('');
  if (!plan) {
    return (
      <section className="oracle-card oracle-sniper oracle-sniper--none">
        <header className="oracle-card__head">
          <div>
            <span className="oracle-kicker">SNIPER ENTRY</span>
            <h3>No clean strike yet</h3>
          </div>
          <Pill tone="warn">WAIT</Pill>
        </header>
        <p className="oracle-note">
          {model?.ready
            ? `The model has a ${model.bias} bias and a ${model.scenario?.label || 'neutral'} scenario, but no level is close enough to support a high-conviction future entry. The desk will alert when one appears.`
            : 'The model is still warming up. The sniper gate needs at least 40 hourly bars and a live dealer read.'}
        </p>
      </section>
    );
  }

  const isLong = plan.direction === 'long';
  const enable = async () => {
    if (!notificationsSupported) {
      setPermissionNote('Browser notifications are not available in this preview.');
      return;
    }
    const granted = await onEnableNotifications();
    setPermissionNote(granted ? 'Browser alerts armed.' : 'Browser alerts were blocked. In-app alerts still work.');
  };

  return (
    <section className={`oracle-card oracle-sniper oracle-sniper--${plan.direction} ${plan.qualifies ? 'is-qualified' : 'is-watch'}`}>
      <header className="oracle-card__head">
        <div>
          <span className="oracle-kicker">SNIPER ENTRY</span>
          <h3>{plan.typeLabel} · {plan.scenario}</h3>
        </div>
        <div className="oracle-sniper__badges">
          <Pill tone={plan.qualifies ? 'live' : 'warn'}>{plan.qualifies ? plan.grade : 'WATCH'}</Pill>
          <Pill tone={statusTone(plan.status)}>{plan.status}</Pill>
          <Pill tone={isLong ? 'up' : 'down'}>{isLong ? 'LONG' : 'SHORT'}</Pill>
        </div>
      </header>

      <div className="oracle-sniper__grid">
        <div className={`oracle-sniper__strike ${isLong ? 'is-long' : 'is-short'}`}>
          <span>FUTURE STRIKE</span>
          <strong>{money(plan.entry)}</strong>
          <em className={plan.distancePct >= 0 ? 'up' : 'down'}>{fmtPct(plan.distancePct, 2)} from spot</em>
          <small>zone {money(plan.entryZone[0])} – {money(plan.entryZone[1])}</small>
        </div>
        <Stat label="Sniper score" value={`${plan.score}/100`} hint={plan.grade} tone={plan.score >= 76 ? 'up' : ''} />
        <Stat label="Model hit est." value={`${plan.pTarget}%`} hint="target before stop" />
        <Stat label="R:R" value={`${plan.rr.toFixed(2)}x`} hint={`${plan.horizonHours}H horizon`} tone={plan.rr >= 1.8 ? 'up' : ''} />
        <Stat label="Stop" value={money(plan.stop)} hint="invalidation" tone="down" />
        <Stat label="Target 1" value={money(plan.targets[0])} hint="first reaction" tone="up" />
        <Stat label="Target 2" value={money(plan.targets[1])} hint="extension" tone="up" />
        <Stat label="Spot" value={money(plan.price)} hint={`${plan.modelConfidence}% model conf`} />
      </div>

      <p className="oracle-sniper__trigger">{plan.trigger}</p>

      <div className="oracle-sniper__bottom">
        <ul className="oracle-sniper__reasons">
          {plan.reasons.map(reason => <li key={reason}>{reason}</li>)}
        </ul>
        <div className="oracle-sniper__actions">
          <button
            type="button"
            className={`oracle-btn oracle-btn--ghost ${notificationsEnabled ? 'is-on' : ''}`}
            onClick={enable}
            disabled={notificationsEnabled}
          >
            {notificationsEnabled ? 'BROWSER ALERTS ON' : 'ENABLE BROWSER ALERTS'}
          </button>
          <span>{permissionNote || 'In-app alerts are always on for this desk.'}</span>
        </div>
      </div>
    </section>
  );
}

function outcomeClass(outcome) {
  if (outcome === 'win') return 'is-win';
  if (outcome === 'loss') return 'is-loss';
  if (outcome === 'missed') return 'is-missed';
  return 'is-open';
}

export function SniperTrack({ history, plan }) {
  const points = history?.points || [];
  const signals = (history?.signals || []).filter(signal => signal.index >= (history?.startIndex ?? 0));
  const stats = history?.stats || {
    count: 0,
    wins: 0,
    losses: 0,
    winRate: 0,
    directionWins: 0,
    directionHitRate: 0,
    avgSignalMovePct: 0,
    avgMfePct: 0,
    avgMaePct: 0,
    avgR: 0,
    profitFactor: 0,
  };
  const W = 360;
  const H = 112;
  const P = 12;
  const values = points.map(point => point.c);
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 1;
  const span = max - min || 1;
  const x = index => P + (index / Math.max(points.length - 1, 1)) * (W - P * 2);
  const y = value => P + ((max - value) / span) * (H - P * 2);
  const path = points.map((point, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(point.c).toFixed(1)}`).join(' ');
  const strikeY = plan ? y(Math.max(min, Math.min(max, plan.entry))) : null;
  const zoneTop = plan ? y(Math.max(min, Math.min(max, plan.entryZone[1]))) : null;
  const zoneBottom = plan ? y(Math.max(min, Math.min(max, plan.entryZone[0]))) : null;

  return (
    <section className="oracle-card oracle-track">
      <header className="oracle-card__head">
        <div>
          <span className="oracle-kicker">SIGNAL TRACK</span>
          <h3>Past strikes, marked on the tape</h3>
        </div>
        <Pill tone="cool">PRICE REPLAY</Pill>
      </header>

      {points.length ? (
        <div className="oracle-track__chart">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Past sniper signals over the last ${points.length} hourly bars`}>
            {plan ? (
              <rect
                x={P}
                y={Math.min(zoneTop, zoneBottom)}
                width={W - P * 2}
                height={Math.max(1, Math.abs(zoneBottom - zoneTop))}
                className="oracle-track__zone"
              />
            ) : null}
            <path d={path} className="oracle-track__line" />
            {plan ? <line x1={P} x2={W - P} y1={strikeY} y2={strikeY} className="oracle-track__strike" /> : null}
            {plan ? <text x={W - P} y={strikeY - 4} textAnchor="end" className="oracle-track__strike-label">NEXT STRIKE</text> : null}
            {signals.map(signal => {
              const pointIndex = signal.index - (history?.startIndex ?? 0);
              if (pointIndex < 0 || pointIndex >= points.length) return null;
              return (
                <g key={`${signal.index}-${signal.direction}`} className={outcomeClass(signal.outcome)}>
                  <circle cx={x(pointIndex)} cy={y(signal.price)} r="3.2" />
                  <title>{`${signal.direction.toUpperCase()} ${signal.outcome} · entry ${money(signal.entry)} · move ${fmtPct(signal.movePct, 2)}`}</title>
                </g>
              );
            })}
          </svg>
          <div className="oracle-track__legend">
            <span><i className="is-win" /> win</span>
            <span><i className="is-loss" /> loss</span>
            <span><i className="is-open" /> open</span>
            <span><i className="is-missed" /> missed</span>
          </div>
        </div>
      ) : (
        <p className="oracle-note">Waiting for enough hourly bars to replay the signal history.</p>
      )}

      <div className="oracle-track__stats">
        <Stat label="Signals" value={stats.count} hint="last 200H" />
        <Stat label="Strike hit" value={`${stats.winRate.toFixed(0)}%`} hint={`${stats.wins}W / ${stats.losses}L`} tone={stats.winRate >= 55 ? 'up' : ''} />
        <Stat label="Avg move" value={fmtPct(stats.avgMovePct, 2)} hint="after trigger" tone={stats.avgMovePct >= 0 ? 'up' : 'down'} />
        <Stat label="Avg R" value={`${stats.avgR.toFixed(2)}R`} hint={`${stats.profitFactor.toFixed(1)}x PF`} tone={stats.avgR >= 0 ? 'up' : 'down'} />
      </div>

      <div className="oracle-track__list">
        {signals.length ? signals.slice(-3).reverse().map(signal => (
          <div className={`oracle-track__row ${outcomeClass(signal.outcome)}`} key={`${signal.index}-${signal.direction}-row`}>
            <span>{timeLabel(signal.t)}</span>
            <span className={`oracle-track__dir ${signal.direction === 'long' ? 'up' : 'down'}`}>{signal.direction.toUpperCase()}</span>
            <span>{money(signal.entry)}</span>
            <span className={outcomeClass(signal.outcome)}>{signal.outcome.toUpperCase()}</span>
            <span className={pctClass(signal.movePct)}>{fmtPct(signal.movePct, 2)}</span>
          </div>
        )) : <p className="oracle-note">No historical sniper signals in this window yet.</p>}
      </div>

      <p className="oracle-track__note">
        Strike outcomes assume the limit filled. Missed means price never reached the strike. Dealer confirmation is live-only, so this replay is a lower bound on the full gate.
      </p>
    </section>
  );
}

export function AlertsPanel({
  alerts,
  notificationsEnabled,
  notificationsSupported,
  onEnableNotifications,
  onSelect,
  onClear,
  onClose,
}) {
  const [note, setNote] = React.useState('');
  const enable = async () => {
    if (!notificationsSupported) {
      setNote('Browser notifications are not available in this preview.');
      return;
    }
    const granted = await onEnableNotifications();
    setNote(granted ? 'Browser alerts armed.' : 'Browser alerts blocked. In-app alerts still work.');
  };
  return (
    <div className="oracle-alerts-pop" role="dialog" aria-label="Sniper alerts">
      <header className="oracle-alerts-pop__head">
        <div>
          <span className="oracle-kicker">SNIPER ALERTS</span>
          <strong>{alerts.length ? `${alerts.length} recent` : 'No alerts yet'}</strong>
        </div>
        <button type="button" className="oracle-alerts-pop__close" onClick={onClose} aria-label="Close alerts">×</button>
      </header>
      <div className="oracle-alerts-pop__list">
        {alerts.length ? alerts.map(alert => (
          <button
            type="button"
            key={alert.alertId}
            className={`oracle-alert ${alert.read ? '' : 'is-unread'}`}
            onClick={() => { onSelect(alert.id); onClose(); }}
          >
            <span className="oracle-alert__top">
              <strong>{alert.sym}</strong>
              <em className={alert.direction === 'long' ? 'up' : 'down'}>{alert.direction.toUpperCase()}</em>
              <span>{timeAgo(alert.at)}</span>
            </span>
            <span className="oracle-alert__mid">
              <span>STRIKE {money(alert.entry)}</span>
              <span>STOP {money(alert.stop)}</span>
              <span>T1 {money(alert.target)}</span>
            </span>
            <span className="oracle-alert__bottom">
              <span>score {alert.score}</span>
              <span>{alert.status}</span>
              <span>{alert.grade}</span>
            </span>
          </button>
        )) : (
          <p className="oracle-note">
            The desk will alert when a setup clears the sniper gate: score 72+, R:R 1.6+, and a valid future strike.
          </p>
        )}
      </div>
      <footer className="oracle-alerts-pop__foot">
        <button type="button" className="oracle-btn oracle-btn--ghost" onClick={enable} disabled={notificationsEnabled}>
          {notificationsEnabled ? 'BROWSER ALERTS ON' : 'ENABLE BROWSER ALERTS'}
        </button>
        {alerts.length ? <button type="button" className="oracle-btn oracle-btn--ghost" onClick={onClear}>CLEAR</button> : null}
      </footer>
      {note ? <p className="oracle-alerts-pop__note">{note}</p> : null}
    </div>
  );
}
