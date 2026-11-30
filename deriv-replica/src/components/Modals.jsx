import React from 'react';
import { INDICATORS } from '../lib/indicatorRegistry.js';
import { defaultPanel, studyKey } from '../lib/studies.js';

export function Modal({ title, onClose, children, width }) {
  return (
    <div className="scrim" onClick={onClose}>
      <div className="modal" style={width ? { width } : undefined} onClick={e => e.stopPropagation()}>
        <div className="modal__head">
          <span className="modal__title">{title}</span>
          <button className="modal__x" onClick={onClose} type="button">×</button>
        </div>
        <div className="modal__body">{children}</div>
      </div>
    </div>
  );
}

// Add-indicator picker: every registry indicator, grouped by whether it overlays
// price or gets its own pane. One click adds it to the chart.
export function IndicatorPicker({ onAdd, onClose, existing = [] }) {
  const [q, setQ] = React.useState('');
  const have = new Set(existing.map(studyKey));
  const entries = Object.entries(INDICATORS)
    .filter(([id, i]) => id !== 'price' && i.label.toLowerCase().includes(q.toLowerCase()));
  const overlays = entries.filter(([id]) => defaultPanel(id) === 'main');
  const panes = entries.filter(([id]) => defaultPanel(id) !== 'main');
  const row = ([id, ind]) => {
    const study = { name: id, params: Object.fromEntries((ind.params || []).map(p => [p.key, p.def])), panel: defaultPanel(id) };
    const added = have.has(studyKey(study));
    return (
      <button key={id} className={`ind-row${added ? ' is-added' : ''}`} onClick={() => onAdd(study)} type="button">
        <span className="ind-row__name">{ind.label}</span>
        <span className="ind-row__meta">{(ind.params || []).length ? ind.params.map(p => `${p.label} ${p.def}`).join(' · ') : 'no params'}</span>
        <span className="ind-row__add">{added ? 'added' : '+'}</span>
      </button>
    );
  };
  return (
    <Modal title="Add indicator to chart" onClose={onClose} width={520}>
      <input className="builder__name" style={{ width: '100%' }} placeholder="Search indicators…"
        value={q} onChange={e => setQ(e.target.value)} autoFocus />
      <div className="ind-pick">
        {overlays.length > 0 && <><div className="sym-group">Overlays on price</div>{overlays.map(row)}</>}
        {panes.length > 0 && <><div className="sym-group">Own pane</div>{panes.map(row)}</>}
        {entries.length === 0 && <div className="empty">No indicator matches “{q}”</div>}
      </div>
    </Modal>
  );
}

export function LoginModal({ onToken, onOAuth, onClose }) {
  const [token, setToken] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  const submit = async () => {
    if (!token.trim()) return;
    setBusy(true); setErr('');
    try { await onToken(token.trim()); onClose(); }
    catch (e) { setErr(e.message || 'Login failed'); setBusy(false); }
  };
  return (
    <Modal title="Log in to Deriv" onClose={onClose} width={460}>
      <p style={{ color: 'var(--text-dim)', marginTop: 0 }}>
        Market data needs no login. To place Touch / No Touch trades, authorise a Deriv
        account. OAuth is the primary method; a personal API token (Read + Trade scope) is
        the fallback.
      </p>
      <button className="btn btn--primary" style={{ width: '100%', padding: 10 }} onClick={() => onOAuth('login')} type="button">
        Log in with Deriv OAuth
      </button>
      <div style={{ textAlign: 'center', color: 'var(--text-mute)', margin: '14px 0', fontSize: 11 }}>OR PASTE AN API TOKEN</div>
      <input className="builder__name" style={{ width: '100%' }} placeholder="API token"
        value={token} onChange={e => setToken(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') submit(); }} />
      {err && <p style={{ color: 'var(--down)', fontSize: 12 }}>{err}</p>}
      <button className="btn" style={{ width: '100%', marginTop: 10 }} onClick={submit} disabled={busy} type="button">
        {busy ? 'Authorising…' : 'Authorise token'}
      </button>
    </Modal>
  );
}

export function Logs({ logs }) {
  if (!logs.length) return <div className="empty">No log entries</div>;
  return (
    <div className="logs">
      {logs.slice(-200).reverse().map((l, i) => (
        <div className={`log-line k-${l.k || 'i'}`} key={i}>
          <span className="t">{new Date(l.at).toLocaleTimeString()}</span>
          <span>{l.t}</span>
        </div>
      ))}
    </div>
  );
}
