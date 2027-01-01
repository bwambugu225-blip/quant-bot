import React from 'react';
import CryptoChart from './CryptoChart.jsx';
import { useOptionsTerminal } from './useOptionsTerminal.js';
import { CRYPTO_MARKETS } from './marketCatalog.js';
import './optionsTerminal.css';

const TABS = [
  ['signal', 'SIGNAL'],
  ['flow', 'FORCED MOVE'],
  ['orderflow', 'ORDER FLOW'],
  ['chain', 'CHAIN'],
  ['strategies', 'STRUCTURES'],
  ['risk', 'RISK'],
  ['trades', 'TRADES'],
  ['backtest', 'VALIDATION'],
];

function fmt(value, decimals = 2) {
  if (!Number.isFinite(Number(value))) return '—';
  return Number(value).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function pct(value, decimals = 1) {
  if (!Number.isFinite(Number(value))) return '—';
  return `${(Number(value) * 100).toFixed(decimals)}%`;
}

function signedPct(value, decimals = 2) {
  if (!Number.isFinite(Number(value))) return '—';
  return `${Number(value) >= 0 ? '+' : ''}${(Number(value) * 100).toFixed(decimals)}%`;
}

function money(value, decimals = 2) {
  if (!Number.isFinite(Number(value))) return '—';
  return `$${fmt(value, decimals)}`;
}

function shortDate(ts) {
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: '2-digit' });
}

function Tag({ children, tone = 'neutral' }) {
  return <span className={`opt-tag opt-tag--${tone}`}>{children}</span>;
}

function Metric({ label, value, hint = null, tone = '' }) {
  return (
    <div className={`opt-metric ${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      {hint ? <em>{hint}</em> : null}
    </div>
  );
}

function ScoreBar({ label, value, weight }) {
  const safe = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <div className="opt-scorebar">
      <div className="opt-scorebar__head">
        <span>{label}<em>{Math.round(weight * 100)}%</em></span>
        <strong>{safe.toFixed(0)}</strong>
      </div>
      <div className="opt-scorebar__track"><i style={{ width: `${safe}%` }} /></div>
    </div>
  );
}

function Verdict({ signal }) {
  if (!signal) return null;
  const best = signal.best;
  const verdict = signal.verdict;
  const tone = verdict === 'SELL' ? 'sell' : verdict === 'CONDITIONAL' ? 'warn' : 'flat';
  return (
    <section className={`opt-verdict opt-verdict--${tone}`}>
      <div className="opt-verdict__top">
        <div>
          <span className="opt-kicker">SELL-ONLY DECISION</span>
          <h1>{verdict === 'SELL' ? 'SELL PREMIUM' : verdict === 'CONDITIONAL' ? 'CONDITIONAL' : 'STAND ASIDE'}</h1>
          <p>{best ? best.strategy : 'No structure clears the hard filters.'}</p>
        </div>
        <div className="opt-verdict__score">
          <strong>{best ? best.score.toFixed(1) : '0.0'}</strong>
          <span>/ 100</span>
        </div>
      </div>
      <div className="opt-verdict__tags">
        <Tag tone={best?.decision === 'STRONG SELL CANDIDATE' ? 'sell' : best?.decision === 'SELL CANDIDATE' ? 'cool' : best?.decision === 'CONDITIONAL' ? 'warn' : 'flat'}>
          {best?.decision || 'NO TRADE'}
        </Tag>
        <Tag tone="purple">SELL ONLY</Tag>
        {best ? <Tag tone="neutral">{best.riskClass} RISK</Tag> : null}
        {signal.micro?.enabled ? <Tag tone="cool">SMALL TF</Tag> : null}
        {signal.flow ? <Tag tone={signal.flow.bias === 'UP' || signal.flow.bias === 'DOWN' ? 'sell' : 'warn'}>{signal.flow.bias} FLOW</Tag> : null}
        {signal.eventChecked ? <Tag tone="cool">EVENT CHECKED</Tag> : <Tag tone="warn">EVENT UNCHECKED</Tag>}
      </div>
      {best ? (
        <div className="opt-verdict__grid">
          <Metric
            label={best.shortStrikes?.length > 1 ? 'Short strikes' : 'Short strike'}
            value={(best.shortStrikes?.length ? best.shortStrikes : [best.strike]).map(value => money(value, 0)).join(' / ')}
            hint={`${(best.shortTypes?.length ? best.shortTypes : [best.optionType]).join('+').toUpperCase()} · ${shortDate(best.expiry)}`}
          />
          <Metric label="Credit" value={money(best.credit)} hint={`${pct(best.iv)} IV`} />
          <Metric label="POP" value={pct(best.probabilityOfProfit, 0)} hint="model distribution" tone={best.probabilityOfProfit >= 0.6 ? 'up' : 'warn'} />
          <Metric label="EV" value={money(best.expectedValue)} hint={`${pct(best.returnOnRisk, 1)} on risk`} tone={best.expectedValue > 0 ? 'up' : 'down'} />
          <Metric label="Max loss" value={money(best.maxLoss)} hint="defined" tone="down" />
          <Metric label="Reward/risk" value={best.rewardRisk == null ? '—' : best.rewardRisk.toFixed(2)} hint="max profit / max loss" />
        </div>
      ) : null}
    </section>
  );
}

function MicroPanel({ signal }) {
  const micro = signal?.micro;
  if (!micro?.enabled) return null;
  return (
    <section className="opt-card">
      <header className="opt-card__head">
        <div><span className="opt-kicker">SMALL-TF EXECUTION</span><h3>{micro.timeframe.toUpperCase()} · {micro.horizonHours.toFixed(1)}h horizon</h3></div>
        <Tag tone="cool">FEW TRADES / DAY</Tag>
      </header>
      <div className="opt-vol-grid">
        <Metric label="Timeframe" value={micro.timeframe.toUpperCase()} hint={`${micro.timeframeHours.toFixed(2)}h bars`} />
        <Metric label="Expiry" value={`${micro.expiryHours.toFixed(1)}h`} hint="nearest listed expiry" />
        <Metric label="Expected move" value={money(micro.horizonMove, 0)} hint={`${pct(micro.horizonMovePct, 2)} over horizon`} />
        <Metric label="Breakeven distance" value={micro.breakevenDistancePct == null ? '—' : signedPct(micro.breakevenDistancePct, 2)} tone={micro.breakevenDistancePct == null ? '' : micro.breakevenDistancePct > 0 ? 'up' : 'down'} />
        <Metric label="Gamma / 1%" value={micro.gammaPer1Pct == null ? '—' : money(micro.gammaPer1Pct, 0)} hint="USD per contract" />
        <Metric label="Theta / hour" value={micro.thetaPerHour == null ? '—' : money(micro.thetaPerHour, 2)} hint="USD per contract" />
        <Metric label="Time stop" value={`${micro.timeStopHours.toFixed(1)}h`} hint="hard exit window" />
      </div>
      <p className="opt-note">Small-TF mode uses the selected chart interval for structure and the nearest listed daily expiry. Listed venues do not offer 5-minute options; the expiry is still measured in hours.</p>
    </section>
  );
}

function FlowPanel({ signal }) {
  const flow = signal?.flow;
  if (!flow) return <p className="opt-note">No option flow map for this expiry. The chain is too thin or has no open interest.</p>;
  const tone = flow.bias === 'UP' || flow.bias === 'DOWN' ? 'sell' : 'warn';
  return (
    <div className="opt-flow">
      <section className="opt-card">
        <header className="opt-card__head">
          <div><span className="opt-kicker">ESTIMATED DEALER FLOW</span><h3>Where dealer hedging can force a move</h3></div>
          <div className="opt-strategy__score"><strong>{flow.score.toFixed(0)}</strong><Tag tone={tone}>{flow.bias}</Tag></div>
        </header>
        <div className="opt-vol-grid">
          <Metric label="Gamma flip" value={flow.gammaFlip == null ? '—' : money(flow.gammaFlip, 0)} hint="dealer gamma zero" />
          <Metric label="Max pain" value={flow.maxPain == null ? '—' : money(flow.maxPain, 0)} hint="expiry magnet" />
          <Metric label="Call wall" value={flow.callWall == null ? '—' : money(flow.callWall, 0)} hint="largest call gamma" />
          <Metric label="Put wall" value={flow.putWall == null ? '—' : money(flow.putWall, 0)} hint="largest put gamma" />
          <Metric label="Net GEX" value={money(flow.netGex, 0)} hint="estimated USD gamma" tone={flow.netGex > 0 ? 'up' : 'down'} />
          <Metric label="Trigger" value={flow.trigger == null ? '—' : money(flow.trigger, 0)} hint="acceptance level" />
          <Metric label="Invalidation" value={flow.invalidation == null ? '—' : money(flow.invalidation, 0)} hint="flow flips" />
          <Metric label="Time stop" value={`${flow.timeStopHours.toFixed(1)}h`} hint={`${flow.dte.toFixed(2)}D expiry`} />
        </div>
        <p className="opt-flow__scenario">{flow.scenario}</p>
        <p className="opt-note">Estimated from open interest, not a dealer tape. This is a probabilistic pressure map, not a guarantee.</p>
      </section>
      <section className="opt-card">
        <header className="opt-card__head"><div><span className="opt-kicker">GAMMA LADDER</span><h3>Largest estimated gamma strikes</h3></div></header>
        <div className="opt-chain-wrap">
          <table className="opt-chain">
            <thead><tr><th>STRIKE</th><th>NET GAMMA</th><th>CALL OI</th><th>PUT OI</th><th>DISTANCE</th></tr></thead>
            <tbody>
              {flow.topStrikes.map(row => (
                <tr key={row.strike} className={Math.abs(row.distancePct) < 0.005 ? 'is-atm' : ''}>
                  <td className="opt-chain__strike">{money(row.strike, 0)}</td>
                  <td className={row.netGamma >= 0 ? 'is-up' : 'is-down'}>{money(row.netGamma, 0)}</td>
                  <td>{Math.round(row.callOi).toLocaleString()}</td>
                  <td>{Math.round(row.putOi).toLocaleString()}</td>
                  <td className={row.distancePct >= 0 ? 'is-up' : 'is-down'}>{signedPct(row.distancePct, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="opt-card">
        <header className="opt-card__head"><div><span className="opt-kicker">ASSUMPTIONS</span><h3>What this map can and cannot see</h3></div></header>
        <ul className="opt-limitations">
          {flow.assumptions.map(item => <li key={item}>{item}</li>)}
          {flow.limitations.map(item => <li key={item}>{item}</li>)}
        </ul>
      </section>
    </div>
  );
}

function timeAgo(ts, now = Date.now()) {
  const seconds = Math.max(0, Math.round((now - ts) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.round(minutes / 60)}h`;
}

function OrderFlowPanel({ flow }) {
  if (!flow) return <p className="opt-note">No option tape for this market yet. Deribit must report at least one recent option print.</p>;
  const bullish = flow.bias === 'BULLISH' || flow.bias === 'BUY FLOW';
  const bearish = flow.bias === 'BEARISH' || flow.bias === 'SELL FLOW';
  const tone = bullish ? 'sell' : bearish ? 'down' : 'warn';
  return (
    <div className="opt-flow">
      <section className="opt-card">
        <header className="opt-card__head">
          <div><span className="opt-kicker">LIVE ORDER FLOW</span><h3>Deribit taker tape, joined to chain delta</h3></div>
          <div className="opt-strategy__score"><strong>{flow.score.toFixed(0)}</strong><Tag tone={tone}>{flow.bias}</Tag></div>
        </header>
        <div className="opt-vol-grid">
          <Metric label="Net premium" value={money(flow.netPremium, 0)} hint={`${pct(flow.conviction, 1)} of gross`} tone={flow.netPremium >= 0 ? 'up' : 'down'} />
          <Metric label="Buy premium" value={money(flow.buyPremium, 0)} hint="aggressive buyers" tone="up" />
          <Metric label="Sell premium" value={money(flow.sellPremium, 0)} hint="aggressive sellers" tone="down" />
          <Metric label="Net delta" value={money(flow.netDeltaUsd, 0)} hint="USD delta flow" tone={flow.netDeltaUsd >= 0 ? 'up' : 'down'} />
          <Metric label="Call / put" value={flow.putCallRatio == null ? '—' : `${flow.putCallRatio.toFixed(2)}×`} hint="put premium / call premium" />
          <Metric label="Prints" value={flow.prints.toLocaleString()} hint={`${flow.windowMinutes}m window`} />
          <Metric label="Sweeps" value={flow.sweeps.toLocaleString()} hint="prints ≥ 10 contracts" />
          <Metric label="Coverage" value={pct(flow.coverage, 0)} hint="matched to live delta" />
        </div>
        <p className="opt-flow__scenario">
          {bullish
            ? `Aggressive call buying is leading the tape. Net premium is ${money(flow.netPremium, 0)} and net delta flow is ${money(flow.netDeltaUsd, 0)} over the last ${flow.windowMinutes} minutes.`
            : bearish
              ? `Aggressive selling or put buying is leading the tape. Net premium is ${money(flow.netPremium, 0)} and net delta flow is ${money(flow.netDeltaUsd, 0)} over the last ${flow.windowMinutes} minutes.`
              : `Buy and sell premium are balanced. Net premium is ${money(flow.netPremium, 0)} with ${money(flow.netDeltaUsd, 0)} net delta flow. Wait for a clean imbalance.`}
        </p>
        <p className="opt-note">This is the public trade tape, not dealer inventory. A taker buy is not proof a dealer sold. Large prints can be rolls, spreads or hedges.</p>
      </section>
      <section className="opt-card">
        <header className="opt-card__head"><div><span className="opt-kicker">LARGEST PRINTS</span><h3>Biggest premium prints in the window</h3></div></header>
        <div className="opt-chain-wrap">
          <table className="opt-chain opt-trades__table">
            <thead><tr><th>TIME</th><th>INSTRUMENT</th><th>SIDE</th><th>SIZE</th><th>PREMIUM</th><th>IV</th><th>DELTA</th></tr></thead>
            <tbody>
              {flow.topPrints.map(print => (
                <tr key={`${print.tradeId}-${print.timestamp}`}>
                  <td>{timeAgo(print.timestamp)}</td>
                  <td className="opt-chain__strike">{print.name}</td>
                  <td className={print.direction === 'buy' ? 'is-up' : 'is-down'}>{print.direction.toUpperCase()}</td>
                  <td>{fmt(print.amount, 2)}</td>
                  <td>{money(print.premiumUsd, 0)}</td>
                  <td>{print.iv == null ? '—' : pct(print.iv, 1)}</td>
                  <td>{print.delta == null ? '—' : print.delta.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="opt-card">
        <header className="opt-card__head"><div><span className="opt-kicker">FLOW BY STRIKE</span><h3>Where the tape is positioned</h3></div></header>
        <div className="opt-chain-wrap">
          <table className="opt-chain">
            <thead><tr><th>EXPIRY</th><th>STRIKE</th><th>NET PREMIUM</th><th>NET DELTA</th><th>PRINTS</th></tr></thead>
            <tbody>
              {flow.topStrikes.map(row => (
                <tr key={`${row.expiry}-${row.strike}`}>
                  <td>{shortDate(row.expiry)}</td>
                  <td className="opt-chain__strike">{money(row.strike, 0)}</td>
                  <td className={row.netPremium >= 0 ? 'is-up' : 'is-down'}>{money(row.netPremium, 0)}</td>
                  <td className={row.netDelta >= 0 ? 'is-up' : 'is-down'}>{money(row.netDelta, 0)}</td>
                  <td>{row.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="opt-card">
        <header className="opt-card__head"><div><span className="opt-kicker">ASSUMPTIONS</span><h3>What the tape can and cannot see</h3></div></header>
        <ul className="opt-limitations">
          {flow.assumptions.map(item => <li key={item}>{item}</li>)}
          {flow.limitations.map(item => <li key={item}>{item}</li>)}
        </ul>
      </section>
    </div>
  );
}

function ScorePanel({ report }) {
  if (!report) {
    return (
      <section className="opt-card">
        <header className="opt-card__head"><div><span className="opt-kicker">SCORE</span><h3>No scored structure</h3></div></header>
        <p className="opt-note">The chain loaded, but no sell structure has a positive, liquid, defined-risk profile. That is a valid output.</p>
      </section>
    );
  }
  const weights = {
    delta: 0.15, gamma: 0.15, vega: 0.20, theta: 0.15,
    iv: 0.10, pricing: 0.10, liquidity: 0.05, structure: 0.10,
  };
  const labels = {
    delta: 'DELTA / ASSIGNMENT', gamma: 'GAMMA RISK', vega: 'VEGA / VRP', theta: 'THETA CARRY',
    iv: 'IV RANK / PCTL', pricing: 'FAIR-VALUE GAP', liquidity: 'LIQUIDITY', structure: 'STRUCTURE / MOMENTUM',
  };
  return (
    <section className="opt-card">
      <header className="opt-card__head">
        <div><span className="opt-kicker">COMPOSITE SELL SCORE</span><h3>{report.strategy}</h3></div>
        <Tag tone={report.decision.includes('SELL') ? 'sell' : report.decision === 'CONDITIONAL' ? 'warn' : 'flat'}>{report.score.toFixed(1)}</Tag>
      </header>
      <div className="opt-scorebars">
        {Object.entries(weights).map(([key, weight]) => (
          <ScoreBar key={key} label={labels[key]} value={report.components?.[key]} weight={weight} />
        ))}
      </div>
    </section>
  );
}

function Ticket({ report, signal }) {
  if (!report) return null;
  const T = Math.max(report.dte / 365, 1e-8);
  return (
    <section className="opt-card">
      <header className="opt-card__head">
        <div><span className="opt-kicker">PROPOSED SELL</span><h3>{report.strategy}</h3></div>
        <Tag tone="cool">{report.expiryLabel} · {report.dte.toFixed(1)}D</Tag>
      </header>
      <div className="opt-legs">
        {report.legs.map(leg => (
          <div className={`opt-leg ${leg.qty < 0 ? 'is-short' : 'is-long'}`} key={`${leg.name}-${leg.qty}`}>
            <span>{leg.qty > 0 ? '+' : '−'}{Math.abs(leg.qty)} {leg.type.toUpperCase()}</span>
            <strong>{money(leg.strike, 0)}</strong>
            <em>{money(leg.premium * (report.multiplier || 1))}</em>
          </div>
        ))}
      </div>
      <div className="opt-ticket-grid">
        <Metric label="Credit" value={money(report.credit)} />
        <Metric label="Max profit" value={money(report.maxProfit)} tone="up" />
        <Metric label="Max loss" value={money(report.maxLoss)} tone="down" />
        <Metric label="Breakeven" value={report.breakevens.length ? report.breakevens.map(value => money(value, 0)).join(' / ') : '—'} />
        <Metric label="POP" value={pct(report.probabilityOfProfit, 0)} />
        <Metric label="Expected value" value={money(report.expectedValue)} tone={report.expectedValue > 0 ? 'up' : 'down'} />
        <Metric label="Size" value={`${report.sizing.contracts} contract${report.sizing.contracts === 1 ? '' : 's'}`} hint={`${money(report.sizing.totalMaxLoss)} at risk`} />
        <Metric label="Collateral" value={money(report.collateral)} hint="per contract" />
      </div>
      <div className="opt-greeks">
        {[['Δ', report.delta, 3], ['Γ', report.gamma, 6], ['ν', report.vega, 2], ['Θ', report.theta, 2], ['ρ', report.rho, 2]].map(([label, value, decimals]) => (
          <div key={label}><span>{label}</span><strong>{Number(value).toFixed(decimals)}</strong></div>
        ))}
      </div>
      <p className="opt-note">
        Model vol {pct(report.modelSigma)} · IV {pct(report.iv)} · fair {money(report.theoreticalFairValue)} · market {money(report.premium)} · mispricing {signedPct(report.mispricingPct)} · est. fees {money(report.fees)}.
      </p>
      {signal?.eventChecked ? null : (
        <p className="opt-warning">Macro-event check is unconfirmed. The engine caps the decision at CONDITIONAL until you confirm it.</p>
      )}
    </section>
  );
}

function Reasons({ report }) {
  if (!report) return null;
  return (
    <section className="opt-card opt-card--reasons">
      <header className="opt-card__head"><div><span className="opt-kicker">DECISION TRACE</span><h3>Why this signal exists</h3></div></header>
      <div className="opt-reasons">
        <div>
          <span className="opt-reasons__label opt-reasons__label--for">FOR</span>
          <ul>{report.reasonsFor.map(reason => <li key={reason}>{reason}</li>)}</ul>
        </div>
        <div>
          <span className="opt-reasons__label opt-reasons__label--against">AGAINST</span>
          <ul>{report.reasonsAgainst.map(reason => <li key={reason}>{reason}</li>)}</ul>
        </div>
      </div>
      {report.hardFilters.length ? (
        <div className="opt-hardfilters">
          <span>HARD FILTERS</span>
          <ul>{report.hardFilters.map(filter => <li key={filter}>{filter}</li>)}</ul>
        </div>
      ) : null}
    </section>
  );
}

function VolPanel({ signal }) {
  const vol = signal?.vol;
  if (!vol) return null;
  return (
    <section className="opt-card">
      <header className="opt-card__head"><div><span className="opt-kicker">VOLATILITY</span><h3>Is premium actually rich?</h3></div><Tag tone={vol.vrp > 0 ? 'sell' : 'warn'}>{vol.vrp > 0 ? 'VRP POSITIVE' : 'VRP NEGATIVE'}</Tag></header>
      <div className="opt-vol-grid">
        <Metric label="ATM IV" value={pct(vol.atmIv)} hint="selected expiry" />
        <Metric label="Expected RV" value={pct(vol.expectedRv)} hint="65% RV7 + 35% RV30" />
        <Metric label="VRP" value={vol.vrp == null ? '—' : `${(vol.vrp * 100).toFixed(1)} pp`} tone={vol.vrp > 0 ? 'up' : 'down'} />
        <Metric label="IV rank" value={vol.ivRank == null ? '—' : `${vol.ivRank.toFixed(0)}%`} hint={vol.ivObservations ? `${vol.ivObservations} DVOL obs` : 'DVOL unavailable'} />
        <Metric label="IV percentile" value={vol.ivPercentile == null ? '—' : `${vol.ivPercentile.toFixed(0)}%`} />
        <Metric label="25Δ skew" value={vol.skew == null ? '—' : `${vol.skew.toFixed(1)} pp`} hint="put IV − call IV" />
        <Metric label="Term slope" value={vol.termSlope == null ? '—' : `${vol.termSlope.toFixed(1)} pp`} hint="far − near" />
        <Metric label="Model vol" value={pct(vol.modelSigma)} hint="75% expected RV + 25% IV" />
      </div>
      {vol.limitations.length ? <ul className="opt-limitations">{vol.limitations.map(item => <li key={item}>{item}</li>)}</ul> : null}
    </section>
  );
}

function ChainTable({ signal }) {
  const options = signal?.options || [];
  if (!options.length) return <p className="opt-note">No chain rows for this expiry.</p>;
  const strikes = [...new Set(options.map(option => option.strike))].sort((a, b) => a - b);
  const atm = signal.atmStrike;
  const nearest = strikes.reduce((best, strike) => (Math.abs(strike - atm) < Math.abs(best - atm) ? strike : best), strikes[0]);
  const center = strikes.indexOf(nearest);
  const visible = strikes.slice(Math.max(0, center - 9), center + 10);
  const shorts = new Set((signal.best?.legs || []).filter(leg => leg.qty < 0).map(leg => `${leg.type}:${leg.strike}`));
  return (
    <div className="opt-chain-wrap">
      <table className="opt-chain">
        <thead>
          <tr>
            <th>CALL IV</th><th>CALL Δ</th><th>CALL MID</th><th>STRIKE</th><th>PUT MID</th><th>PUT Δ</th><th>PUT IV</th><th>OI</th><th>SPREAD</th><th>MISPRICE</th>
          </tr>
        </thead>
        <tbody>
          {visible.map(strike => {
            const call = options.find(option => option.type === 'call' && option.strike === strike);
            const put = options.find(option => option.type === 'put' && option.strike === strike);
            const shortCall = shorts.has(`call:${strike}`);
            const shortPut = shorts.has(`put:${strike}`);
            return (
              <tr key={strike} className={strike === nearest ? 'is-atm' : ''}>
                <td>{call ? pct(call.iv) : '—'}</td>
                <td>{call ? call.delta.toFixed(2) : '—'}</td>
                <td className={shortCall ? 'is-short' : ''}>{call ? money(call.mid * (signal.multiplier || 1), 0) : '—'}</td>
                <td className="opt-chain__strike">{money(strike, 0)}</td>
                <td className={shortPut ? 'is-short' : ''}>{put ? money(put.mid * (signal.multiplier || 1), 0) : '—'}</td>
                <td>{put ? put.delta.toFixed(2) : '—'}</td>
                <td>{put ? pct(put.iv) : '—'}</td>
                <td>{Math.round(Math.max(call?.openInterest || 0, put?.openInterest || 0)).toLocaleString()}</td>
                <td>{pct(Math.max(call?.spreadPct || 0, put?.spreadPct || 0))}</td>
                <td className={Math.max(call?.mispricingPct || 0, put?.mispricingPct || 0) > 0 ? 'is-up' : 'is-down'}>
                  {signedPct(Math.max(call?.mispricingPct || 0, put?.mispricingPct || 0))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function StrategyBoard({ signal }) {
  const reports = signal?.reports || [];
  if (!reports.length) return <p className="opt-note">No structures were built for this expiry.</p>;
  return (
    <div className="opt-strategy-grid">
      {reports.map(report => (
        <article className={`opt-strategy ${report.decision.includes('SELL') ? 'is-sell' : report.decision === 'CONDITIONAL' ? 'is-conditional' : ''}`} key={report.strategy}>
          <header>
            <div><span className="opt-kicker">{report.riskClass} RISK</span><h3>{report.strategy}</h3></div>
            <div className="opt-strategy__score"><strong>{report.score.toFixed(1)}</strong><Tag tone={report.decision.includes('SELL') ? 'sell' : report.decision === 'CONDITIONAL' ? 'warn' : 'flat'}>{report.decision}</Tag></div>
          </header>
          <div className="opt-strategy__legs">
            {report.legs.map(leg => (
              <span key={`${leg.name}-${leg.qty}`} className={leg.qty < 0 ? 'is-short' : 'is-long'}>
                {leg.qty > 0 ? '+' : '−'}{Math.abs(leg.qty)} {leg.type.toUpperCase()} {money(leg.strike, 0)} @ {money(leg.premium * (report.multiplier || 1))}
              </span>
            ))}
          </div>
          <div className="opt-strategy__metrics">
            <Metric label="Credit" value={money(report.credit)} />
            <Metric label="POP" value={pct(report.probabilityOfProfit, 0)} />
            <Metric label="EV" value={money(report.expectedValue)} tone={report.expectedValue > 0 ? 'up' : 'down'} />
            <Metric label="Max loss" value={money(report.maxLoss)} tone="down" />
            <Metric label="R:R" value={report.rewardRisk == null ? '—' : report.rewardRisk.toFixed(2)} />
            <Metric label="Spread" value={pct(report.bidAskSpread)} />
          </div>
          <p className="opt-note">{report.reasonsFor[0] || 'No supporting evidence.'}</p>
          {report.hardFilters.length ? <p className="opt-warning">{report.hardFilters.join(' · ')}</p> : null}
        </article>
      ))}
    </div>
  );
}

function RiskPanel({ signal }) {
  const report = signal?.best;
  if (!report) return <p className="opt-note">No structure to stress.</p>;
  const rows = report.stress.filter(row => row.days == null);
  const spotShocks = [...new Set(rows.map(row => row.spotShock))].sort((a, b) => a - b);
  const ivShocks = [...new Set(rows.map(row => row.ivShock))].sort((a, b) => a - b);
  const cell = (spotShock, ivShock) => rows.find(row => row.spotShock === spotShock && row.ivShock === ivShock)?.pnl ?? 0;
  return (
    <div className="opt-risk">
      <section className="opt-card">
        <header className="opt-card__head"><div><span className="opt-kicker">STRESS MATRIX</span><h3>P&L under spot and IV shocks</h3></div><Tag tone="warn">MODEL REPRICE</Tag></header>
        <div className="opt-stress-wrap">
          <table className="opt-stress">
            <thead><tr><th>SPOT / IV</th>{ivShocks.map(iv => <th key={iv}>{iv >= 0 ? '+' : ''}{(iv * 100).toFixed(0)} pp</th>)}</tr></thead>
            <tbody>
              {spotShocks.map(spot => (
                <tr key={spot}>
                  <th>{spot >= 0 ? '+' : ''}{(spot * 100).toFixed(0)}%</th>
                  {ivShocks.map(iv => {
                    const pnl = cell(spot, iv);
                    return <td key={iv} className={pnl >= 0 ? 'is-up' : 'is-down'}>{money(pnl, 0)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="opt-card">
        <header className="opt-card__head"><div><span className="opt-kicker">PORTFOLIO GREEKS</span><h3>{report.sizing.contracts} contracts</h3></div></header>
        <div className="opt-vol-grid">
          <Metric label="Delta" value={report.portfolioGreeks.delta.toFixed(3)} />
          <Metric label="Gamma" value={report.portfolioGreeks.gamma.toFixed(6)} />
          <Metric label="Vega" value={report.portfolioGreeks.vega.toFixed(2)} />
          <Metric label="Theta" value={report.portfolioGreeks.theta.toFixed(2)} hint="per day" />
          <Metric label="Rho" value={report.portfolioGreeks.rho.toFixed(2)} />
          <Metric label="Collateral" value={money(report.sizing.collateral)} />
          <Metric label="Max loss" value={money(report.sizing.totalMaxLoss)} tone="down" />
          <Metric label="Risk budget" value={money(report.sizing.riskBudget)} />
        </div>
      </section>
      <section className="opt-card">
        <header className="opt-card__head"><div><span className="opt-kicker">LIMITATIONS</span><h3>What the model does not know</h3></div></header>
        <ul className="opt-limitations">
          {signal.limitations.map(item => <li key={item}>{item}</li>)}
          <li>POP and EV are lognormal model estimates, not guarantees.</li>
          <li>No execution, no keys, no assumed fills.</li>
          <li>Crypto chains are live Deribit public data. The trade tape is recent prints, not dealer inventory.</li>
        </ul>
      </section>
    </div>
  );
}

function TradesPanel() {
  const [data, setData] = React.useState(null);
  const [error, setError] = React.useState(null);
  React.useEffect(() => {
    fetch('/backtest.json')
      .then(response => response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`)))
      .then(setData)
      .catch(err => setError(err.message));
  }, []);
  if (error) return <p className="opt-note">Trade history unavailable: {error}. Run the Python engine in /quant.</p>;
  if (!data) return <p className="opt-note">Loading every model trade…</p>;
  const trades = Object.entries(data).flatMap(([currency, row]) => (
    (row.trades || []).map((trade, index) => ({ ...trade, currency, id: `${currency}-${index}` }))
  )).sort((a, b) => a.entry_ts - b.entry_ts);
  if (!trades.length) return <p className="opt-note">No model trades in the current backtest artifact.</p>;
  return (
    <div className="opt-trades">
      <section className="opt-card">
        <header className="opt-card__head">
          <div><span className="opt-kicker">ALL PAST MODEL TRADES</span><h3>{trades.length} closed out-of-sample trades</h3></div>
          <Tag tone="warn">NO EXECUTION</Tag>
        </header>
        <div className="opt-chain-wrap">
          <table className="opt-chain opt-trades__table">
            <thead>
              <tr>
                <th>ENTRY</th><th>EXIT</th><th>MARKET</th><th>STRUCTURE</th><th>SPOT</th><th>SHORT PUT</th><th>SHORT CALL</th><th>CREDIT</th><th>MAX LOSS</th><th>P&L</th><th>ROR</th>
              </tr>
            </thead>
            <tbody>
              {trades.map(trade => (
                <tr key={trade.id}>
                  <td>{new Date(trade.entry_ts).toISOString().slice(0, 10)}</td>
                  <td>{new Date(trade.exit_ts).toISOString().slice(0, 10)}</td>
                  <td className="opt-chain__strike">{trade.currency}</td>
                  <td>{String(trade.kind || '').replaceAll('_', ' ').toUpperCase()}</td>
                  <td>{money(trade.spot, 0)}</td>
                  <td>{trade.put_short ? money(trade.put_short, 0) : '—'}</td>
                  <td>{trade.call_short ? money(trade.call_short, 0) : '—'}</td>
                  <td>{money(trade.credit, 0)}</td>
                  <td className="is-down">{money(trade.max_loss, 0)}</td>
                  <td className={trade.pnl >= 0 ? 'is-up' : 'is-down'}>{money(trade.pnl, 0)}</td>
                  <td className={trade.return_on_risk >= 0 ? 'is-up' : 'is-down'}>{signedPct(trade.return_on_risk, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="opt-note">These are the out-of-sample model-replication trades from the Python walk-forward. The desk does not place orders, so there are no broker fills to show.</p>
      </section>
    </div>
  );
}

function BacktestPanel() {
  const [data, setData] = React.useState(null);
  const [error, setError] = React.useState(null);
  React.useEffect(() => {
    fetch('/backtest.json')
      .then(response => response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`)))
      .then(setData)
      .catch(err => setError(err.message));
  }, []);
  if (error) return <p className="opt-note">Backtest artifact unavailable: {error}. Run the Python engine in /quant.</p>;
  if (!data) return <p className="opt-note">Loading out-of-sample validation…</p>;
  return (
    <div className="opt-backtest">
      {['BTC', 'ETH'].map(currency => {
        const row = data[currency];
        if (!row) return null;
        const oos = row.out_of_sample;
        return (
          <section className="opt-card" key={currency}>
            <header className="opt-card__head"><div><span className="opt-kicker">OUT-OF-SAMPLE</span><h3>{currency} · model replication</h3></div><Tag tone={oos.total_pnl > 0 ? 'sell' : 'warn'}>{oos.trades} trades</Tag></header>
            <div className="opt-vol-grid">
              <Metric label="Total P&L" value={money(oos.total_pnl, 0)} tone={oos.total_pnl > 0 ? 'up' : 'down'} />
              <Metric label="Win rate" value={oos.win_rate == null ? '—' : pct(oos.win_rate, 0)} />
              <Metric label="Avg P&L" value={oos.avg_pnl == null ? '—' : money(oos.avg_pnl, 0)} />
              <Metric label="Profit factor" value={oos.profit_factor == null ? '—' : oos.profit_factor.toFixed(2)} />
              <Metric label="Sharpe" value={oos.sharpe == null ? '—' : oos.sharpe.toFixed(2)} />
              <Metric label="Max drawdown" value={oos.max_drawdown == null ? '—' : money(oos.max_drawdown, 0)} tone="down" />
            </div>
            <p className="opt-note">{row.method}. {row.limitations?.[0]}</p>
          </section>
        );
      })}
      <p className="opt-note">The validation is a model-replication backtest using DVOL and Black-Scholes marks, not a historical option-quote replay. It is included to expose the model to out-of-sample data, not to promise future returns.</p>
    </div>
  );
}

export default function OptionsTerminal() {
  const desk = useOptionsTerminal();
  const [tab, setTab] = React.useState('signal');
  const signal = desk.signal;
  const best = signal?.best || null;

  React.useEffect(() => {
    document.title = `${desk.market?.label || desk.currency} · APEX OPTIONS`;
  }, [desk.currency, desk.market]);

  return (
    <div className="opt-terminal">
      <header className="opt-top">
        <div className="opt-brand">
          <span className="opt-brand__mark">◈</span>
          <div><strong>APEX</strong><span>OPTIONS QUANT</span></div>
        </div>
        <div className="opt-pairs">
          <select className="opt-market" value={desk.currency} onChange={event => desk.setCurrency(event.target.value)} aria-label="Crypto option market">
            {CRYPTO_MARKETS.map(market => (
              <option key={market.id} value={market.id}>{market.label} · {market.name}</option>
            ))}
          </select>
        </div>
        <div className="opt-top__stats">
          <span><em>MARKET</em> {desk.market?.label || desk.currency}</span>
          <span><em>SPOT</em> {desk.spot ? money(desk.spot, 0) : '—'}</span>
          <span><em>ATM IV</em> {signal ? pct(signal.atmIv) : '—'}</span>
          <span><em>VRP</em> {signal?.vol?.vrp == null ? '—' : `${(signal.vol.vrp * 100).toFixed(1)} pp`}</span>
          <span><em>EXPIRY</em> {signal?.dte ? `${signal.dte.toFixed(2)}D` : '—'}</span>
          <span><em>TF</em> {desk.timeframe.toUpperCase()}</span>
          <span><em>FLOW</em> {signal?.flow ? `${signal.flow.score.toFixed(0)} ${signal.flow.bias}` : '—'}</span>
          <span><em>TAPE</em> {desk.orderflow ? `${desk.orderflow.score.toFixed(0)} ${desk.orderflow.bias}` : '—'}</span>
          <span><em>FEED</em> {desk.phase === 'ready' ? 'LIVE' : desk.phase.toUpperCase()}</span>
        </div>
        <button type="button" className="opt-sync" onClick={desk.refresh} disabled={desk.phase === 'loading'}>SYNC</button>
      </header>

      <div className="opt-controls">
        <label className="opt-check"><input type="checkbox" checked={desk.eventChecked} onChange={event => desk.setEventChecked(event.target.checked)} /> MACRO EVENT CHECKED</label>
        <label className="opt-check"><input type="checkbox" checked={desk.cashSecured} onChange={event => desk.setCashSecured(event.target.checked)} /> CASH-SECURED PUT</label>
        <label className="opt-check"><input type="checkbox" checked={desk.covered} onChange={event => desk.setCovered(event.target.checked)} /> COVERED CALL</label>
        <label className="opt-check"><input type="checkbox" checked={desk.micro} onChange={event => desk.setMicro(event.target.checked)} /> SMALL TF</label>
        <label className="opt-budget">RISK BUDGET <input type="number" min="10" step="10" value={desk.riskBudget} onChange={event => desk.setRiskBudget(Math.max(10, Number(event.target.value) || 10))} /></label>
        <span className="opt-controls__note">SELL-ONLY · DEFINED-RISK · NO ORDERS</span>
      </div>

      {desk.phase === 'error' ? (
        <div className="opt-error"><h2>FEED UNAVAILABLE</h2><p>{desk.error}</p><button type="button" onClick={desk.refresh}>RETRY</button></div>
      ) : (
        <>
          <div className="opt-main">
            <div className="opt-main__chart">
              <CryptoChart
                candles={desk.candles}
                spot={desk.spot}
                currency={desk.currency}
                timeframe={desk.timeframe}
                onTimeframe={desk.setTimeframe}
                signal={signal}
              />
            </div>
            <aside className="opt-main__side">
              <Verdict signal={signal} />
              <MicroPanel signal={signal} />
              <VolPanel signal={signal} />
              <ScorePanel report={best} />
            </aside>
          </div>

          <div className="opt-tabs">
            {TABS.map(([id, label]) => <button key={id} type="button" className={tab === id ? 'is-active' : ''} onClick={() => setTab(id)}>{label}</button>)}
          </div>

          <div className="opt-tabbody">
            {tab === 'signal' ? (
              <div className="opt-signal-grid">
                <Ticket report={best} signal={signal} />
                <Reasons report={best} />
              </div>
            ) : null}
            {tab === 'flow' ? <FlowPanel signal={signal} /> : null}
            {tab === 'orderflow' ? <OrderFlowPanel flow={desk.orderflow} /> : null}
            {tab === 'chain' ? <ChainTable signal={signal} /> : null}
            {tab === 'trades' ? <TradesPanel /> : null}
            {tab === 'strategies' ? <StrategyBoard signal={signal} /> : null}
            {tab === 'risk' ? <RiskPanel signal={signal} /> : null}
            {tab === 'backtest' ? <BacktestPanel /> : null}
          </div>
        </>
      )}

      <footer className="opt-foot">
        <span>APEX OPTIONS · BTC/ETH · DERIBIT LIVE · Black-Scholes-Merton · sell-only</span>
        <span>Analysis only. No broker. No orders. No guarantee. Crypto can gap and lose value.</span>
      </footer>
    </div>
  );
}
