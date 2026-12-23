import React from 'react';
import Icon from './Icon.jsx';
import { fmtPrice, fmtPct, fmtNumber, pctClass, fmtCompact } from '../format.js';

const biasColor = bias => (bias === 'bullish' ? 'var(--up)' : bias === 'bearish' ? 'var(--down)' : 'var(--amber)');
const biasIcon = bias => (bias === 'bullish' ? 'up' : bias === 'bearish' ? 'down' : 'minus');

function Gauge({ score, grade, bias }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score || 0));
  return (
    <div className="gauge">
      <svg width="92" height="92" viewBox="0 0 92 92">
        <circle cx="46" cy="46" r={r} fill="none" stroke="var(--line-soft)" strokeWidth="8" />
        <circle
          cx="46" cy="46" r={r} fill="none"
          stroke={biasColor(bias)}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={`${(pct / 100) * c} ${c}`}
          transform="rotate(-90 46 46)"
        />
      </svg>
      <div className="gauge__center">
        <strong>{score ?? '—'}</strong>
        <span>{grade || '—'}</span>
      </div>
    </div>
  );
}

function Factor({ label, score, text }) {
  const pct = Math.round(((score || 0) + 1) * 50);
  return (
    <div className="factor">
      <div className="factor__head"><span>{label}</span><strong>{text}</strong></div>
      <div className="factor__bar"><span style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

function LevelRow({ label, price, last, side, decimals, onAddAlert }) {
  const dist = price && last ? ((price - last) / last) * 100 : null;
  return (
    <div className={`level-row level-row--${side}`}>
      <span className="level-row__label">{label}</span>
      <span className="level-row__price">{fmtPrice(price, decimals)}</span>
      <span className={`level-row__dist ${pctClass(dist)}`}>{dist != null ? fmtPct(dist) : '—'}</span>
      {onAddAlert ? (
        <button type="button" className="icon-btn icon-btn--xs" onClick={() => onAddAlert({ side: side === 'resistance' ? 'above' : 'below', price })} title="Alert at this level">
          <Icon name="bell" size={12} />
        </button>
      ) : null}
    </div>
  );
}

export default function RightRail({ analysis, multi, symbolInfo, decimals, lastPrice, dayChange, dayHigh, dayLow, onAddAlert, onSelectTf }) {
  const conf = analysis?.confluence;
  const levels = analysis?.levels;
  const stats = analysis?.stats;
  const agg = multi?.aggregate;
  const patterns = analysis?.patterns || [];
  const divergences = analysis?.divergences || [];
  const support = levels?.support?.slice(0, 3) || [];
  const resistance = levels?.resistance?.slice(0, 3) || [];

  return (
    <aside className="rail">
      <section className="rail-card rail-card--confluence">
        <div className="rail-card__head">
          <div>
            <h3>Confluence</h3>
            <span>Deterministic read</span>
          </div>
          <span className={`pill pill--${conf?.bias || 'neutral'}`}>{conf?.bias || 'warming up'}</span>
        </div>
        <div className="gauge-row">
          <Gauge score={conf?.score} grade={conf?.grade} bias={conf?.bias} />
          <div className="gauge-meta">
            <div className="gauge-meta__row"><span>Trend</span><strong>{conf?.trend?.label || '—'}</strong></div>
            <div className="gauge-meta__row"><span>Momentum</span><strong>{conf?.momentum?.label || '—'}</strong></div>
            <div className="gauge-meta__row"><span>Volatility</span><strong>{conf?.volatility?.label || '—'}</strong></div>
            <div className="gauge-meta__row"><span>MTF align</span><strong>{agg ? `${agg.alignment}%` : '—'}</strong></div>
          </div>
        </div>
        <div className="factors">
          <Factor label="Trend" score={conf?.trend?.score} text={conf?.trend?.label || '—'} />
          <Factor label="Momentum" score={conf?.momentum?.score} text={conf?.momentum?.label || '—'} />
          <Factor label="Structure" score={conf?.structure?.score} text={conf?.structure?.label || '—'} />
          <Factor label="Flow" score={conf?.volume?.score} text={conf?.volume?.label || '—'} />
        </div>
        <p className="rail-note">{conf?.reasons?.[0] || 'Waiting for enough candles to score the market.'}</p>
      </section>

      <section className="rail-card">
        <div className="rail-card__head"><h3>Snapshot</h3><span>{symbolInfo?.symbol}</span></div>
        <div className="snapshot-grid">
          <div><span>Last</span><strong>{fmtPrice(lastPrice, decimals)}</strong></div>
          <div><span>Day</span><strong className={pctClass(dayChange)}>{fmtPct(dayChange)}</strong></div>
          <div><span>High</span><strong>{fmtPrice(dayHigh, decimals)}</strong></div>
          <div><span>Low</span><strong>{fmtPrice(dayLow, decimals)}</strong></div>
          <div><span>ATR</span><strong>{fmtPrice(analysis?.snap?.atr, decimals)}</strong></div>
          <div><span>ATR %</span><strong>{conf?.volatility?.atrPct != null ? `${conf.volatility.atrPct.toFixed(2)}%` : '—'}</strong></div>
          <div><span>Range</span><strong>{stats?.rangePct != null ? `${stats.rangePct.toFixed(2)}%` : '—'}</strong></div>
          <div><span>Activity</span><strong>{fmtCompact(stats?.volume)}</strong></div>
        </div>
      </section>

      {analysis?.pa?.micro ? (
        <section className="rail-card">
          <div className="rail-card__head">
            <div>
              <h3>Microstructure</h3>
              <span>{analysis.pa.phase || 'structure'}</span>
            </div>
            <span className={`pill pill--${analysis.pa.alignment === 'aligned' ? (analysis.pa.structure === 'up' ? 'bullish' : analysis.pa.structure === 'down' ? 'bearish' : 'neutral') : 'neutral'}`}>
              {analysis.pa.alignment || 'ranging'}
            </span>
          </div>
          <div className="snapshot-grid">
            <div><span>Swing / Int</span><strong>{`${analysis.pa.structure || '—'} / ${analysis.pa.internalStructure || '—'}`}</strong></div>
            <div><span>Range pos</span><strong>{analysis.pa.dealingRange ? `${analysis.pa.dealingRange.zone} ${analysis.pa.dealingRange.positionPct}%` : '—'}</strong></div>
            <div><span>Order block</span><strong>{analysis.pa.orderBlock ? `${analysis.pa.orderBlock.kind}${analysis.pa.micro.inOb ? ' · tap' : ''}` : 'none'}</strong></div>
            <div><span>FVG</span><strong>{analysis.pa.fvg ? `${analysis.pa.fvg.kind} · ${Math.round((analysis.pa.fvg.fillPct || 0) * 100)}%` : 'none'}</strong></div>
            <div><span>Liquidity</span><strong>{analysis.pa.liquidityPools?.recentSweep ? analysis.pa.liquidityPools.recentSweep.kind.replace('_', ' ') : analysis.pa.liquidityPools?.nearestPool ? `${analysis.pa.liquidityPools.nearestPool.label} ${fmtPrice(analysis.pa.liquidityPools.nearestPool.level, decimals)}` : 'none'}</strong></div>
            <div><span>Orderflow</span><strong>{analysis.pa.micro.candle ? `${analysis.pa.micro.candle.orderflow} · ${analysis.pa.micro.candle.displacementAtr}ATR` : '—'}</strong></div>
          </div>
          {analysis.pa.wickBreak && !analysis.pa.bos ? (
            <p className="rail-note">Wick poke {analysis.pa.wickBreak.dir === 'up' ? 'above high' : 'below low'} rejected without body close.</p>
          ) : analysis.pa.bos ? (
            <p className="rail-note">{analysis.pa.bos.fresh ? 'Fresh' : 'Active'} close BOS {analysis.pa.bos.dir} at {fmtPrice(analysis.pa.bos.level, decimals)} ({analysis.pa.bos.displacementAtr} ATR).</p>
          ) : null}
        </section>
      ) : null}

      <section className="rail-card">
        <div className="rail-card__head"><h3>Key levels</h3><span>pivots + volume</span></div>
        <div className="levels">
          {resistance.length ? <div className="levels__label">Resistance</div> : null}
          {resistance.map((l, i) => (
            <LevelRow key={`r${i}`} label={`R${i + 1}`} price={l.price} last={lastPrice} side="resistance" decimals={decimals} onAddAlert={onAddAlert} />
          ))}
          {levels?.pivots?.p ? <LevelRow label="Pivot" price={levels.pivots.p} last={lastPrice} side="pivot" decimals={decimals} onAddAlert={onAddAlert} /> : null}
          {levels?.vwap ? <LevelRow label="VWAP" price={levels.vwap} last={lastPrice} side="pivot" decimals={decimals} onAddAlert={onAddAlert} /> : null}
          {levels?.poc ? <LevelRow label="POC" price={levels.poc} last={lastPrice} side="pivot" decimals={decimals} onAddAlert={onAddAlert} /> : null}
          {support.length ? <div className="levels__label">Support</div> : null}
          {support.map((l, i) => (
            <LevelRow key={`s${i}`} label={`S${i + 1}`} price={l.price} last={lastPrice} side="support" decimals={decimals} onAddAlert={onAddAlert} />
          ))}
          {!resistance.length && !support.length ? <p className="empty-line">Levels build after a few confirmed swings.</p> : null}
        </div>
      </section>

      <section className="rail-card">
        <div className="rail-card__head"><h3>Patterns</h3><span>{patterns.length + divergences.length}</span></div>
        <div className="signal-list">
          {patterns.map((p, i) => (
            <div className="signal-row" key={`p${i}`}>
              <span className={`signal-dot signal-dot--${p.direction}`} />
              <span className="signal-row__name">{p.name}</span>
              <span className={`signal-row__badge signal-row__badge--${p.direction}`}>{p.direction}</span>
              <span className="signal-row__score">{p.strength}</span>
            </div>
          ))}
          {divergences.map((d, i) => (
            <div className="signal-row" key={`d${i}`}>
              <span className={`signal-dot signal-dot--${d.kind}`} />
              <span className="signal-row__name">{d.indicator} divergence</span>
              <span className={`signal-row__badge signal-row__badge--${d.kind}`}>{d.kind}</span>
              <span className="signal-row__score">—</span>
            </div>
          ))}
          {!patterns.length && !divergences.length ? <p className="empty-line">No high-signal patterns in the last bars.</p> : null}
        </div>
      </section>

      <section className="rail-card">
        <div className="rail-card__head"><h3>Multi-timeframe</h3><span>{agg ? `${agg.score}/100` : 'scanning'}</span></div>
        <div className="mtf-mini">
          {(multi?.rows || []).map(row => {
            const c = row.analysis?.confluence;
            return (
              <button type="button" className="mtf-mini__row" key={row.id} onClick={() => onSelectTf(row.id)} title={`Open ${row.label}`}>
                <span className="mtf-mini__tf">{row.label}</span>
                <span className={`mtf-mini__bias ${c?.bias || 'neutral'}`}><Icon name={biasIcon(c?.bias)} size={11} /> {c?.bias || '—'}</span>
                <span className="mtf-mini__score">{c?.score ?? '—'}</span>
                <span className="mtf-mini__rsi">RSI {row.analysis?.snap?.rsi != null ? fmtNumber(row.analysis.snap.rsi, 1) : '—'}</span>
              </button>
            );
          })}
          {multi?.loading ? <p className="empty-line">Scanning timeframes…</p> : null}
        </div>
      </section>
      <p className="rail-disclaimer"><Icon name="info" size={13} /> Confluence is a statistical filter, not a forecast. Activity is a range proxy.</p>
    </aside>
  );
}
