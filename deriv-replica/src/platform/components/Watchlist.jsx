import React from 'react';
import Icon from './Icon.jsx';
import { fmtPrice, fmtPct, pctClass, sparkPath } from '../format.js';

function Spark({ values, up }) {
  const d = sparkPath(values, 46, 18, 1.5);
  if (!d) return <span className="spark spark--empty" />;
  return (
    <svg className={`spark ${up ? 'spark--up' : 'spark--down'}`} width="46" height="18" viewBox="0 0 46 18" aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function Watchlist({ groups, watch, symbol, onSelect, search, onSearch }) {
  const [collapsed, setCollapsed] = React.useState({});
  const [showAll, setShowAll] = React.useState(false);
  const q = search.trim().toLowerCase();
  const filtered = React.useMemo(() => groups.map(g => {
    const matches = q
      ? g.items.filter(s => s.name?.toLowerCase().includes(q) || s.symbol?.toLowerCase().includes(q))
      : g.items;
    const items = q || showAll
      ? matches
      : matches.filter(s => watch.has(s.symbol) || s.symbol === symbol);
    return { ...g, items, total: g.items.length };
  }).filter(g => g.items.length), [groups, q, showAll, watch, symbol]);
  const total = groups.reduce((n, g) => n + g.items.length, 0);

  const toggle = market => setCollapsed(prev => ({ ...prev, [market]: !prev[market] }));

  return (
    <aside className="watchlist">
      <div className="watchlist__head">
        <div className="watchlist__title">
          <span>Watchlist</span>
          <button
            type="button"
            className={`watchlist__mode ${showAll ? 'is-on' : ''}`}
            onClick={() => setShowAll(v => !v)}
            title={showAll ? 'Show only live markets' : 'Show every market'}
          >
            {showAll ? 'All' : 'Live'}
          </button>
          <span className="muted">{total} markets</span>
        </div>
        <label className="search-field">
          <Icon name="search" size={14} />
          <input
            value={search}
            onChange={e => onSearch(e.target.value)}
            placeholder="Search markets"
            spellCheck="false"
            aria-label="Search markets"
          />
          {search ? (
            <button type="button" className="search-field__clear" onClick={() => onSearch('')} aria-label="Clear search">
              <Icon name="close" size={12} />
            </button>
          ) : null}
        </label>
      </div>
      <div className="watchlist__body">
        {filtered.map(group => {
          const isCollapsed = collapsed[group.market] && !q;
          return (
            <section className="watch-group" key={group.market}>
              <button type="button" className="watch-group__head" onClick={() => toggle(group.market)}>
                <span className={`watch-group__chev ${isCollapsed ? '' : 'is-open'}`}><Icon name="right" size={12} /></span>
                <span className="watch-group__label">{group.label}</span>
                <span className="watch-group__count">
                  {group.items.length === group.total ? group.total : `${group.items.length}/${group.total}`}
                </span>
              </button>
              {!isCollapsed ? (
                <div className="watch-group__rows">
                  {group.items.map(s => {
                    const snap = watch.get(s.symbol);
                    const price = snap?.price;
                    const change = snap?.change;
                    const active = s.symbol === symbol;
                    return (
                      <button
                        type="button"
                        key={s.symbol}
                        className={`watch-row ${active ? 'is-active' : ''} ${s.open === false ? 'is-closed' : ''}`}
                        onClick={() => onSelect(s.symbol)}
                        title={`${s.name} (${s.symbol})${s.open === false ? ' — market closed' : ''}`}
                      >
                        <span className="watch-row__main">
                          <span className="watch-row__name">{s.name}</span>
                          <span className="watch-row__code">
                            {s.symbol}
                            {s.open === false ? <em>CLOSED</em> : null}
                          </span>
                        </span>
                        <Spark values={snap?.spark} up={(change ?? 0) >= 0} />
                        <span className="watch-row__quote">
                          <span className="watch-row__price">{price != null ? fmtPrice(price, s.decimals) : '—'}</span>
                          <span className={`watch-row__chg ${pctClass(change)}`}>{change != null ? fmtPct(change) : '—'}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </section>
          );
        })}
        {!filtered.length ? <div className="watchlist__empty">No markets match “{search}”.</div> : null}
      </div>
      <div className="watchlist__foot">
        <span><span className="status-dot status-dot--live" /> Deriv public feed</span>
        <span className="muted">2H change · activity proxy</span>
      </div>
    </aside>
  );
}
