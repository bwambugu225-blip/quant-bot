import React from 'react';
import Icon from './Icon.jsx';

const QUICK_PROMPTS = [
  { label: 'Analyze chart', text: 'Give me a concise analysis of the active chart, confluence, and key levels.' },
  { label: 'Microstructure read', text: 'Break down the current market structure microanalysis: swings, BOS/CHOCH, OBs, FVGs, dealing range, and liquidity sweeps.' },
  { label: 'Add MACD & Bollinger', text: 'Add MACD and Bollinger Bands indicators to the chart.' },
  { label: 'Scan best setup', text: 'Trigger an APEX Pro all-market scan and tell me the top edges right now.' },
  { label: 'Arm watch mode', text: 'Arm Quant Watch mode (watch & alert only) to monitor this chart.' },
];

function formatTime(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

export default function QuantWidget({ quant, broker, symbolInfo }) {
  const [draft, setDraft] = React.useState('');
  const [watchError, setWatchError] = React.useState('');
  const endRef = React.useRef(null);
  const inputRef = React.useRef(null);

  const isReal = broker?.state?.accountType === 'real';
  const currency = broker?.state?.currency || 'USD';
  const openCount = broker?.state?.positions?.filter(p => p.status === 'open').length || 0;

  React.useEffect(() => {
    if (quant.open && quant.tab === 'chat') {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [quant.open, quant.tab, quant.messages.length, quant.busy]);

  React.useEffect(() => {
    if (quant.open && quant.tab === 'chat') {
      const t = setTimeout(() => inputRef.current?.focus(), 60);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [quant.open, quant.tab]);

  React.useEffect(() => {
    if (!quant.open) return undefined;
    const onKey = e => {
      if (e.key === 'Escape') quant.setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [quant.open, quant.setOpen]);

  const handleSubmit = async e => {
    e?.preventDefault?.();
    const text = draft.trim();
    if (!text || quant.busy) return;
    setDraft('');
    await quant.sendMessage(text);
  };

  const handleComposerKeyDown = e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleQuickPrompt = async text => {
    if (quant.busy) return;
    quant.setTab('chat');
    await quant.sendMessage(text);
  };

  const handleToggleArm = () => {
    setWatchError('');
    if (quant.armed) {
      quant.disarm('Disarmed from Quant Watch panel.');
      return;
    }
    const res = quant.arm();
    if (!res?.ok) setWatchError(res?.message || 'Could not arm Quant Watch.');
  };

  const updateNum = (field, raw, fallback, min, max) => {
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    const clamped = Math.max(min, max != null ? Math.min(max, val) : val);
    quant.setConfig({ [field]: clamped });
  };

  const statusKind = quant.busy
    ? 'busy'
    : quant.armed
      ? (quant.config.mode === 'trade' ? 'trade' : 'watch')
      : 'idle';

  const statusLabel = quant.busy
    ? 'Thinking'
    : quant.armed
      ? (quant.config.mode === 'trade' ? 'Auto-Trading' : 'Watching')
      : 'Ready';

  return (
    <>
      {quant.open && (
        <section
          className="quant-drawer"
          role="dialog"
          aria-label="Quant trading assistant"
        >
          <header className="quant-head">
            <div className="quant-head__brand">
              <div className={`quant-mark is-${statusKind}`}>
                <Icon name="sparkles" size={14} />
              </div>
              <div className="quant-head__title">
                <strong>Quant</strong>
                <span className={`quant-status is-${statusKind}`}>
                  <i />
                  {statusLabel}
                  {symbolInfo?.symbol ? ` · ${symbolInfo.symbol}` : ''}
                </span>
              </div>
            </div>
            <div className="quant-head__btns">
              {quant.tab === 'chat' && (
                <button
                  type="button"
                  className="quant-icon-btn"
                  onClick={quant.clearChat}
                  title="Clear chat"
                  aria-label="Clear chat"
                >
                  <Icon name="trash" size={14} />
                </button>
              )}
              <button
                type="button"
                className="quant-icon-btn"
                onClick={() => quant.setOpen(false)}
                title="Close Quant"
                aria-label="Close Quant"
              >
                <Icon name="close" size={15} />
              </button>
            </div>
          </header>

          <nav className="quant-tabs" aria-label="Quant views">
            <button
              type="button"
              className={quant.tab === 'chat' ? 'is-active' : ''}
              onClick={() => quant.setTab('chat')}
            >
              Chat
            </button>
            <button
              type="button"
              className={quant.tab === 'watch' ? 'is-active' : ''}
              onClick={() => quant.setTab('watch')}
            >
              Watch
              {quant.armed && <span className={`quant-tab-dot is-${statusKind}`} />}
            </button>
            <button
              type="button"
              className={quant.tab === 'actions' ? 'is-active' : ''}
              onClick={() => quant.setTab('actions')}
            >
              Actions
              {quant.actions.length > 0 && (
                <span className="quant-tab-count">{quant.actions.length}</span>
              )}
            </button>
          </nav>

          <div className="quant-body">
            {quant.tab === 'chat' && (
              <div className="quant-chat">
                <div className="quant-messages">
                  {quant.messages.map(msg => (
                    <div
                      key={msg.id}
                      className={`quant-msg is-${msg.role}${msg.isError ? ' is-error' : ''}`}
                    >
                      <div className="quant-msg__meta">
                        <span>{msg.role === 'user' ? 'You' : msg.source === 'watch' ? 'Quant · Watch' : 'Quant'}</span>
                        <span className="mono">{formatTime(msg.at)}</span>
                      </div>
                      <div className="quant-msg__bubble">{msg.text}</div>
                      {Array.isArray(msg.actions) && msg.actions.length > 0 && (
                        <div className="quant-msg__chips">
                          {msg.actions.map((act, idx) => (
                            <span
                              key={`${msg.id}-a-${idx}`}
                              className={`quant-chip ${act.ok ? 'is-ok' : 'is-err'}`}
                              title={act.message}
                            >
                              <Icon name={act.ok ? 'check' : 'warning'} size={10} />
                              {act.name.replace(/_/g, ' ')}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                  {quant.busy && (
                    <div className="quant-msg is-assistant">
                      <div className="quant-msg__bubble quant-thinking">
                        <span /><span /><span />
                        Reading workspace…
                      </div>
                    </div>
                  )}
                  <div ref={endRef} />
                </div>

                {quant.error && (
                  <div className="quant-banner is-error">
                    <Icon name="warning" size={13} />
                    <span>{quant.error}</span>
                  </div>
                )}

                <div className="quant-quick" aria-label="Quick prompts">
                  {QUICK_PROMPTS.map(p => (
                    <button
                      key={p.label}
                      type="button"
                      className="quant-quick__btn"
                      onClick={() => handleQuickPrompt(p.text)}
                      disabled={quant.busy}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <form className="quant-composer" onSubmit={handleSubmit}>
                  <textarea
                    ref={inputRef}
                    rows={1}
                    value={draft}
                    onChange={e => setDraft(e.target.value)}
                    onKeyDown={handleComposerKeyDown}
                    placeholder="Ask Quant to inspect, operate, or trade…"
                    aria-label="Message Quant"
                    disabled={quant.busy}
                  />
                  <button
                    type="submit"
                    className="quant-send"
                    disabled={quant.busy || !draft.trim()}
                    aria-label="Send message"
                  >
                    <Icon name="arrowUpRight" size={15} />
                  </button>
                </form>
              </div>
            )}

            {quant.tab === 'watch' && (
              <div className="quant-watch">
                <div className="quant-seg" role="group" aria-label="Watch behavior">
                  <button
                    type="button"
                    className={quant.config.mode === 'watch' ? 'is-active' : ''}
                    onClick={() => { quant.setConfig({ mode: 'watch' }); setWatchError(''); }}
                    disabled={quant.armed}
                  >
                    Watch &amp; Alert
                  </button>
                  <button
                    type="button"
                    className={quant.config.mode === 'trade' ? 'is-active is-trade' : ''}
                    onClick={() => { quant.setConfig({ mode: 'trade' }); setWatchError(''); }}
                    disabled={quant.armed}
                  >
                    Watch &amp; Trade
                  </button>
                </div>

                <div className="quant-watch__stats">
                  <div>
                    <span>Checks</span>
                    <strong className="mono">{quant.checksRun}</strong>
                  </div>
                  <div>
                    <span>Trades</span>
                    <strong className="mono">{quant.trades.length}/{quant.config.maxTrades}</strong>
                  </div>
                  <div>
                    <span>Open</span>
                    <strong className="mono">{openCount}</strong>
                  </div>
                  <div>
                    <span>Account</span>
                    <strong className={`mono ${isReal ? 'is-real' : ''}`}>
                      {isReal ? 'REAL' : 'DEMO'}
                    </strong>
                  </div>
                </div>

                {quant.lastDecision && (
                  <div className={`quant-decision is-${quant.lastDecision.state || 'idle'}`}>
                    <div className="quant-decision__head">
                      <span>Last check</span>
                      <strong>{String(quant.lastDecision.state || '').replace(/_/g, ' ')}</strong>
                    </div>
                    <p>{quant.lastDecision.reason}</p>
                  </div>
                )}

                <div className="quant-form-grid">
                  <label>
                    <span>Stake ({currency})</span>
                    <input
                      type="number"
                      step="0.25"
                      min="0.35"
                      value={quant.config.stake}
                      onChange={e => updateNum('stake', e.target.value, 1, 0.35, 1000)}
                      disabled={quant.armed}
                    />
                  </label>
                  <label>
                    <span>Min confidence (%)</span>
                    <input
                      type="number"
                      step="1"
                      min="50"
                      max="96"
                      value={quant.config.minConfidence}
                      onChange={e => updateNum('minConfidence', e.target.value, 76, 50, 96)}
                      disabled={quant.armed}
                    />
                  </label>
                  <label>
                    <span>Min edge (%)</span>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      max="50"
                      value={Math.round((quant.config.minEdge || 0) * 100)}
                      onChange={e => {
                        const pct = Number(e.target.value);
                        if (Number.isFinite(pct)) quant.setConfig({ minEdge: Math.max(0, Math.min(0.5, pct / 100)) });
                      }}
                      disabled={quant.armed}
                    />
                  </label>
                  <label>
                    <span>Max trades</span>
                    <input
                      type="number"
                      step="1"
                      min="1"
                      max="50"
                      value={quant.config.maxTrades}
                      onChange={e => updateNum('maxTrades', e.target.value, 5, 1, 50)}
                      disabled={quant.armed}
                    />
                  </label>
                  <label>
                    <span>Max loss ({currency})</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      value={quant.config.maxSessionLoss}
                      onChange={e => updateNum('maxSessionLoss', e.target.value, 5, 0.5, 5000)}
                      disabled={quant.armed}
                    />
                  </label>
                  <label>
                    <span>Cooldown (s)</span>
                    <input
                      type="number"
                      step="5"
                      min="15"
                      value={quant.config.cooldownSec}
                      onChange={e => updateNum('cooldownSec', e.target.value, 60, 15, 3600)}
                      disabled={quant.armed}
                    />
                  </label>
                  <label className="is-wide">
                    <span>Check interval (seconds)</span>
                    <input
                      type="number"
                      step="5"
                      min="15"
                      value={quant.config.intervalSec}
                      onChange={e => updateNum('intervalSec', e.target.value, 20, 15, 600)}
                      disabled={quant.armed}
                    />
                  </label>
                </div>

                {isReal && quant.config.mode === 'trade' && (
                  <label className="quant-confirm">
                    <input
                      type="checkbox"
                      checked={Boolean(quant.config.allowReal)}
                      onChange={e => { quant.setConfig({ allowReal: e.target.checked }); setWatchError(''); }}
                      disabled={quant.armed}
                    />
                    <span>I understand Quant Auto-Trade can submit real-money Touch / No Touch orders on my active real account.</span>
                  </label>
                )}

                {watchError && (
                  <div className="quant-banner is-error">
                    <Icon name="warning" size={13} />
                    <span>{watchError}</span>
                  </div>
                )}

                <div className="quant-watch__cta">
                  <button
                    type="button"
                    className={`quant-arm-btn ${quant.armed ? 'is-armed' : quant.config.mode === 'trade' ? 'is-trade' : ''}`}
                    onClick={handleToggleArm}
                  >
                    <Icon name={quant.armed ? 'pause' : 'zap'} size={14} />
                    {quant.armed
                      ? 'DISARM'
                      : quant.config.mode === 'trade'
                        ? 'ARM AUTO-TRADE'
                        : 'ARM WATCH'}
                  </button>
                  <button
                    type="button"
                    className="quant-check-btn"
                    onClick={quant.runWatchCheck}
                    disabled={!quant.armed || quant.busy}
                    title="Run a watch evaluation right now"
                  >
                    Check now
                  </button>
                </div>

                <p className="quant-note">
                  Quant combines deterministic confluence filters with AI review. It is not a forecast and does not guarantee winning trades. Session arming resets on reload, logout, or account switch.
                </p>
              </div>
            )}

            {quant.tab === 'actions' && (
              <div className="quant-actions">
                {quant.actions.length === 0 ? (
                  <div className="quant-empty">
                    <Icon name="sparkles" size={20} />
                    <strong>No actions yet</strong>
                    <p>Commands executed from Chat, Watch evaluations, and broker responses appear here.</p>
                  </div>
                ) : (
                  quant.actions.map(entry => (
                    <div key={entry.id} className={`quant-action ${entry.ok ? 'is-ok' : 'is-err'}`}>
                      <div className="quant-action__top">
                        <span className={`quant-badge ${entry.ok ? 'is-ok' : 'is-err'}`}>
                          {entry.ok ? 'OK' : 'ERR'}
                        </span>
                        <strong>{entry.name.replace(/_/g, ' ')}</strong>
                        <span className="quant-source">{entry.source}</span>
                        <span className="quant-action__time mono">{formatTime(entry.at)}</span>
                      </div>
                      <p>{entry.message}</p>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </section>
      )}

      <button
        type="button"
        className={`quant-fab ${quant.open ? 'is-open' : ''} is-${statusKind}`}
        onClick={quant.toggleOpen}
        aria-label={quant.open ? 'Close Quant assistant' : 'Open Quant assistant'}
        aria-expanded={quant.open}
      >
        <Icon name={quant.open ? 'close' : 'sparkles'} size={16} />
        <span className="quant-fab__label">Quant</span>
        {quant.armed && <span className={`quant-fab__dot is-${statusKind}`} aria-hidden="true" />}
        {!quant.open && quant.unread > 0 && (
          <span className="quant-fab__badge">{quant.unread > 9 ? '9+' : quant.unread}</span>
        )}
      </button>
    </>
  );
}
