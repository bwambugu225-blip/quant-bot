import React from 'react';
import Icon from './Icon.jsx';
import { indicatorMeta } from '../indicatorCatalog.js';
import { indicatorMatrix } from '../analysis.js';
import { fmtPrice, fmtPct, fmtNumber, pctClass, fmtTime } from '../format.js';

const TABS = [
  { id: 'indicators', label: 'Indicators', icon: 'sliders' },
  { id: 'mtf', label: 'Multi-TF', icon: 'layers' },
  { id: 'ai', label: 'AI analysis', icon: 'sparkles' },
  { id: 'alerts', label: 'Alerts', icon: 'bell' },
  { id: 'data', label: 'Data', icon: 'database' },
];

function AlertForm({ symbol, lastPrice, decimals, onAddAlert }) {
  const [side, setSide] = React.useState('above');
  const [price, setPrice] = React.useState('');
  const [note, setNote] = React.useState('');
  const display = price || (lastPrice != null ? Number(lastPrice).toFixed(decimals) : '');
  const submit = e => {
    e.preventDefault();
    const p = Number(display);
    if (!Number.isFinite(p)) return;
    onAddAlert({ side, price: p, note });
    setPrice('');
    setNote('');
  };
  return (
    <form className="alert-form" onSubmit={submit}>
      <div className="alert-form__symbol"><span className="symbol-dot" /> {symbol}</div>
      <select className="select select--compact" value={side} onChange={e => setSide(e.target.value)}>
        <option value="above">Crosses above</option>
        <option value="below">Crosses below</option>
      </select>
      <input className="input" type="number" step="any" value={display} onChange={e => setPrice(e.target.value)} aria-label="Alert price" />
      <input className="input input--wide" value={note} onChange={e => setNote(e.target.value)} placeholder="Note (optional)" />
      <button type="submit" className="btn btn--primary btn--sm"><Icon name="plus" size={13} /> Arm alert</button>
    </form>
  );
}

export default function BottomPanel({
  open, onToggle, tab, onTab,
  indicators, onRemoveIndicator, onOpenIndicators,
  multi, onSelectTf, analysis,
  alerts, onAddAlert, onRemoveAlert, symbol, lastPrice, decimals,
  logs, status, symbolInfo,
}) {
  const matrix = indicatorMatrix(analysis);
  const conf = analysis?.confluence;
  const levels = analysis?.levels;
  const smc = analysis?.smc;
  const tablistRef = React.useRef(null);
  React.useEffect(() => {
    tablistRef.current?.querySelector('.is-active')?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
  }, [tab]);
  return (
    <section className={`bottom ${open ? 'is-open' : ''}`}>
      <header className="bottom__tabs">
        <div className="bottom__tablist" role="tablist" ref={tablistRef}>
          {TABS.map(t => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={tab === t.id ? 'is-active' : ''}
              onClick={() => { onTab(t.id); if (!open) onToggle(); }}
            >
              <Icon name={t.icon} size={14} /> {t.label}
              {t.id === 'alerts' && alerts.length ? <span className="badge">{alerts.length}</span> : null}
              {t.id === 'indicators' && indicators.length ? <span className="badge">{indicators.length}</span> : null}
            </button>
          ))}
        </div>
        <button type="button" className="icon-btn icon-btn--sm" onClick={onToggle} title={open ? 'Collapse panel' : 'Expand panel'}>
          <Icon name={open ? 'chevron' : 'chevron'} size={15} className={open ? 'rot-180' : ''} />
        </button>
      </header>
      {open ? (
        <div className="bottom__body">
          {tab === 'indicators' ? (
            <div className="bottom-indicators">
              <div className="bottom__section-head">
                <h3>Active studies</h3>
                <button type="button" className="btn btn--soft btn--sm" onClick={onOpenIndicators}><Icon name="plus" size={13} /> Add indicator</button>
              </div>
              <div className="indicator-chips">
                {indicators.map(ind => {
                  const meta = indicatorMeta(ind.id);
                  return (
                    <div className="indicator-pill" key={ind.key}>
                      <span className="indicator-pill__name">{meta?.label || ind.id}</span>
                      <span className="indicator-pill__params">{(ind.params || []).join(', ') || '—'}</span>
                      <span className="indicator-pill__pane">{ind.pane === 'candle' ? 'price' : 'pane'}</span>
                      <button type="button" className="icon-btn icon-btn--xs" onClick={() => onRemoveIndicator(ind.key)} title="Remove"><Icon name="close" size={12} /></button>
                    </div>
                  );
                })}
                {!indicators.length ? <p className="empty-line">No studies. Add EMA, Bollinger, RSI, MACD or a custom study.</p> : null}
              </div>
            </div>
          ) : null}

          {tab === 'mtf' ? (
            <div className="bottom-mtf">
              <div className="bottom__section-head">
                <h3>Timeframe confluence</h3>
                <span className="muted">{multi?.aggregate ? `${multi.aggregate.score}/100 · ${multi.aggregate.alignment}% aligned` : 'scanning'}</span>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr><th>TF</th><th>Bias</th><th>Score</th><th>Trend</th><th>Momentum</th><th>RSI</th><th>MACD</th><th>Change</th><th>Pattern</th></tr>
                  </thead>
                  <tbody>
                    {(multi?.rows || []).map(row => {
                      const c = row.analysis?.confluence;
                      return (
                        <tr key={row.id} onClick={() => onSelectTf(row.id)} className="is-clickable">
                          <td className="mono">{row.label}</td>
                          <td><span className={`pill pill--${c?.bias || 'neutral'}`}>{c?.bias || '—'}</span></td>
                          <td className="mono">{c?.score ?? '—'}</td>
                          <td>{c?.trend?.label || '—'}</td>
                          <td>{c?.momentum?.label || '—'}</td>
                          <td className="mono">{row.analysis?.snap?.rsi != null ? fmtNumber(row.analysis.snap.rsi, 1) : '—'}</td>
                          <td className={`mono ${pctClass(row.analysis?.snap?.macd?.hist)}`}>{row.analysis?.snap?.macd?.hist != null ? fmtNumber(row.analysis.snap.macd.hist, 2) : '—'}</td>
                          <td className={`mono ${pctClass(row.analysis?.stats?.change)}`}>{fmtPct(row.analysis?.stats?.change)}</td>
                          <td>{row.analysis?.patterns?.[0]?.name || '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {multi?.loading ? <p className="empty-line">Scanning timeframes…</p> : null}
            </div>
          ) : null}

          {tab === 'ai' ? (
            <div className="bottom-ai">
              <div className="ai-columns">
                <section className="ai-col">
                  <h3>Confluence read</h3>
                  <div className="ai-scoreline">
                    <strong>{conf?.score ?? '—'}</strong>
                    <span className={`pill pill--${conf?.bias || 'neutral'}`}>{conf?.bias || 'warming up'}</span>
                    <span className="muted">grade {conf?.grade || '—'}</span>
                  </div>
                  <ul className="reason-list">
                    {(conf?.reasons || ['Waiting for enough candles.']).map((r, i) => <li key={i}>{r}</li>)}
                  </ul>
                  <div className="pa-grid">
                    <div><span>State</span><strong>{analysis?.pa?.state || '—'}</strong></div>
                    <div><span>Structure</span><strong>{analysis?.pa?.structure || '—'}</strong></div>
                    <div><span>Regime</span><strong>{analysis?.pa?.regime || '—'}</strong></div>
                    <div><span>Quality</span><strong>{analysis?.pa?.quality ?? '—'}</strong></div>
                  </div>
                </section>
                <section className="ai-col">
                  <h3>Indicator matrix</h3>
                  <div className="table-wrap table-wrap--short">
                    <table className="data-table data-table--compact">
                      <thead><tr><th>Study</th><th>Value</th><th>State</th></tr></thead>
                      <tbody>
                        {matrix.map(row => (
                          <tr key={row.name}>
                            <td>{row.name}</td>
                            <td className="mono">{typeof row.value === 'number' ? fmtNumber(row.value, 2) : row.value ?? '—'}</td>
                            <td>{row.state ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
                <section className="ai-col">
                  <h3>Levels & signals</h3>
                  <div className="ai-levels">
                    {(levels?.resistance || []).slice(0, 3).map((l, i) => <div key={`r${i}`}><span>R{i + 1}</span><strong>{fmtPrice(l.price, decimals)}</strong></div>)}
                    {levels?.pivots?.p ? <div><span>Pivot</span><strong>{fmtPrice(levels.pivots.p, decimals)}</strong></div> : null}
                    {levels?.vwap ? <div><span>VWAP</span><strong>{fmtPrice(levels.vwap, decimals)}</strong></div> : null}
                    {(levels?.support || []).slice(0, 3).map((l, i) => <div key={`s${i}`}><span>S{i + 1}</span><strong>{fmtPrice(l.price, decimals)}</strong></div>)}
                  </div>
                  <div className="ai-signals">
                    {(analysis?.patterns || []).slice(0, 3).map((p, i) => <span key={`p${i}`} className={`pill pill--${p.direction}`}>{p.name}</span>)}
                    {(analysis?.divergences || []).slice(0, 2).map((d, i) => <span key={`d${i}`} className={`pill pill--${d.kind}`}>{d.indicator} {d.kind}</span>)}
                  </div>
                  <p className="rail-note">Deterministic pivot and indicator confluence. Not a forecast.</p>
                </section>
              </div>
              {smc?.ready ? (
                <section className="smc-card">
                  <div className="smc-card__head">
                    <h3>Smart SMC</h3>
                    <span className={`pill pill--${smc.bias || 'neutral'}`}>{smc.bias || 'neutral'} · {smc.score}</span>
                    <span className="smc-card__grade">{smc.grade}</span>
                  </div>
                  <div className="smc-grid">
                    <div><span>Structure</span><strong>{smc.choch ? `CHoCH ${smc.choch.dir}` : smc.bos ? `BOS ${smc.bos.dir}` : smc.structure}</strong></div>
                    <div><span>Order block</span><strong>{smc.orderBlock ? `${smc.orderBlock.kind} · ${smc.orderBlock.state}` : '—'}</strong></div>
                    <div><span>Location</span><strong>{smc.location?.zone || '—'} {smc.location ? `${Math.round(smc.location.position * 100)}%` : ''}</strong></div>
                    <div><span>Liquidity</span><strong>{smc.liquidity?.nearestAbove ? `↑ ${fmtPrice(smc.liquidity.nearestAbove.price, decimals)}` : smc.liquidity?.nearestBelow ? `↓ ${fmtPrice(smc.liquidity.nearestBelow.price, decimals)}` : '—'}</strong></div>
                    <div><span>Plan</span><strong>{smc.plan?.side === 'touch' ? `Touch ${smc.plan.direction}` : smc.plan?.side === 'no_touch' ? `No Touch ${smc.plan.direction}` : 'Wait'}</strong></div>
                    <div><span>Invalidation</span><strong>{smc.plan?.invalidation != null ? fmtPrice(smc.plan.invalidation, decimals) : '—'}</strong></div>
                  </div>
                  <p className="smc-card__reason">{smc.plan?.reason || smc.narrative}</p>
                  <div className="smc-card__tags">
                    {(smc.reasons || []).slice(0, 3).map((reason, i) => <span key={i}>{reason}</span>)}
                  </div>
                </section>
              ) : null}
            </div>
          ) : null}

          {tab === 'alerts' ? (
            <div className="bottom-alerts">
              <AlertForm symbol={symbol} lastPrice={lastPrice} decimals={decimals} onAddAlert={onAddAlert} />
              <div className="alert-list">
                {alerts.map(a => (
                  <div className={`alert-row ${a.triggeredAt ? 'is-triggered' : ''}`} key={a.id}>
                    <span className="alert-row__symbol">{a.symbol}</span>
                    <span className={`alert-row__side ${a.side}`}>{a.side === 'above' ? '↑ above' : '↓ below'}</span>
                    <span className="alert-row__price">{fmtPrice(a.price, decimals)}</span>
                    <span className="alert-row__note">{a.note || '—'}</span>
                    <span className="alert-row__status">{a.triggeredAt ? `triggered ${fmtTime(a.triggeredAt)}` : 'armed'}</span>
                    <button type="button" className="icon-btn icon-btn--xs" onClick={() => onRemoveAlert(a.id)} title="Remove alert"><Icon name="trash" size={12} /></button>
                  </div>
                ))}
                {!alerts.length ? <p className="empty-line">No alerts. Arm one above; it fires on the live tick stream.</p> : null}
              </div>
            </div>
          ) : null}

          {tab === 'data' ? (
            <div className="bottom-data">
              <div className="data-grid">
                <div><span>Feed</span><strong>Deriv public</strong></div>
                <div><span>State</span><strong className={`state-${status?.state}`}>{status?.state || 'idle'}</strong></div>
                <div><span>Latency</span><strong>{status?.latency != null ? `${status.latency} ms` : '—'}</strong></div>
                <div><span>Symbol</span><strong>{symbolInfo?.symbol}</strong></div>
                <div><span>Market</span><strong>{symbolInfo?.market} / {symbolInfo?.submarket}</strong></div>
                <div><span>Pip size</span><strong>{symbolInfo?.pip ?? '—'}</strong></div>
                <div><span>Decimals</span><strong>{symbolInfo?.decimals ?? '—'}</strong></div>
                <div><span>Timeframes</span><strong>{multi?.rows?.length ?? 0} loaded</strong></div>
              </div>
              <div className="log-list">
                {logs.slice(0, 12).map(l => (
                  <div className={`log-row log-row--${l.level}`} key={l.id}>
                    <span className="log-row__time">{fmtTime(l.at, true)}</span>
                    <span className="log-row__level">{l.level}</span>
                    <span className="log-row__msg">{l.message}</span>
                  </div>
                ))}
                {!logs.length ? <p className="empty-line">No feed events yet.</p> : null}
              </div>
              <p className="rail-note">Candles come from the Deriv public WebSocket. Volume is a range-derived activity proxy. Drawings and alerts are stored locally in this browser.</p>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
