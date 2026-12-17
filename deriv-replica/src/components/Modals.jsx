import React from 'react';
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
        Market data needs no login. To place Rise/Fall, Over/Under or Touch / No Touch
        contracts, authorise a Deriv account. OAuth is the primary method; a personal API
        token (Read + Trade scope) is the fallback.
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
