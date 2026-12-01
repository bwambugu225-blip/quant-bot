import React from 'react';
import { getGroqKey } from '../lib/groq.js';
import { assistantWithFallback } from '../lib/aiEngine.js';

const QUICK = [
  'What is the chart saying?',
  'Switch to EUR/USD and 1m',
  'Show RSI on the chart',
  'Set a 1% barrier above spot',
];

export default function ChatPanel({ open, mobileDocked = false, onClose, context, candles = [], setup = null, onAction, onOpenSettings }) {
  const [messages, setMessages] = React.useState(() => ([
    { role: 'assistant', content: 'AI assistant ready (Groq → Gemini fallback → Local offline). Ask about the chart or configure markets, indicators and tickets.' },
  ]));
  const [text, setText] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState(null);
  const [activeProvider, setActiveProvider] = React.useState(() => (getGroqKey() ? 'groq' : 'gemini'));
  const apiRef = React.useRef([]);
  const endRef = React.useRef(null);
  const contextRef = React.useRef(context);

  React.useEffect(() => { contextRef.current = context; }, [context]);
  React.useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [messages, busy]);
  if (!open) return null;

  const run = async (userText) => {
    const key = getGroqKey();
    const clean = String(userText || '').trim();
    if (!clean || busy) return;
    setText('');
    setError(null);
    setBusy(true);
    const userMsg = { role: 'user', content: clean };
    setMessages(prev => [...prev, { role: 'user', content: clean }]);
    apiRef.current = [...apiRef.current, userMsg];
    try {
      let res = await assistantWithFallback({
        key,
        messages: apiRef.current,
        context: contextRef.current,
        candles,
        setup,
      });
      setActiveProvider(res.provider);
      let reply = res.reply;
      let guard = 0;
      while (reply?.tool_calls?.length && guard < 2) {
        guard += 1;
        const toolMessages = [];
        const executedSummaries = [];
        for (const call of reply.tool_calls) {
          const name = call.function?.name;
          let args = {};
          try { args = JSON.parse(call.function?.arguments || '{}'); } catch { args = {}; }
          const result = await onAction(name, args);
          if (result?.message) executedSummaries.push(result.message);
          toolMessages.push({
            role: 'tool',
            name,
            tool_call_id: call.id,
            content: JSON.stringify(result ?? { ok: true }),
          });
        }
        apiRef.current = [...apiRef.current, reply, ...toolMessages];
        if (res.provider === 'local') {
          reply = { role: 'assistant', content: executedSummaries.join(' ') || 'Updated terminal.' };
          break;
        }
        res = await assistantWithFallback({
          key,
          messages: apiRef.current,
          context: contextRef.current,
          candles,
          setup,
        });
        setActiveProvider(res.provider);
        reply = res.reply;
      }
      const content = String(reply?.content || 'Done.');
      apiRef.current = [...apiRef.current, { role: 'assistant', content }];
      setMessages(prev => [...prev, { role: 'assistant', content }]);
    } catch (e) {
      const msg = e?.message || 'Assistant request failed.';
      setError(msg);
      setMessages(prev => [...prev, { role: 'assistant', content: msg, error: true }]);
    } finally {
      setBusy(false);
    }
  };

  const providerBadge = activeProvider === 'groq'
    ? 'GROQ'
    : activeProvider === 'gemini'
      ? 'GEMINI FALLBACK'
      : 'LOCAL OFFLINE';

  return (
    <section className={`chat${mobileDocked ? ' chat--mobile-docked' : ''}`} aria-label="AI trading assistant">
      <header className="chat__head">
        <span className="chat__eyebrow">AI ASSISTANT</span>
        <span className={`chat__model is-${activeProvider}`}>{providerBadge}</span>
        {!getGroqKey() && (
          <button className="chat__keybtn" onClick={onOpenSettings} type="button" title="Configure optional Groq key">Groq key</button>
        )}
        {!mobileDocked && (
          <button className="chat__x" onClick={onClose} type="button" title="Close assistant" aria-label="Close assistant">×</button>
        )}
      </header>
      <div className="chat__messages">
        {messages.map((m, i) => (
          <div key={i} className={`chat__msg is-${m.role}${m.error ? ' is-error' : ''}`}>{m.content}</div>
        ))}
        {busy && <div className="chat__msg is-assistant is-busy">Analyzing the tape…</div>}
        <div ref={endRef} />
      </div>
      <div className="chat__quick">
        {QUICK.map(q => (
          <button key={q} type="button" disabled={busy} onClick={() => run(q)}>{q}</button>
        ))}
      </div>
      {error && <div className="chat__error">{error}</div>}
      <form className="chat__form" onSubmit={e => { e.preventDefault(); run(text); }}>
        <input
          value={text}
          onChange={e => setText(e.target.value)}
          placeholder="Ask or command (works online & offline)…"
          disabled={busy}
        />
        <button className="btn btn--primary btn--sm" type="submit" disabled={busy || !text.trim()}>Send</button>
      </form>
    </section>
  );
}
