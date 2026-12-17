import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles.css';
import App from './App.jsx';
import { completeOAuth, describeOAuthError } from './lib/oauth.js';

// A render error must never leave the terminal as a blank page. This fallback
// is inline-styled so it still works if the stylesheet failed to load.
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('[SYNTH DESK] fatal render error', error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const message = String(this.state.error?.message || this.state.error || 'Unknown error');
    return (
      <div style={{
        minHeight: '100vh', display: 'grid', placeContent: 'center', justifyItems: 'center',
        gap: 12, padding: 24, background: '#04050a', color: '#e9eef7',
        fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif', textAlign: 'center',
      }}>
        <div style={{ fontSize: 40, color: '#ff5c6c', textShadow: '0 0 28px rgba(255,92,108,.5)' }}>◈</div>
        <h1 style={{ margin: 0, fontSize: 18, letterSpacing: '.12em' }}>SYNTH DESK could not start</h1>
        <p style={{ margin: 0, maxWidth: 520, fontSize: 13, color: '#ff8d99', lineHeight: 1.5 }}>{message}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{
            marginTop: 8, border: '1px solid #2a3240', background: '#10141b', color: '#e9eef7',
            borderRadius: 8, padding: '8px 16px', font: 'inherit', fontSize: 12, cursor: 'pointer',
          }}
        >
          Reload
        </button>
      </div>
    );
  }
}

// OAuth redirect lands on /callback (see callback.html). Run the PKCE exchange
// here, on the origin that holds the verifier, then hand back to the app. The
// exchange stores the session in localStorage; `useTerminal` restores it on boot.
function Root() {
  const [phase, setPhase] = React.useState(
    window.location.pathname.replace(/\/+$/, '') === '/callback' ? 'callback' : 'app',
  );
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    if (phase !== 'callback') return;
    completeOAuth(window.location.search)
      .then(() => { window.history.replaceState({}, '', '/'); setPhase('app'); })
      .catch(err => setError(describeOAuthError(err)));
  }, [phase]);

  if (phase === 'callback') {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
        <div style={{ textAlign: 'center', color: 'var(--text-dim)' }}>
          {error ? <p style={{ color: 'var(--down)' }}>{error}</p> : <p>Completing your Deriv login…</p>}
        </div>
      </div>
    );
  }
  return <App />;
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <Root />
    </ErrorBoundary>
  </React.StrictMode>,
);
