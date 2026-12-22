import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles.css';
import App from './App.jsx';
import { completeOAuth, describeOAuthError } from './lib/oauth.js';

function Root() {
  const isCallback = window.location.pathname.replace(/\/+$/, '') === '/callback';
  const [phase, setPhase] = React.useState(isCallback ? 'callback' : 'app');
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    if (phase !== 'callback') return;
    completeOAuth(window.location.search)
      .then(() => {
        window.history.replaceState({}, '', '/');
        setPhase('app');
      })
      .catch(err => setError(describeOAuthError(err)));
  }, [phase]);

  if (phase === 'callback') {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, background: '#f5f7fb', color: '#0f172a', fontFamily: 'Inter, system-ui, sans-serif' }}>
        <div style={{ textAlign: 'center', maxWidth: 440 }}>
          {error ? <p style={{ color: '#b42318' }}>{error}</p> : <p>Completing your Deriv login…</p>}
        </div>
      </div>
    );
  }
  return <App />;
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('[APEX CHARTS] fatal render error', error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const message = String(this.state.error?.message || this.state.error || 'Unknown error');
    return (
      <div style={{
        minHeight: '100vh', display: 'grid', placeContent: 'center', justifyItems: 'center',
        gap: 12, padding: 24, background: '#f5f7fb', color: '#0f172a',
        fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif', textAlign: 'center',
      }}>
        <div style={{ width: 44, height: 44, borderRadius: 12, display: 'grid', placeItems: 'center', background: '#2563eb', color: '#fff', fontWeight: 800 }}>A</div>
        <h1 style={{ margin: 0, fontSize: 18, letterSpacing: '-0.01em' }}>APEX CHARTS could not start</h1>
        <p style={{ margin: 0, maxWidth: 520, fontSize: 13, color: '#b42318', lineHeight: 1.5 }}>{message}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{
            marginTop: 8, border: '1px solid #d0d5dd', background: '#fff', color: '#0f172a',
            borderRadius: 8, padding: '8px 16px', font: 'inherit', fontSize: 12, cursor: 'pointer',
          }}
        >
          Reload
        </button>
      </div>
    );
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <Root />
    </ErrorBoundary>
  </React.StrictMode>,
);
