import React from 'react';
import Modal from './Modal.jsx';
import Icon from './Icon.jsx';
import { INDICATOR_CATALOG, INDICATOR_CATEGORIES, indicatorMeta } from '../indicatorCatalog.js';

export default function IndicatorModal({ open, onClose, indicators, onAdd, onRemove, onUpdate }) {
  const [q, setQ] = React.useState('');
  const [category, setCategory] = React.useState('All');
  const activeIds = new Set(indicators.map(i => i.id));
  const query = q.trim().toLowerCase();
  const list = INDICATOR_CATALOG.filter(i => {
    if (category !== 'All' && i.category !== category) return false;
    if (query && !`${i.label} ${i.id} ${i.hint}`.toLowerCase().includes(query)) return false;
    return true;
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Indicators"
      subtitle="Stack overlays on the price pane and oscillators in their own panes."
      size="lg"
    >
      <div className="indicator-modal">
        <section className="indicator-active">
          <div className="section-head">
            <h3>Active</h3>
            <span className="muted">{indicators.length} on chart</span>
          </div>
          {!indicators.length ? <p className="empty-line">No indicators yet.</p> : null}
          <div className="indicator-active__list">
            {indicators.map(ind => {
              const meta = indicatorMeta(ind.id);
              return (
                <div className={`indicator-chip ${ind.visible === false ? 'is-hidden' : ''}`} key={ind.key}>
                  <div className="indicator-chip__head">
                    <span className="indicator-chip__name">{meta?.label || ind.id}</span>
                    <span className="indicator-chip__pane">{ind.pane === 'candle' ? 'price' : 'pane'}</span>
                    <button type="button" className="icon-btn icon-btn--sm" onClick={() => onUpdate(ind.key, { visible: ind.visible === false })} title={ind.visible === false ? 'Show' : 'Hide'}>
                      <Icon name="eye" size={14} />
                    </button>
                    <button type="button" className="icon-btn icon-btn--sm" onClick={() => onRemove(ind.key)} title="Remove"><Icon name="trash" size={14} /></button>
                  </div>
                  <div className="indicator-chip__params">
                    {(ind.params || []).map((p, i) => (
                      <label key={i} className="param-field">
                        <span>P{i + 1}</span>
                        <input
                          type="number"
                          step="any"
                          value={p}
                          onChange={e => {
                            const next = (ind.params || []).slice();
                            next[i] = Number(e.target.value);
                            onUpdate(ind.key, { params: next });
                          }}
                        />
                      </label>
                    ))}
                    {!(ind.params || []).length ? <span className="muted">no parameters</span> : null}
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() => onUpdate(ind.key, { params: (meta?.params || []).slice() })}
                    >
                      reset
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="indicator-library">
          <div className="section-head">
            <h3>Library</h3>
            <span className="muted">{INDICATOR_CATALOG.length} studies</span>
          </div>
          <label className="search-field search-field--wide">
            <Icon name="search" size={14} />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search indicators" spellCheck="false" />
          </label>
          <div className="category-tabs">
            {['All', ...INDICATOR_CATEGORIES].map(c => (
              <button key={c} type="button" className={category === c ? 'is-active' : ''} onClick={() => setCategory(c)}>{c}</button>
            ))}
          </div>
          <div className="indicator-library__list">
            {list.map(item => {
              const added = activeIds.has(item.id);
              return (
                <div className="indicator-item" key={item.id}>
                  <div className="indicator-item__body">
                    <div className="indicator-item__title">
                      <strong>{item.label}</strong>
                      <span>{item.category}</span>
                    </div>
                    <p>{item.hint}</p>
                  </div>
                  <button
                    type="button"
                    className={`btn btn--xs ${added ? 'btn--ghost' : 'btn--primary'}`}
                    onClick={() => onAdd(item.id)}
                    disabled={added}
                  >
                    {added ? <><Icon name="check" size={13} /> Added</> : <><Icon name="plus" size={13} /> Add</>}
                  </button>
                </div>
              );
            })}
            {!list.length ? <p className="empty-line">No indicators match that search.</p> : null}
          </div>
        </section>
      </div>
    </Modal>
  );
}
