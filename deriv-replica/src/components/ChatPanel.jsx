import React from 'react';
import { assistantTurn, getGroqKey, GroqError } from '../lib/groq.js';

const QUICK = [
  'What is the chart saying?',
  'Switch to EUR/USD and 1m',
  'Show RSI on the chart',
  'Set a 1% barrier above spot',
];

export default function ChatPanel({ open, onClose, context, onAction, onOpenSettings }) {
  const [messages, setMessages] = React.useState(() => ([
    { role: 'assistant', content: 'Groq assistant ready. Ask about the chart or set up markets, studies and the ticket.' },
  ]));
  const [text, setText] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState(null);
  const apiRef = React.useRef([]);
  const endRef = React.useRef(null);
  const contextRef = React.useRef(context);

  React.useEffect(() => { contextRef.current = context; }, [context]);
  React.useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [messages, busy]);
  if (!open) return null;

  const run = async (userText) => {
    const key = getGroqKey();
    if (!key) { onOpenSettings(); return; }
    const clean = String(userText || '').trim();
    if (!clean || busy) return;
    setText('');
    setError(null);
    setBusy(true);
    const userMsg = { role: 'user', content: clean };
    setMessages(prev => [...prev, { role: 'user', content: clean }]);
    apiRef.current = [...apiRef.current, userMsg];
    try {
      let reply = await assistantTurn({ key, messages: apiRef.current, context: contextRef.current });
      let guard = 0;
      while (reply?.tool_calls?.length && guard < 2) {
        guard += 1;
        const toolMessages = [];
        for (const call of reply.tool_calls) {
          const name = call.function?.name;
          let args = {};
          try { args = JSON.parse(call.function?.arguments || '{}'); } catch { args = {}; }
          const result = await onAction(name, args);
          toolMessages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: JSON.stringify(result ?? { ok: true }),
          });
        }
        apiRef.current = [...apiRef.current, reply, ...toolMessages];
        reply = await assistantTurn({ key, messages: apiRef.current, context: contextRef.current });
      }
      const content = String(reply?.content || 'Done.');
      apiRef.current = [...apiRef.current, { role: 'assistant', content }];
      setMessages(prev => [...prev, { role: 'assistant', content }]);
    } catch (e) {
      const msg = e instanceof GroqError ? e.message : 'Groq request failed.';
      setError(msg);
      setMessages(prev => [...prev, { role: 'assistant', content: msg, error: true }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="chat" aria-label="Groq trading assistant">
      <header className="chat__head">
        <span className="chat__eyebrow">GROQ ASSISTANT</span>
        <span className="chat__model">tool-enabled</span>
        <button className="chat__x" onClick={onClose} type="button" title="Close assistant">×</button>
      </header>
      <div className="chat__messages">
        {messages.map((m, i) => (
          <div key={i} className={`chat__msg is-${m.role}${m.error ? ' is-error' : ''}`}>{m.content}</div>
        ))}
        {busy && <div className="chat__msg is-assistant is-busy">Reading the tape…</div>}
        <div ref={endRef} />
      </div>
      {!getGroqKey() && (
        <button className="chat__connect" onClick={onOpenSettings} type="button">Connect Groq API key</button>
      )}
      <div className="chat__quick">
        {QUICK.map(q => (
          <button key={q} type="button" disabled={busy || !getGroqKey()} onClick={() => run(q)}>{q}</button>
        ))}
      </div>
      {error && <div className="chat__error">{error}</div>}
      <form className="chat__form" onSubmit={e => { e.preventDefault(); run(text); }}>
        <input
          value={text}
          onChange={e => setText(e.target.value)}
          placeholder={getGroqKey() ? 'Ask or instruct…' : 'Connect a Groq key first'}
          disabled={busy}
        />
        <button className="btn btn--primary btn--sm" type="submit" disabled={busy || !text.trim()}>Send</button>
      </form>
    </section>
  );
}
