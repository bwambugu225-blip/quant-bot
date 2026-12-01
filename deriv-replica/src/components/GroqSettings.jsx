import React from 'react';
import { Modal } from './Modals.jsx';
import { getGroqKey, GROQ_MODEL } from '../lib/groq.js';

// Groq key stays in this browser (or VITE_GROQ_API_KEY at build time).
// When Groq is rate-limited or unset, Gemini runs server-side as automatic
// fallback; when offline, the deterministic Local AI engine takes over.
export default function GroqSettings({ onClose, onSave }) {
  const [key, setKey] = React.useState(() => getGroqKey());
  const [show, setShow] = React.useState(false);
  const save = () => { onSave(key.trim()); onClose(); };
  return (
    <Modal title="AI Engine & Groq Key" onClose={onClose} width={520}>
      <div className="groq-set">
        <p className="groq-set__lede">
          SYNTH DESK runs a 3-tier AI cascade: <b>Groq</b> is primary when a key is configured;{' '}
          <b>Gemini</b> takes over automatically on rate limits or when no Groq key is set; and{' '}
          <b>Local Quant AI</b> keeps chart reads and assistant commands working offline.
        </p>
        <label className="field">
          <span className="field__lbl">Optional Groq API key</span>
          <div className="field__unit">
            <input
              type={show ? 'text' : 'password'}
              value={key}
              onChange={e => setKey(e.target.value)}
              placeholder="gsk_…"
              autoComplete="off"
              spellCheck="false"
            />
            <button className="pick" type="button" onClick={() => setShow(v => !v)}>{show ? 'Hide' : 'Show'}</button>
          </div>
        </label>
        <div className="groq-set__meta">
          Primary <b>{GROQ_MODEL}</b> · Rate-limit fallback <b>Gemini 4 Hydrogen</b> · Offline <b>Local Quant v2</b>.
        </div>
        <div className="groq-set__actions">
          <button className="btn btn--primary" onClick={save} type="button">Save key</button>
          <button className="btn btn--ghost" onClick={() => { setKey(''); onSave(''); }} type="button">Clear</button>
          <button className="btn btn--ghost" onClick={onClose} type="button">Cancel</button>
        </div>
      </div>
    </Modal>
  );
}
