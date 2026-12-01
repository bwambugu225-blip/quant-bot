import React from 'react';
import { Modal } from './Modals.jsx';
import { getGroqKey, GROQ_MODEL } from '../lib/groq.js';

// The key stays in this browser (or comes from VITE_GROQ_API_KEY at build time);
// it is never written to the repository or sent anywhere except Groq.
export default function GroqSettings({ onClose, onSave }) {
  const [key, setKey] = React.useState(() => getGroqKey());
  const [show, setShow] = React.useState(false);
  const save = () => { onSave(key.trim()); onClose(); };
  return (
    <Modal title="Groq AI" onClose={onClose} width={520}>
      <div className="groq-set">
        <p className="groq-set__lede">
          Groq is the only AI provider in the terminal: the chart read and the trading assistant both
          use it. Analysis is cached per closed bar and throttled to one call every 20s; chat calls are
          spaced as well, so the rate limit is not hammered.
        </p>
        <label className="field">
          <span className="field__lbl">Groq API key</span>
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
          Model <b>{GROQ_MODEL}</b> · stored locally · deploy with <code>VITE_GROQ_API_KEY</code> to prefill.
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
