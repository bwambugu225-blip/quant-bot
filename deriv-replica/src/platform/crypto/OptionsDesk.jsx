import React from 'react';
import { fmtPct, fmtPrice } from '../format.js';
import { useOptions } from './useOptions.js';

function money(value) {
  return fmtPrice(value, Math.abs(value) >= 100 ? 2 : 2);
}

function vol(value) {
  return `${(value * 100).toFixed(1)}%`;
}

function pp(value) {
  return `${value >= 0 ? '+' : ''}${(value * 100).toFixed(1)} pp`;
}

function Chip({ children, tone: chipTone = 'neutral' }) {
  return <span className={`oracle-chip oracle-chip--${chipTone}`}>{children}</span>;
}

function Metric({ label, value, hint = null, tone: metricTone = '' }) {
  return (
    <div className={`oracle-metric ${metricTone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      {hint ? <em>{hint}</em> : null}
    </div>
  );
}

function legLabel(leg) {
  const side = leg.qty > 0 ? '+' : '';
  return `${side}${leg.qty} ${leg.type.toUpperCase()} ${money(leg.strike)} @ ${money(leg.premium)}`;
}

function strategyTone(strategy) {
  if (strategy.kind === 'short-vol') return 'purple';
  if (strategy.kind === 'long-vol') return 'up';
  if (strategy.kind === 'bullish') return 'up';
  if (strategy.kind === 'bearish') return 'down';
  return 'neutral';
}

function StrategyCard({ strategy, best = false }) {
  const unlimited = strategy.unboundedProfit;
  return (
    <section className={`oracle-card options-strategy ${best ? 'is-best' : ''} ${strategy.qualified ? 'is-qualified' : ''}`}>
      <header className="oracle-card__head">
        <div>
          <span className="oracle-kicker">{strategy.kind.replace('-', ' ').toUpperCase()}</span>
          <h3>{strategy.label}</h3>
        </div>
        <div className="options-strategy__badges">
          <Chip tone={strategy.qualified ? 'live' : 'warn'}>{strategy.qualified ? 'TRADE' : 'WATCH'}</Chip>
          <Chip tone={strategyTone(strategy)}>{strategy.score}</Chip>
        </div>
      </header>
      <div className="options-strategy__legs">
        {strategy.legs.map(leg => (
          <span key={`${leg.type}-${leg.strike}-${leg.qty}`} className={leg.qty > 0 ? 'is-long' : 'is-short'}>
            {legLabel(leg)}
          </span>
        ))}
      </div>
      <div className="options-strategy__stats">
        <Metric label="POP" value={`${(strategy.pop * 100).toFixed(0)}%`} hint="model distribution" tone={strategy.pop >= 0.55 ? 'up' : ''} />
        <Metric label="EV" value={money(strategy.ev)} hint={`${(strategy.edgePct >= 0 ? '+' : '')}${strategy.edgePct.toFixed(1)}% edge`} tone={strategy.ev >= 0 ? 'up' : 'down'} />
        <Metric label="Max profit" value={unlimited ? 'Unlimited' : money(strategy.maxProfit)} hint="at expiry" tone="up" />
        <Metric label="Max loss" value={money(Math.abs(strategy.maxLoss))} hint="defined risk" tone="down" />
      </div>
      <p className="options-strategy__thesis">{strategy.thesis}</p>
      <div className="options-strategy__foot">
        <span>BE {strategy.breakevens.length ? strategy.breakevens.map(value => money(value)).join(' · ') : '—'}</span>
        <span>R:R {strategy.rewardRisk == null ? 'Unlimited' : strategy.rewardRisk.toFixed(2)} · IV {vol(strategy.marketIv)} · model {vol(strategy.modelSigma)}</span>
      </div>
    </section>
  );
}

function SkewChart({ rows, spot, atmStrike }) {
  const calls = rows.filter(row => row.type === 'call').sort((a, b) => a.strike - b.strike);
  const puts = rows.filter(row => row.type === 'put').sort((a, b) => a.strike - b.strike);
  const all = [...calls, ...puts];
  if (!all.length) return <p className="oracle-note">No option quotes for this expiry.</p>;
  const W = 560;
  const H = 156;
  const P = 22;
  const minStrike = Math.min(...all.map(row => row.strike));
  const maxStrike = Math.max(...all.map(row => row.strike));
  const minIv = Math.min(...all.map(row => row.iv));
  const maxIv = Math.max(...all.map(row => row.iv));
  const spanX = maxStrike - minStrike || 1;
  const spanY = maxIv - minIv || 1;
  const x = strike => P + ((strike - minStrike) / spanX) * (W - P * 2);
  const y = iv => H - P - ((iv - minIv) / spanY) * (H - P * 2);
  const line = list => list.map((row, index) => `${index ? 'L' : 'M'}${x(row.strike).toFixed(1)},${y(row.iv).toFixed(1)}`).join(' ');
  return (
    <div className="options-skew">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Implied volatility by strike">
        <line x1={P} x2={W - P} y1={H - P} y2={H - P} className="options-skew__axis" />
        <line x1={P} x2={P} y1={P} y2={H - P} className="options-skew__axis" />
        <line x1={x(spot)} x2={x(spot)} y1={P} y2={H - P} className="options-skew__spot" />
        {atmStrike ? <line x1={x(atmStrike)} x2={x(atmStrike)} y1={P} y2={H - P} className="options-skew__atm" /> : null}
        <path d={line(calls)} className="options-skew__line is-call" />
        <path d={line(puts)} className="options-skew__line is-put" />
        <text x={x(spot)} y={H - 5} textAnchor="middle" className="options-skew__label">SPOT</text>
        <text x={P} y={H - 5} textAnchor="start" className="options-skew__label">{money(minStrike)}</text>
        <text x={W - P} y={H - 5} textAnchor="end" className="options-skew__label">{money(maxStrike)}</text>
        <text x={P + 4} y={P + 9} className="options-skew__label">{vol(maxIv)}</text>
      </svg>
      <div className="options-skew__legend">
        <span><i className="is-call" /> calls</span>
        <span><i className="is-put" /> puts</span>
        <span>IV by strike · {rows.length} quotes</span>
      </div>
    </div>
  );
}

function TermStructure({ expiries, selected, onSelect }) {
  const rows = expiries.slice(0, 8);
  if (!rows.length) return null;
  return (
    <div className="options-term">
      {rows.map(row => (
        <button
          type="button"
          key={row.expiry}
          className={`options-term__row ${row.expiry === selected ? 'is-active' : ''}`}
          onClick={() => onSelect(row.expiry)}
        >
          <span>{row.dte.toFixed(1)}D</span>
          <strong>{vol(row.atmIv)}</strong>
          <span>{row.skew == null ? '—' : `${row.skew.toFixed(1)} pp`}</span>
          <span>{Math.round(row.openInterest).toLocaleString('en-US')} OI</span>
        </button>
      ))}
    </div>
  );
}

function ChainTable({ rows, spot }) {
  const byStrike = new Map();
  for (const row of rows) {
    if (!byStrike.has(row.strike)) byStrike.set(row.strike, { strike: row.strike });
    const entry = byStrike.get(row.strike);
    entry[row.type] = row;
  }
  const strikes = [...byStrike.values()].sort((a, b) => a.strike - b.strike);
  const atmIndex = strikes.reduce((best, row, index) => (
    Math.abs(row.strike - spot) < Math.abs(strikes[best].strike - spot) ? index : best
  ), 0);
  const visible = strikes.slice(Math.max(0, atmIndex - 7), Math.min(strikes.length, atmIndex + 8));
  return (
    <div className="options-chain">
      <div className="options-chain__head">
        <span>CALL IV</span><span>CALL $</span><span>STRIKE</span><span>PUT $</span><span>PUT IV</span>
      </div>
      {visible.map(row => (
        <div className={`options-chain__row ${Math.abs(row.strike - spot) < 1e-9 ? 'is-atm' : ''}`} key={row.strike}>
          <span>{row.call ? vol(row.call.iv) : '—'}</span>
          <span>{row.call ? money(row.call.mid) : '—'}</span>
          <strong>{money(row.strike)}</strong>
          <span>{row.put ? money(row.put.mid) : '—'}</span>
          <span>{row.put ? vol(row.put.iv) : '—'}</span>
        </div>
      ))}
    </div>
  );
}

export default function OptionsDesk({ bundles = {} }) {
  const [currency, setCurrency] = React.useState('BTC');
  const candles = bundles[currency.toLowerCase()]?.candles || [];
  const options = useOptions({ currency, candles });
  const model = options.model;
  const summary = options.summary;
  const expiryRows = summary?.expiries || [];
  const selectedRow = expiryRows.find(row => row.expiry === options.expiry) || null;
  const chainRows = options.chain.filter(row => row.expiry === options.expiry);

  return (
    <div className="options-desk">
      <div className="options-top">
        <div className="options-top__intro">
          <span className="oracle-kicker">OPTIONS LAB</span>
          <h2>Defined-risk volatility model</h2>
          <p>Black-Scholes fair value, implied vs realized volatility and probability-weighted structures. No naked risk.</p>
        </div>
        <div className="options-top__right">
          <div className="options-ccy" role="group" aria-label="Option currency">
            {['BTC', 'ETH'].map(item => (
              <button
                type="button"
                key={item}
                className={currency === item ? 'is-active' : ''}
                onClick={() => setCurrency(item)}
              >
                {item}
              </button>
            ))}
          </div>
          <div className="options-top__stats">
            <span><em>SPOT</em> {options.spot ? money(options.spot) : '—'}</span>
            <span><em>ATM IV</em> {selectedRow ? vol(selectedRow.atmIv) : '—'}</span>
            <span><em>EXPIRY</em> {selectedRow ? `${selectedRow.dte.toFixed(1)}D` : '—'}</span>
            <span><em>FEED</em> {options.phase === 'ready' ? 'LIVE' : options.phase.toUpperCase()}</span>
          </div>
          <button type="button" className="oracle-btn oracle-btn--ghost" onClick={options.refresh} disabled={options.phase === 'loading'}>
            SYNC
          </button>
        </div>
      </div>

      {options.phase === 'loading' && !model ? (
        <section className="oracle-card options-empty">
          <span className="oracle-kicker">LOADING CHAIN</span>
          <h3>Reading the Deribit option surface…</h3>
          <p className="oracle-note">Instruments, mark IV and open interest are pulled from the public Deribit API.</p>
        </section>
      ) : options.error && !model ? (
        <section className="oracle-card options-empty">
          <span className="oracle-kicker">CHAIN UNAVAILABLE</span>
          <h3>{options.error}</h3>
          <button type="button" className="oracle-btn" onClick={options.refresh}>Retry chain</button>
        </section>
      ) : model ? (
        <>
          <section className={`oracle-card options-verdict options-verdict--${model.verdict === 'SELL PREMIUM' ? 'sell' : model.verdict === 'BUY PREMIUM' ? 'buy' : 'wait'}`}>
            <header className="oracle-card__head">
              <div>
                <span className="oracle-kicker">VOLATILITY VERDICT</span>
                <h3>{model.verdict}</h3>
              </div>
              <div className="options-verdict__badges">
                <Chip tone={model.verdict === 'SELL PREMIUM' ? 'purple' : model.verdict === 'BUY PREMIUM' ? 'live' : 'warn'}>{model.verdict}</Chip>
                <Chip tone="cool">{model.dte.toFixed(1)}D</Chip>
              </div>
            </header>
            <div className="options-verdict__grid">
              <Metric label="ATM IV" value={vol(model.iv)} hint="market, annualized" />
              <Metric label="Realized 7D" value={vol(model.rv)} hint="hourly closes" />
              <Metric label="Model vol" value={vol(model.modelSigma)} hint="75% RV + 25% IV" />
              <Metric label="Vol risk premium" value={pp(model.vrp)} hint="IV − model" tone={model.vrp >= 0 ? 'up' : 'down'} />
              <Metric label="Expected move" value={`±${money(model.expectedMove)}`} hint="one sigma" />
              <Metric label="25Δ skew" value={model.skew == null ? '—' : `${model.skew.toFixed(1)} pp`} hint="put IV − call IV" />
            </div>
            <p className="options-verdict__narrative">
              {model.verdict === 'SELL PREMIUM'
                ? `Implied volatility is ${(model.vrp * 100).toFixed(1)} vol points above the model estimate. The desk only sells premium through defined-risk structures.`
                : model.verdict === 'BUY PREMIUM'
                  ? `Implied volatility is ${Math.abs(model.vrp * 100).toFixed(1)} vol points below the model estimate. The desk only buys convexity with a capped debit.`
                  : 'Implied volatility and the model estimate are within five vol points. There is no volatility edge, so the correct output is to stand aside.'}
            </p>
          </section>

          <div className="options-layout">
            <div className="options-main">
              <section className="oracle-card options-best">
                <header className="oracle-card__head">
                  <div>
                    <span className="oracle-kicker">MODEL STRUCTURE</span>
                    <h3>{model.recommended ? model.recommended.label : 'No structure clears every gate'}</h3>
                  </div>
                  <Chip tone={model.recommended ? 'live' : 'warn'}>{model.recommended ? 'TRADE' : 'STAND ASIDE'}</Chip>
                </header>
                {model.recommended ? (
                  <StrategyCard strategy={model.recommended} best />
                ) : model.strategies[0] ? (
                  <>
                    <p className="oracle-note">
                      Best relative structure is shown for context. It does not clear positive EV, probability and score together, so it is not a trade.
                    </p>
                    <StrategyCard strategy={model.strategies[0]} />
                  </>
                ) : <p className="oracle-note">No liquid strikes for this expiry.</p>}
              </section>

              <section className="oracle-card">
                <header className="oracle-card__head">
                  <div><span className="oracle-kicker">STRATEGY BOARD</span><h3>Defined-risk structures</h3></div>
                  <Chip tone="cool">{model.strategies.length} CANDIDATES</Chip>
                </header>
                <div className="options-strategies">
                  {model.strategies.map(strategy => <StrategyCard strategy={strategy} key={strategy.label} />)}
                </div>
              </section>

              <section className="oracle-card">
                <header className="oracle-card__head">
                  <div><span className="oracle-kicker">SURFACE</span><h3>Implied volatility by strike</h3></div>
                  <Chip tone="cool">{chainRows.length} QUOTES</Chip>
                </header>
                <SkewChart rows={chainRows} spot={model.spot} atmStrike={model.atmStrike} />
              </section>

              <section className="oracle-card">
                <header className="oracle-card__head">
                  <div><span className="oracle-kicker">CHAIN</span><h3>Selected expiry</h3></div>
                  <Chip tone="cool">{selectedRow ? `${selectedRow.dte.toFixed(1)}D` : '—'}</Chip>
                </header>
                <ChainTable rows={chainRows} spot={model.spot} />
              </section>
            </div>

            <aside className="options-side">
              <section className="oracle-sidecard">
                <header><span className="oracle-kicker">EXPIRIES</span><strong>Term structure</strong></header>
                <TermStructure expiries={expiryRows} selected={options.expiry} onSelect={options.setExpiry} />
              </section>
              <section className="oracle-sidecard">
                <header><span className="oracle-kicker">MODEL</span><strong>How the edge is measured</strong></header>
                <p className="oracle-note">
                  Black-Scholes gives the fair value of each leg at the model volatility. The market&apos;s mark IV is compared with a
                  7-day realized-vol estimate. Positive VRP favors selling premium; negative VRP favors buying convexity.
                </p>
                <p className="oracle-note">
                  Every structure is defined-risk. Max loss is the debit paid or the spread width minus the credit. POP and EV are
                  integrated over a lognormal terminal distribution; they are model estimates, not promises.
                </p>
              </section>
              <section className="oracle-sidecard">
                <header><span className="oracle-kicker">RISK</span><strong>What can still go wrong</strong></header>
                <p className="oracle-note">
                  Crypto can gap, exchanges can halt, and realized volatility can exceed the model. The desk never assumes a perfect
                  hedge, never sells naked options and never uses leverage.
                </p>
              </section>
            </aside>
          </div>
        </>
      ) : (
        <section className="oracle-card options-empty">
          <span className="oracle-kicker">NO CHAIN</span>
          <h3>The option chain did not return a usable surface.</h3>
          <button type="button" className="oracle-btn" onClick={options.refresh}>Retry chain</button>
        </section>
      )}
    </div>
  );
}
