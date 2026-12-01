import React from 'react';
import { SYMBOLS, SYMBOL_GROUPS, pipSize, symbolInfo } from '../lib/symbols.js';

// Left watchlist: every supported Deriv market, grouped by asset class, with a
// live price and the change since the start of the imported window. Clicking a
// row selects that market for the chart and the trade desk.
export default function Watchlist({ store, tick, selected, aiWatch = [], onSelect, onCollapse }) {
  const [q, setQ] = React.useState('');
  const rows = React.useMemo(() => {
    return SYMBOLS.map(s => {
      const price = store.lastPrice(s.sym);
      const open = store.openPrice(s.sym);
      const chg = open && price ? ((price - open) / open) * 100 : null;
      return { ...s, price, chg };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, tick]);

  const bySym = new Map(rows.map(r => [r.sym, r]));
  const needle = q.trim().toLowerCase();

  return (
    <aside className="watch">
      <div className="watch__head">
        <div>
          <div className="watch__eyebrow">DERIV MARKETS</div>
          <div className="watch__title">Markets <span>{SYMBOLS.length}</span></div>
        </div>
        <button className="watch__collapse" onClick={onCollapse} type="button" title="Hide markets" aria-label="Hide markets">‹</button>
      </div>
      <div className="watch__search">
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search markets" aria-label="Search markets" />
        {q && <button onClick={() => setQ('')} type="button" aria-label="Clear search">×</button>}
      </div>
      {!needle && aiWatch.length > 0 && (
        <div className="watch__ai">
          <div className="watch__ai-head"><span>AI WATCH</span><span>setup scan</span></div>
          {aiWatch.map(r => (
            <button
              key={r.sym}
              className={`watch__ai-row${selected === r.sym ? ' is-active' : ''}`}
              onClick={() => onSelect(r.sym)}
              type="button"
              title={`${r.name} · ${r.state} · ${r.reason}`}
            >
              <span className="watch__ai-name">{r.name.replace(/ Index$/, '')}</span>
              <span className={`watch__ai-side ${r.bias === 'up' ? 'is-up' : 'is-down'}`}>{r.bias === 'up' ? 'LONG' : 'SHORT'}</span>
              <span className="watch__ai-score">{r.quality}%</span>
            </button>
          ))}
        </div>
      )}
      <div className="watch__scroll">
        {SYMBOL_GROUPS.map(g => {
          const items = SYMBOLS.filter(s => s.group === g.id && (!needle || s.name.toLowerCase().includes(needle) || s.sym.toLowerCase().includes(needle)));
          if (!items.length) return null;
          return (
            <div className="watch__group" key={g.id}>
              <div className="watch__label">{g.label}<span>{items.length}</span></div>
              {items.map(s => {
                const r = bySym.get(s.sym) || {};
                const dec = pipSize(s.sym);
                const cls = r.chg == null ? 'is-flat' : r.chg > 0 ? 'is-up' : r.chg < 0 ? 'is-down' : 'is-flat';
                return (
                  <button
                    key={s.sym}
                    className={`watch__row${selected === s.sym ? ' is-active' : ''}`}
                    onClick={() => onSelect(s.sym)}
                    type="button"
                    title={symbolInfo(s.sym).name}
                  >
                    <span className="watch__name">{s.name.replace(/ Index$/, '')}</span>
                    <span className="watch__px">{r.price != null ? r.price.toFixed(dec) : '—'}</span>
                    <span className={`watch__chg ${cls}`}>{r.chg == null ? '' : `${r.chg >= 0 ? '+' : ''}${r.chg.toFixed(2)}%`}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
        {needle && ![...bySym.keys()].some(k => k.toLowerCase().includes(needle) || (symbolInfo(k).name || '').toLowerCase().includes(needle)) && (
          <div className="watch__empty">No market matches “{q}”.</div>
        )}
      </div>
    </aside>
  );
}
