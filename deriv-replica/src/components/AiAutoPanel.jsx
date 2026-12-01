import React from 'react';

// Execution gate for AI Auto. Turns a fresh AI read (Groq primary, Gemini
// rate-limit fallback, or Local AI offline) into a Touch / No Touch order once
// the trader arms it and every risk check in `aiTrader.js` passes.
export default function AiAutoPanel({
  enabled, plan, confidence = 72, trades = 0, maxTrades = 3, distance = null,
  hasKey = false, aiProvider = 'local',
  onToggle = () => {}, onConfidence = () => {}, onDistance = () => {}, onReset = () => {}, onOpenAi = () => {},
}) {
  const engineName = aiProvider === 'groq' ? 'Groq' : aiProvider === 'gemini' ? 'Gemini fallback' : 'Local AI';
  const status = !enabled
    ? `Off — arm to auto-trade fresh ${engineName} reads.`
    : (plan?.reason || `Watching via ${engineName}.`);
  return (
    <section className={`ai-auto${enabled ? ' is-on' : ''}`}>
      <div className="ai-auto__head">
        <span className="ai-auto__tag">AI AUTO</span>
        <span className={`ai-auto__state${plan?.ok ? ' is-armed' : ''}`}>{enabled ? (plan?.ok ? 'READY' : 'WATCHING') : 'OFF'}</span>
        <span className="ai-auto__engine">{engineName}</span>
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
        <span>Touch / No Touch · 1 contract max · {hasKey ? 'Groq → Gemini → Local' : 'Gemini / Local active'}</span>
        {!hasKey && <button className="ai-auto__connect" onClick={onOpenAi} type="button">GROQ KEY</button>}
      </div>
    </section>
  );
}
