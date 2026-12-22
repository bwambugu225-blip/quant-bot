import React from 'react';
import Modal from './Modal.jsx';
import Icon from './Icon.jsx';
import { fmtPrice, marketLabel } from '../format.js';

export default function SymbolSearch({ open, onClose, groups, watch, onSelect, symbol }) {
  const [q, setQ] = React.useState('');
  const inputRef = React.useRef(null);
  React.useEffect(() => { if (open) setTimeout(() => inputRef.current?.focus(), 30); }, [open]);
  const query = q.trim().toLowerCase();
  const filtered = groups.map(g => ({
    ...g,
    items: query
      ? g.items.filter(s => `${s.name} ${s.symbol} ${s.submarket}`.toLowerCase().includes(query))
      : g.items,
  })).filter(g => g.items.length);
  const first = filtered[0]?.items[0];

  return (
    <Modal open={open} onClose={onClose} title="Markets" subtitle="Search the Deriv public universe by name or symbol." size="md">
      <label className="search-field search-field--wide">
        <Icon name="search" size={15} />
        <input
          ref={inputRef}
          value={q}
          onChange={e => setQ(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && first) { onSelect(first.symbol); onClose(); } }}
          placeholder="EURUSD, Gold, Volatility, BTC…"
          spellCheck="false"
        />
      </label>
      <div className="symbol-results">
        {filtered.map(g => (
          <section key={g.market} className="symbol-result-group">
            <div className="symbol-result-group__head">{marketLabel(g.market)} <span>{g.items.length}</span></div>
            {g.items.map(s => {
              const snap = watch.get(s.symbol);
              return (
                <button
                  type="button"
                  key={s.symbol}
                  className={`symbol-result ${s.symbol === symbol ? 'is-active' : ''}`}
                  onClick={() => { onSelect(s.symbol); onClose(); }}
                >
                  <span className="symbol-result__main">
                    <strong>{s.name}</strong>
                    <span>{s.symbol} · {s.submarket}{s.open === false ? ' · closed' : ''}</span>
                  </span>
                  <span className="symbol-result__price">
                    {snap?.price != null ? fmtPrice(snap.price, s.decimals) : '—'}
                  </span>
                </button>
              );
            })}
          </section>
        ))}
        {!filtered.length ? <p className="empty-line">No markets match “{q}”.</p> : null}
      </div>
    </Modal>
  );
}
