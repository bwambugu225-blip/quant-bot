import React from 'react';
import { SYMBOLS, SYMBOL_GROUPS, pipSize, symbolInfo } from '../lib/symbols.js';

// Left watchlist: every synthetic index, grouped by family, with a live price
// and the change since the start of the imported window. Clicking a row selects
// that market for the chart and the trade desk.
export default function Watchlist({ store, tick, selected, onSelect }) {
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

  return (
    <aside className="watch">
      <div className="watch__head">
        <span>Markets</span>
        <span className="watch__count">{SYMBOLS.length}</span>
      </div>
      <div className="watch__scroll">
        {SYMBOL_GROUPS.map(g => {
          const items = SYMBOLS.filter(s => s.group === g.id);
          if (!items.length) return null;
          return (
            <div className="watch__group" key={g.id}>
              <div className="watch__label">{g.label}</div>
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
                    <span className="watch__name">{s.name}</span>
                    <span className="watch__px">{r.price != null ? r.price.toFixed(dec) : '—'}</span>
                    <span className={`watch__chg ${cls}`}>{r.chg == null ? '' : `${r.chg >= 0 ? '+' : ''}${r.chg.toFixed(2)}%`}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
