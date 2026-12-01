import React from 'react';

// Small execution gate for the Groq read. It never decides the direction on its
// own; it only turns a fresh model read into a Touch / No Touch order when the
// trader has armed it and every risk check in `aiTrader.js` passes.
export default function AiAutoPanel({
  enabled, plan, confidence = 72, trades = 0, maxTrades = 3, distance = null,
  hasKey = false, onToggle = () => {}, onConfidence = () => {}, onDistance = () => {}, onReset = () => {}, onOpenAi = () => {},
}) {
  const status = !hasKey
    ? 'Connect Groq to arm AI auto.'
    : !enabled
      ? 'Off — arm it to let Groq trade a fresh read.'
      : (plan?.reason || 'Watching the selected chart.');
  const armed = enabled && hasKey;
  return (
    <section className={`ai-auto${armed ? ' is-on' : ''}`}>
      <div className="ai-auto__head">
        <span className="ai-auto__tag">AI AUTO</span>
        <span className={`ai-auto__state${plan?.ok ? ' is-armed' : ''}`}>{armed ? (plan?.ok ? 'READY' : 'WATCHING') : 'OFF'}</span>
        <button className={`ai-auto__toggle${enabled ? ' is-on' : ''}`} onClick={onToggle} type="button">
          {enabled ? 'DISARM' : 'ARM'}
        </button>
      </div>
      <div className="ai-auto__line">{status}</div>
      {enabled && (
        <div className="ai-auto__controls">
          <label className="ai-auto__conf">
            <span>MIN CONF</span>
            <input type="range" min="50" max="95" step="1" value={confidence} onChange={e => onConfidence(+e.target.value)} />
            <b>{confidence}%</b>
          </label>
          <label className="ai-auto__dist">
            <span>DIST</span>
            <input type="number" min="0.05" step="0.05" value={distance ?? ''} placeholder="auto" onChange={e => onDistance(e.target.value === '' ? null : +e.target.value)} />
            <span>%</span>
          </label>
          <span className="ai-auto__count">{trades}/{maxTrades} trades</span>
          <button className="ai-auto__reset" onClick={onReset} type="button">RESET</button>
        </div>
      )}
      <div className="ai-auto__hint">
        {hasKey ? 'Touch / No Touch only · one contract at a time · confidence-gated' : 'No key set'}
        {!hasKey && <button className="ai-auto__connect" onClick={onOpenAi} type="button">CONNECT</button>}
      </div>
    </section>
  );
}
