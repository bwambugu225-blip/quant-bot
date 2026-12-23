import React from 'react';
import Modal from './Modal.jsx';
import Icon from './Icon.jsx';
import { fmtPrice, fmtPct } from '../format.js';
import { PRO_PRESETS } from '../pro/autotrader.js';
import { multiplierLimitFromPrices } from '../../lib/contracts.js';

const REASONS = {
  'warming-up': 'Warming up',
  'no-volatility': 'No volatility estimate',
  'no-plan': 'No expiry clears the edge gate',
  'low-confidence': 'Confidence below the floor',
  'thin-edge': 'Expected value below the floor',
  'symbol-cooling': 'Market cooling after rejection or losses',
  'stand-aside': 'Standing aside',
  'no-edge': 'No market clears the gates',
  'scanning': 'Scanning markets',
  'position-open': 'A contract is already open',
  'cooldown': 'Cooldown is active',
  'trade-cap': 'Trade cap reached',
  'loss-cap': 'Session loss cap reached',
  'loss-streak': 'Consecutive-loss halt',
  'broker-not-connected': 'Broker is not connected',
  'real-not-confirmed': 'Real-money confirmation is missing',
  'order-rejected': 'Order rejected',
};

const EMPTY_SCAN = {
  at: 0,
  timeframeId: '5m',
  total: 0,
  scanned: 0,
  attempted: 0,
  qualified: 0,
  rows: [],
  ranked: [],
  first: null,
  best: null,
  errors: [],
  scanning: false,
  error: '',
};

function reasonLabel(reason) {
  return REASONS[reason] || (reason ? reason.replace(/-/g, ' ') : 'Standing aside');
}

function biasLabel(bias) {
  if (bias === 'bullish') return 'Bullish';
  if (bias === 'bearish') return 'Bearish';
  return 'Neutral';
}

function toneClass(value) {
  if (value === 'up') return 'is-up';
  if (value === 'down') return 'is-down';
  if (value === 'warn') return 'is-warn';
  return 'is-flat';
}

function timeAgo(at) {
  if (!at) return 'not scanned yet';
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  return `${Math.round(seconds / 60)}m ago`;
}

function Metric({ label, value, tone }) {
  return (
    <div className={`pro-metric ${tone || ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function ScanBar({ scan, onScan, compact = false }) {
  const progress = scan.total ? Math.min(100, Math.round((scan.attempted / scan.total) * 100)) : 0;
  const status = scan.scanning
    ? `Scanning ${scan.attempted}/${scan.total} markets · ${scan.qualified} edge${scan.qualified === 1 ? '' : 's'}…`
    : scan.error
      ? scan.error
      : scan.total
        ? `${scan.qualified} edge${scan.qualified === 1 ? '' : 's'} · ${scan.scanned}/${scan.total} markets${scan.errors?.length ? ` · ${scan.errors.length} unavailable` : ''}`
        : 'Waiting for the market list…';
  return (
    <section className={`pro-scanbar ${compact ? 'pro-scanbar--compact' : ''}`}>
      <div className="pro-scanbar__copy">
        <span className="pro-kicker">All-market Pro scan</span>
        <strong>{status}</strong>
        <p>{scan.timeframeId} · {scan.at ? `last full pass ${timeAgo(scan.at)}` : 'first pass'}{scan.scanning ? (scan.at ? ' · refreshing' : ' · scanning') : ''}</p>
        <div className="pro-scanbar__track"><span style={{ width: `${progress}%` }} /></div>
      </div>
      <button type="button" className="btn btn--soft" onClick={onScan} disabled={scan.scanning}>
        <Icon name="refresh" size={14} /> {scan.scanning ? 'Scanning…' : 'Scan all markets'}
      </button>
    </section>
  );
}

function EdgeList({ scan, selectedSymbol, onPickEdge, onSelectSymbol }) {
  const rows = scan.ranked || [];
  return (
    <section className="settings-card">
      <h3>Ranked edges</h3>
      <p className="settings-note">Pro ranks every open market by confidence and EV. Select any row to inspect or trade it.</p>
      {rows.length ? (
        <div className="pro-edges">
          {rows.slice(0, 12).map(row => {
            const isFirst = scan.first?.symbol === row.symbol;
            const isSelected = selectedSymbol === row.symbol;
            return (
              <button
                type="button"
                className={`pro-edge ${isFirst ? 'is-first' : ''} ${isSelected ? 'is-selected' : ''}`}
                key={row.symbol}
                onClick={() => { onPickEdge?.(row.symbol); onSelectSymbol?.(row.symbol); }}
                title={`Inspect ${row.symbol}`}
              >
                <span className="pro-edge__id"><strong>{row.symbol}</strong><span>{row.name}</span></span>
                <span className="pro-edge__trade"><strong>{row.label}</strong><span>{row.tradeType === 'multiplier' ? `x${row.multiplier} · ${row.riskReward}R` : row.tradeType === 'risefall' ? row.expiryLabel : `${row.expiryLabel} · ${row.barrierPct.toFixed(3)}%`}</span></span>
                <span className="pro-edge__nums"><strong>{row.confidence}% · {row.grade}</strong><span>{fmtPct(row.ev * 100, 1)} EV</span></span>
                {isFirst ? <span className="pill pill--up">FIRST</span> : null}
              </button>
            );
          })}
        </div>
      ) : (
        <p className="settings-note">No market currently clears the confidence and expected-value gates.</p>
      )}
    </section>
  );
}

export default function ProModal({
  open, onClose, broker, symbolInfo, decimals, pro, onSelectSymbol,
}) {
  const [tab, setTab] = React.useState('insights');
  const [previewMode, setPreviewMode] = React.useState('auto');
  const [selectedSymbol, setSelectedSymbol] = React.useState(null);
  const [liveQuote, setLiveQuote] = React.useState(null);
  const [quoting, setQuoting] = React.useState(false);
  const [placing, setPlacing] = React.useState(false);
  const [stake, setStake] = React.useState(1);
  const [allowReal, setAllowReal] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [notice, setNotice] = React.useState({ text: '', kind: 'info' });
  const [config, setConfig] = React.useState(() => ({ ...pro.config }));

  React.useEffect(() => {
    if (!open) return;
    setTab('insights');
    setMessage('');
    setNotice({ text: '', kind: 'info' });
    setAllowReal(false);
    setLiveQuote(null);
    setConfig({ ...pro.config });
  }, [open]);

  React.useEffect(() => {
    if (!open || !broker?.broker?.subscribe) return undefined;
    return broker.broker.subscribe((_state, event, payload) => {
      if (event === 'bought') {
        setNotice({ text: 'Order filled by venue.', kind: 'info' });
        setMessage('');
      } else if (event === 'proposal-error' || event === 'buy-error') {
        const errText = payload?.message || '';
        setNotice(errText && /Quote edge .* is below the/i.test(errText)
          ? { text: `Skipped order: ${errText}.`, kind: 'warn' }
          : { text: '', kind: 'info' });
        if (errText && !/Quote edge .* is below the/i.test(errText)) setMessage(errText);
      }
    });
  }, [open, broker?.broker]);

  const scan = pro.scan || EMPTY_SCAN;
  const ranked = scan.ranked || [];
  const modeRows = previewMode === 'auto' ? ranked : ranked.filter(row => (row.tradeType || row.side) === previewMode);
  const pickedRow = selectedSymbol ? modeRows.find(row => row.symbol === selectedSymbol) : null;
  const bestRow = pickedRow || modeRows[0] || null;
  const overallRow = ranked[0] || null;
  const decision = bestRow?.decision || null;
  const insights = (bestRow || overallRow)?.decision?.insights || null;
  const trade = !!decision && decision.action === 'trade';
  const tradeType = decision?.tradeType || decision?.side || null;
  const touchFamily = tradeType === 'touch' || tradeType === 'no_touch';
  const activeDecimals = bestRow?.decimals ?? decimals ?? 2;
  const activePrice = bestRow?.lastPrice ?? null;
  const connected = !!broker.state.auth;
  const real = broker.state.accountType === 'real';
  const currency = broker.state.currency || 'USD';
  const spot = Number(activePrice) > 0 ? fmtPrice(activePrice, activeDecimals) : '—';
  const summary = pro.summary || { settled: 0, wins: 0, losses: 0, pnl: 0, winRate: null, open: 0, confidenceBoost: 0, cooling: [] };
  const firstEdge = scan.first || null;
  const previewLabel = ({ touch: 'Touch', no_touch: 'No Touch', risefall: 'Rise/Fall', multiplier: 'Multipliers' })[previewMode] || 'All families';

  React.useEffect(() => {
    setLiveQuote(null);
  }, [bestRow?.symbol, decision?.side, decision?.barrier, decision?.duration, decision?.unit, stake]);

  const updateConfig = patch => {
    const next = { ...config, ...patch };
    setConfig(next);
    pro.setConfig(next);
  };

  const applyPreset = id => {
    const preset = PRO_PRESETS[id];
    if (!preset) return;
    updateConfig({
      minConfidence: preset.minConfidence,
      minEdge: preset.minEdge,
      cooldownSec: preset.cooldownSec,
      maxConsecutiveLosses: preset.maxConsecutiveLosses,
    });
  };

  const refresh = async () => {
    setMessage('');
    const result = await pro.scanNow();
    if (!result) setMessage('Markets are still loading or a scan is already running.');
  };

  const checkLiveQuote = async () => {
    if (!trade || !bestRow || !connected || !broker.quoteTouch) return;
    if (!touchFamily) {
      setMessage('Live quotes are only available for Touch / No Touch tickets.');
      return;
    }
    setQuoting(true);
    setMessage('');
    try {
      const p = await broker.quoteTouch({
        contract_type: decision.side === 'touch' ? 'ONETOUCH' : 'NOTOUCH',
        underlying_symbol: bestRow.symbol,
        amount: Number(stake),
        basis: 'stake',
        currency,
        duration: decision.duration,
        duration_unit: decision.unit,
        barrier: String(decision.barrier),
        spot: Number(activePrice),
        direction: decision.direction,
        decimals: activeDecimals,
        market: bestRow.symbolInfo?.market,
      });
      const ask = Number(p.ask_price) || 0;
      const payout = Number(p.payout) || 0;
      const multiple = ask > 0 ? payout / ask : null;
      const ev = multiple != null ? decision.prob * multiple - 1 : null;
      setLiveQuote({ ask, payout, multiple, breakeven: multiple > 0 ? 1 / multiple : null, ev });
    } catch (err) {
      setLiveQuote(null);
      setMessage(err.message || 'Live quote failed');
    } finally {
      setQuoting(false);
    }
  };

  const place = async () => {
    setMessage('');
    setNotice({ text: '', kind: 'info' });
    if (!trade || !bestRow) return;
    if (!connected) { setMessage('Connect a Deriv account first.'); return; }
    if (real && !allowReal) { setMessage('Tick the real-money confirmation first.'); return; }
    setPlacing(true);
    try {
      const signal = {
        tradeType,
        bias: decision.bias,
        score: decision.score,
        confidence: decision.confidence,
        timeframeId: decision.timeframeId,
        label: decision.label,
        reasons: decision.rationale.slice(0, 2),
      };
      if (touchFamily && broker.quoteTouch) {
        try {
          const p = await broker.quoteTouch({
            contract_type: decision.side === 'touch' ? 'ONETOUCH' : 'NOTOUCH',
            underlying_symbol: bestRow.symbol,
            amount: Number(stake),
            basis: 'stake',
            currency,
            duration: decision.duration,
            duration_unit: decision.unit,
            barrier: String(decision.barrier),
            spot: Number(activePrice),
            direction: decision.direction,
            decimals: activeDecimals,
            market: bestRow.symbolInfo?.market,
          });
          const ask = Number(p.ask_price) || 0;
          const payout = Number(p.payout) || 0;
          const multiple = ask > 0 ? payout / ask : null;
          const ev = multiple != null ? decision.prob * multiple - 1 : null;
          setLiveQuote({ ask, payout, multiple, breakeven: multiple > 0 ? 1 / multiple : null, ev });
          const gate = Number(decision.minEdge);
          if (ev != null && Number.isFinite(gate) && ev < gate) {
            const rawPct = ev * 100;
            const pct = Math.abs(rawPct) < 0.05 ? 0 : rawPct;
            setNotice({
              text: `Skipped ${bestRow.symbol}: live payout ${multiple.toFixed(2)}× gives ${pct.toFixed(1)}% EV (below the ${(gate * 100).toFixed(0)}% gate). No order was sent.`,
              kind: 'warn',
            });
            return;
          }
        } catch (err) {
          setLiveQuote(null);
          setMessage(err.message || 'Live quote check failed.');
          return;
        }
      }

      if (tradeType === 'multiplier') {
        const limits = multiplierLimitFromPrices({
          side: decision.direction,
          entry: decision.price,
          stop: decision.stopPrice,
          target: decision.targetPrice,
          stake: Number(stake),
          multiplier: decision.multiplier,
        });
        broker.placeMultiplier({
          side: decision.direction,
          stake: Number(stake),
          multiplier: decision.multiplier,
          stopLoss: limits?.stopLoss ?? decision.stopLoss,
          takeProfit: limits?.takeProfit ?? decision.takeProfit,
          symbol: bestRow.symbol,
          source: 'pro',
          signal,
          prob: decision.prob,
        });
      } else if (tradeType === 'risefall') {
        broker.placeRiseFall({
          side: decision.direction,
          stake: Number(stake),
          duration: decision.duration,
          unit: decision.unit,
          symbol: bestRow.symbol,
          source: 'pro',
          signal,
          prob: decision.prob,
          minEdge: decision.minEdge,
        });
      } else {
        broker.placeTouch({
          side: decision.side,
          barrier: decision.barrier,
          stake: Number(stake),
          duration: decision.duration,
          unit: decision.unit,
          symbol: bestRow.symbol,
          spot: Number(activePrice),
          direction: decision.direction,
          decimals: activeDecimals,
          market: bestRow.symbolInfo?.market,
          source: 'pro',
          signal,
          prob: decision.prob,
          minEdge: decision.minEdge,
        });
      }
      setNotice({ text: `Sending ${decision.label} on ${bestRow.symbol}. Waiting for venue confirmation…`, kind: 'info' });
    } catch (err) {
      setMessage(err.message || 'Order rejected');
    } finally {
      setPlacing(false);
    }
  };

  const arm = () => {
    setMessage('');
    const result = pro.arm({ ...config, allowReal });
    if (!result.ok) setMessage(result.error || 'Could not arm the autotrader');
  };

  const scanNow = async () => {
    setMessage('');
    const result = await pro.scanNow();
    if (!result) setMessage('Markets are still loading or a scan is already running.');
  };

  if (!open) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="APEX Pro"
      subtitle="All-market Touch, Rise/Fall and Multiplier scan with an explicit decision and a guarded autotrader."
      size="lg"
    >
      <div className="broker-tabs" role="tablist">
        <button type="button" className={`broker-tab ${tab === 'insights' ? 'is-active' : ''}`} onClick={() => setTab('insights')}>Insights</button>
        <button type="button" className={`broker-tab ${tab === 'decision' ? 'is-active' : ''}`} onClick={() => setTab('decision')}>Decision</button>
        <button type="button" className={`broker-tab ${tab === 'autotrade' ? 'is-active' : ''}`} onClick={() => setTab('autotrade')}>Autotrade</button>
      </div>

      {tab === 'insights' ? (
        <div className="pro-stack">
          <ScanBar scan={scan} onScan={refresh} />

          {overallRow && insights ? (
            <>
              <section className="pro-hero">
                <div className={`pro-grade pro-grade--${insights.grade.replace('+', 'plus')}`}>{insights.grade}</div>
                <div className="pro-hero__body">
                  <span className="pro-kicker">Best edge · {overallRow.symbol} · {scan.timeframeId}</span>
                  <h3><span className={`pro-bias is-${insights.bias}`}>{biasLabel(insights.bias)}</span> · {insights.confidence}% confidence</h3>
                  <p>{insights.narrative}</p>
                  <div className="pro-confidence" aria-label={`Confidence ${insights.confidence}%`}>
                    <span style={{ width: `${insights.confidence}%` }} />
                  </div>
                </div>
                <div className="pro-hero__meta">
                  <div><span>Spot</span><strong>{spot}</strong></div>
                  <div><span>Regime</span><strong>{insights.regime}</strong></div>
                  <div><span>ATR</span><strong>{insights.atrPct != null ? `${insights.atrPct.toFixed(2)}%` : '—'}</strong></div>
                </div>
              </section>

              <div className="pro-insights">
                {insights.insights.map(item => (
                  <article className="pro-insight" key={item.id}>
                    <span className={`pro-insight__dot ${toneClass(item.tone)}`} />
                    <div>
                      <span className="pro-insight__title">{item.title}</span>
                      <strong>{item.value}</strong>
                      <p>{item.detail}</p>
                    </div>
                  </article>
                ))}
              </div>

              <div className="pro-grid">
                <section className="settings-card">
                  <h3>Invalidation</h3>
                  <div className="settings-kv"><span>Support</span><strong>{insights.invalidation.support != null ? fmtPrice(insights.invalidation.support, activeDecimals) : '—'}</strong></div>
                  <div className="settings-kv"><span>Resistance</span><strong>{insights.invalidation.resistance != null ? fmtPrice(insights.invalidation.resistance, activeDecimals) : '—'}</strong></div>
                  <div className="settings-kv"><span>Pivot</span><strong>{insights.invalidation.pivot != null ? fmtPrice(insights.invalidation.pivot, activeDecimals) : '—'}</strong></div>
                  <div className="settings-kv"><span>VWAP</span><strong>{insights.invalidation.vwap != null ? fmtPrice(insights.invalidation.vwap, activeDecimals) : '—'}</strong></div>
                  <p className="settings-note">A close through support or resistance invalidates the directional read. The scan re-prices on the next pass.</p>
                </section>
                <section className="settings-card">
                  <h3>Timeframe alignment</h3>
                  {insights.rows.length ? insights.rows.map(row => (
                    <div className="pro-tf-row" key={row.id}>
                      <span className="mono">{row.label}</span>
                      <span className={`pill pill--${row.bias || 'neutral'}`}>{row.bias || '—'}</span>
                      <span className="mono">{row.score ?? '—'}</span>
                      <span className="mono">{row.rsi != null ? Number(row.rsi).toFixed(1) : '—'}</span>
                    </div>
                  )) : (
                    <p className="settings-note">All-market scan uses one timeframe. Open the market for the full multi-timeframe read.</p>
                  )}
                </section>
              </div>

              {insights.quality ? (
                <section className="settings-card">
                  <h3>Setup quality checks</h3>
                  <div className="pro-metrics">
                    <Metric label="Factor sync" value={insights.quality.alignment} tone={insights.quality.alignment === 'aligned' ? 'is-up' : insights.quality.alignment === 'conflicted' ? 'is-down' : ''} />
                    <Metric label="Structure" value={insights.quality.structure} tone={insights.quality.structure === 'confirmed' ? 'is-up' : ''} />
                    <Metric label="Trend strength" value={insights.quality.trendStrength} tone={insights.quality.trendStrength === 'Strong' ? 'is-up' : ''} />
                    <Metric label="Volatility" value={insights.quality.volatility} />
                    <Metric label="Exhaustion" value={insights.quality.exhaustion} tone={insights.quality.exhaustion !== 'normal' ? 'is-down' : ''} />
                    <Metric label="Trigger" value={insights.quality.freshPattern || insights.quality.divergence || 'None'} />
                    {insights.quality.mtfStructure ? (
                      <>
                        <Metric label="Swing / Int" value={insights.quality.mtfStructure} tone={insights.quality.mtfStructure === 'aligned' ? 'is-up' : insights.quality.mtfStructure === 'counter' ? 'is-down' : ''} />
                        <Metric label="Dealing zone" value={insights.quality.dealingZone} />
                        <Metric label="Order block" value={insights.quality.orderBlock} />
                        <Metric label="FVG" value={insights.quality.fvgStatus} />
                        <Metric label="Liquidity" value={insights.quality.liquidity} />
                        <Metric label="Orderflow" value={insights.quality.displacement} />
                      </>
                    ) : null}
                  </div>
                </section>
              ) : null}

              {insights.warnings.length ? (
                <section className="pro-warnings">
                  <div className="pro-warnings__head"><Icon name="warning" size={14} /> Risk flags</div>
                  <ul>{insights.warnings.map(w => <li key={w}>{w}</li>)}</ul>
                </section>
              ) : null}
            </>
          ) : (
            <section className="pro-empty">
              <Icon name="target" size={26} />
              <h3>{scan.scanning ? 'SCANNING ALL MARKETS' : 'NO EDGE YET'}</h3>
              <p>
                {scan.scanning
                  ? `Pro is reading ${scan.attempted}/${scan.total} markets. It will show the best edge from the selected families as soon as one clears the gates.`
                  : scan.error
                    ? scan.error
                    : 'No open market currently clears the confidence and expected-value gates. Pro will keep scanning.'}
              </p>
              <button type="button" className="btn btn--soft" onClick={refresh} disabled={scan.scanning}>
                <Icon name="refresh" size={14} /> {scan.scanning ? 'Scanning…' : 'Scan all markets'}
              </button>
            </section>
          )}

          <EdgeList scan={scan} selectedSymbol={bestRow?.symbol} onPickEdge={sym => { setSelectedSymbol(sym); setTab('decision'); }} onSelectSymbol={onSelectSymbol} />

          <div className="settings-about">
            <Icon name="info" size={15} />
            <span>Pro is a deterministic multi-factor filter designed to maximize selectivity and risk-adjusted accuracy. No model can guarantee a 100% win rate in live markets; Touch / No Touch and Rise / Fall can lose the full stake, and a multiplier can stop out.</span>
          </div>
        </div>
      ) : null}

      {tab === 'decision' ? (
        <div className="pro-stack">
          <ScanBar scan={scan} onScan={refresh} compact />
          <section className={`pro-decision ${trade ? 'is-trade' : 'is-stand'}`}>
            <div className="pro-decision__head">
              <div>
                <span className="pro-kicker">{trade ? `Pro AI trade decision · ${bestRow.symbol}` : 'All-market Pro decision'}</span>
                <h3>{trade ? decision.label : 'STAND ASIDE'}</h3>
                <p>
                  {trade
                    ? `${decision.confidence}% confidence · grade ${decision.grade} · ${biasLabel(decision.bias)} bias`
                    : scan.scanning
                      ? `Scanning ${scan.attempted}/${scan.total} markets · ${scan.qualified} edge${scan.qualified === 1 ? '' : 's'}…`
                      : ranked.length && !modeRows.length
                        ? `No ${previewLabel} edge in the current scan`
                        : scan.error || 'No market clears the gates'}
                </p>
              </div>
              <div className={`pro-grade pro-grade--${trade ? decision.grade.replace('+', 'plus') : 'D'}`}>{trade ? decision.grade : 'D'}</div>
            </div>

            {trade ? (
              <>
                <div className="pro-metrics">
                  <Metric label="Market" value={bestRow.symbol} />
                  <Metric label="Family" value={tradeType === 'multiplier' ? 'Multipliers' : tradeType === 'risefall' ? 'Rise / Fall' : 'Touch / No Touch'} />
                  {tradeType === 'multiplier' ? (
                    <>
                      <Metric label="Leverage" value={`x${decision.multiplier}`} />
                      <Metric label="Stop price" value={fmtPrice(decision.stopPrice, activeDecimals)} />
                      <Metric label="Target price" value={fmtPrice(decision.targetPrice, activeDecimals)} />
                      <Metric label="Risk / reward" value={`${decision.riskReward}:1`} tone="is-up" />
                      <Metric label="Stop risk" value={`${decision.riskPct}%`} />
                      <Metric label="Model hit" value={`${(decision.prob * 100).toFixed(1)}%`} tone="is-up" />
                    </>
                  ) : tradeType === 'risefall' ? (
                    <>
                      <Metric label="Expiry" value={decision.expiryLabel} />
                      <Metric label="Model hit" value={`${(decision.prob * 100).toFixed(1)}%`} tone="is-up" />
                      <Metric label="Modelled EV" value={fmtPct(decision.ev * 100, 1)} tone={decision.ev >= 0 ? 'is-up' : 'is-down'} />
                      <Metric label="Venue payout" value={`${Number(decision.quote?.multiple ?? decision.payout ?? 0).toFixed(2)}×`} />
                    </>
                  ) : (
                    <>
                      <Metric label="Barrier" value={`${decision.barrierPct.toFixed(3)}%`} />
                      <Metric label="Barrier price" value={fmtPrice(decision.barrier, activeDecimals)} />
                      <Metric label="Expiry" value={decision.expiryLabel} />
                      <Metric label="Model hit" value={`${(decision.prob * 100).toFixed(1)}%`} tone="is-up" />
                      <Metric label="Breakeven" value={liveQuote?.breakeven != null ? `${(liveQuote.breakeven * 100).toFixed(1)}%` : decision.breakevenProb != null ? `${(decision.breakevenProb * 100).toFixed(1)}%` : '—'} />
                      <Metric label="Modelled EV" value={fmtPct(decision.ev * 100, 1)} tone={decision.ev >= 0 ? 'is-up' : 'is-down'} />
                      <Metric label="Live quote" value={quoting ? 'quoting…' : liveQuote ? `${liveQuote.multiple?.toFixed(2)}× (${fmtPct((liveQuote.ev ?? 0) * 100, 1)})` : `${decision.payout.toFixed(2)}× est.`} tone={liveQuote ? (liveQuote.ev >= 0 ? 'is-up' : 'is-down') : ''} />
                    </>
                  )}
                </div>
                <div className="pro-rationale">
                  <h4>Why this ticket</h4>
                  <ul>{decision.rationale.map(r => <li key={r}>{r}</li>)}</ul>
                </div>
                {decision.warnings.length ? (
                  <div className="pro-warnings">
                    <div className="pro-warnings__head"><Icon name="warning" size={14} /> Risk flags</div>
                    <ul>{decision.warnings.map(w => <li key={w}>{w}</li>)}</ul>
                  </div>
                ) : null}
                <div className="pro-ticket">
                  <div className="settings-row">
                    <span>Preview mode</span>
                    <div className="segmented">
                      <button type="button" className={previewMode === 'auto' ? 'is-active' : ''} onClick={() => setPreviewMode('auto')}>All families</button>
                      <button type="button" className={previewMode === 'touch' ? 'is-active' : ''} onClick={() => setPreviewMode('touch')}>Touch</button>
                      <button type="button" className={previewMode === 'no_touch' ? 'is-active' : ''} onClick={() => setPreviewMode('no_touch')}>No Touch</button>
                      <button type="button" className={previewMode === 'risefall' ? 'is-active' : ''} onClick={() => setPreviewMode('risefall')}>Rise/Fall</button>
                      <button type="button" className={previewMode === 'multiplier' ? 'is-active' : ''} onClick={() => setPreviewMode('multiplier')}>Multipliers</button>
                    </div>
                  </div>
                  <div className="settings-row">
                    <span>Stake ({currency})</span>
                    <input className="input input--tiny" type="number" min="0.35" step="0.05" value={stake} onChange={e => setStake(Number(e.target.value))} />
                  </div>
                  {real ? (
                    <label className="broker-confirm">
                      <input type="checkbox" checked={allowReal} onChange={e => setAllowReal(e.target.checked)} />
                      I understand this is a real-money order.
                    </label>
                  ) : null}
                  <div className="pro-actions">
                    <button type="button" className="btn btn--primary" onClick={place} disabled={placing || !connected || (real && !allowReal) || !(Number(stake) > 0)}>
                      <Icon name="zap" size={14} /> {placing ? 'Checking quote…' : 'Trade this decision'}
                    </button>
                    {touchFamily ? (
                      <button type="button" className="btn btn--soft" onClick={checkLiveQuote} disabled={!connected || quoting}>
                        <Icon name="check" size={14} /> {quoting ? 'Quoting…' : 'Check live quote'}
                      </button>
                    ) : null}
                    <button type="button" className="btn btn--soft" onClick={refresh} disabled={scan.scanning}>
                      <Icon name="refresh" size={14} /> {scan.scanning ? 'Scanning…' : 'Refresh scan'}
                    </button>
                  </div>
                  {notice.text ? <p className={notice.kind === 'warn' ? 'broker-warn' : 'broker-notice'}>{notice.text}</p> : null}
                  {message ? <p className="broker-error">{message}</p> : null}
                  {!message && !notice.text && broker.state.error ? (
                    <p className={/Quote edge .* is below the/i.test(broker.state.error) ? 'broker-warn' : 'broker-error'}>
                      {broker.state.error}
                    </p>
                  ) : null}
                  {!connected ? <p className="settings-note">Connect a Deriv account in Broker to place the ticket.</p> : null}
                </div>
              </>
            ) : (
              <>
                <p className="pro-stand__copy">
                  {scan.scanning
                    ? 'Pro is scanning every open market. The highest-conviction qualifying edge becomes the decision.'
                    : ranked.length && !modeRows.length
                      ? `The scan found edges, but none are ${previewLabel}. Switch the preview mode to All families.`
                      : 'No open market currently clears the confidence and expected-value gates. Pro will not force a trade.'}
                </p>
                <div className="pro-scan-summary">
                  <div><span>Markets</span><strong>{scan.scanned}/{scan.total}</strong></div>
                  <div><span>Edges</span><strong>{scan.qualified}</strong></div>
                  <div><span>First</span><strong>{firstEdge ? `${firstEdge.symbol} · ${firstEdge.label}` : '—'}</strong></div>
                </div>
                <div className="pro-actions">
                  <button type="button" className="btn btn--soft" onClick={refresh} disabled={scan.scanning}><Icon name="refresh" size={14} /> {scan.scanning ? 'Scanning…' : 'Scan all markets'}</button>
                </div>
              </>
            )}
          </section>

          {trade && decision.candidates?.length ? (
            <section className="settings-card">
              <h3>Candidate ladder</h3>
              <div className="pro-candidates">
                {decision.candidates.map(c => {
                  const isBest = c.side === decision.side && c.direction === decision.direction;
                  return (
                    <div className={`pro-candidate ${isBest ? 'is-best' : ''}`} key={`${c.tradeType || c.side}:${c.direction}`}>
                      <div className="pro-candidate__head">
                        <strong>{c.label}</strong>
                        <span>{c.confidence}% · {c.grade}</span>
                      </div>
                      <div className="pro-candidate__meta">
                        {c.tradeType === 'multiplier' ? (
                          <><span>x{c.multiplier}</span><span>{c.riskReward}R</span><span>stop {c.riskPct}%</span></>
                        ) : c.tradeType === 'risefall' ? (
                          <><span>{c.expiryLabel}</span><span>{fmtPct(c.ev * 100, 1)} EV</span><span>binary</span></>
                        ) : (
                          <><span>{c.barrierPct.toFixed(3)}% barrier</span><span>{c.expiryLabel}</span><span>{fmtPct(c.ev * 100, 1)} EV</span></>
                        )}
                      </div>
                      <div className="pro-candidate__bar"><span style={{ width: `${c.confidence}%` }} /></div>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          <EdgeList scan={scan} selectedSymbol={bestRow?.symbol} onPickEdge={sym => setSelectedSymbol(sym)} onSelectSymbol={onSelectSymbol} />

          <div className="settings-about">
            <Icon name="warning" size={15} />
            <span>Touch / No Touch and Rise / Fall are binary contracts; Multipliers have no expiry and exit at the stop or target. The broker's live quote gate can reject a Touch ticket whose real payout is worse than the model.</span>
          </div>
        </div>
      ) : null}

      {tab === 'autotrade' ? (
        <div className="pro-stack">
          <section className={`pro-autostatus ${pro.armed ? 'is-armed' : ''}`}>
            <div>
              <span className="pro-kicker">Pro autotrader</span>
              <h3>{pro.armed ? 'ARMED' : 'DISARMED'}</h3>
              <p>
                {pro.armed
                  ? `Scanning ${scan.total} markets · ${scan.timeframeId} · ${scan.qualified} edge${scan.qualified === 1 ? '' : 's'}`
                  : 'Arm Pro to scan every open market and take the first qualifying edge from the selected family.'}
              </p>
              <p className="settings-note">{connected ? `${broker.state.accountId} · ${real ? 'REAL' : 'DEMO'} · ${currency} ${Number(broker.state.balance || 0).toFixed(2)}` : 'No broker connected'}</p>
            </div>
            <div className="pro-autostatus__stats">
              <div><span>Open</span><strong>{summary.open}</strong></div>
              <div><span>Settled</span><strong>{summary.settled}</strong></div>
              <div><span>Win rate</span><strong>{summary.winRate != null ? `${summary.winRate.toFixed(0)}%` : '—'}</strong></div>
              <div><span>P&L</span><strong className={summary.pnl >= 0 ? 'up' : 'down'}>{summary.pnl >= 0 ? '+' : ''}{summary.pnl.toFixed(2)}</strong></div>
            </div>
          </section>

          <ScanBar scan={scan} onScan={scanNow} compact />

          <div className="pro-grid">
            <section className="settings-card">
              <h3>Risk controls</h3>
              <div className="settings-row">
                <span>Profile</span>
                <div className="segmented">
                  {Object.entries(PRO_PRESETS).map(([id, p]) => (
                    <button key={id} type="button" className={config.minConfidence === p.minConfidence && config.minEdge === p.minEdge ? 'is-active' : ''} onClick={() => applyPreset(id)}>{p.label}</button>
                  ))}
                </div>
              </div>
              <div className="settings-row">
                <span>Mode</span>
                <div className="segmented">
                  <button type="button" className={config.mode === 'touch_no_touch' ? 'is-active' : ''} onClick={() => updateConfig({ mode: 'touch_no_touch' })}>Touch + No Touch</button>
                  <button type="button" className={config.mode === 'touch' ? 'is-active' : ''} onClick={() => updateConfig({ mode: 'touch' })}>Touch</button>
                  <button type="button" className={config.mode === 'no_touch' ? 'is-active' : ''} onClick={() => updateConfig({ mode: 'no_touch' })}>No Touch</button>
                  <button type="button" className={config.mode === 'auto' ? 'is-active' : ''} onClick={() => updateConfig({ mode: 'auto' })}>All families</button>
                  <button type="button" className={config.mode === 'risefall' ? 'is-active' : ''} onClick={() => updateConfig({ mode: 'risefall' })}>Rise/Fall</button>
                  <button type="button" className={config.mode === 'multiplier' ? 'is-active' : ''} onClick={() => updateConfig({ mode: 'multiplier' })}>Multipliers</button>
                </div>
              </div>
              <div className="settings-row">
                <span>Stake ({currency})</span>
                <input className="input input--tiny" type="number" min="0.35" step="0.05" value={config.stake} onChange={e => updateConfig({ stake: Number(e.target.value) })} />
              </div>
              <div className="settings-row">
                <span>Max trades</span>
                <input className="input input--tiny" type="number" min="1" step="1" value={config.maxTrades} onChange={e => updateConfig({ maxTrades: Number(e.target.value) })} />
              </div>
              <div className="settings-row">
                <span>Session loss cap</span>
                <input className="input input--tiny" type="number" min="0.5" step="0.5" value={config.maxSessionLoss} onChange={e => updateConfig({ maxSessionLoss: Number(e.target.value) })} />
              </div>
              <div className="settings-row">
                <span>Cooldown (s)</span>
                <input className="input input--tiny" type="number" min="0" step="5" value={config.cooldownSec} onChange={e => updateConfig({ cooldownSec: Number(e.target.value) })} />
              </div>
              <div className="settings-row">
                <span>Min confidence</span>
                <input className="input input--tiny" type="number" min="0" max="99" step="1" value={config.minConfidence} onChange={e => updateConfig({ minConfidence: Number(e.target.value) })} />
              </div>
              <div className="settings-row">
                <span>Min EV (%)</span>
                <input className="input input--tiny" type="number" min="0" max="50" step="0.5" value={(config.minEdge * 100).toFixed(1)} onChange={e => updateConfig({ minEdge: Number(e.target.value) / 100 })} />
              </div>
              {real ? (
                <label className="broker-confirm">
                  <input type="checkbox" checked={allowReal} onChange={e => setAllowReal(e.target.checked)} />
                  I understand this is a real-money automation.
                </label>
              ) : null}
              <div className="pro-actions">
                {pro.armed ? (
                  <button type="button" className="btn btn--danger" onClick={() => pro.disarm()}><Icon name="pause" size={14} /> Disarm</button>
                ) : (
                  <button type="button" className="btn btn--primary" onClick={arm} disabled={!connected || (real && !allowReal)}><Icon name="play" size={14} /> Arm autotrader</button>
                )}
                <button type="button" className="btn btn--soft" onClick={scanNow} disabled={scan.scanning}><Icon name="refresh" size={14} /> {scan.scanning ? 'Scanning…' : 'Scan now'}</button>
                <button type="button" className="btn btn--soft" onClick={() => pro.reset()}><Icon name="trash" size={14} /> Reset</button>
              </div>
              {notice.text ? <p className={notice.kind === 'warn' ? 'broker-warn' : 'broker-notice'}>{notice.text}</p> : null}
              {message ? <p className="broker-error">{message}</p> : null}
              {pro.error && !/thin-edge/i.test(pro.error) ? <p className="broker-error">{reasonLabel(pro.error)}</p> : null}
              {!message && broker.state.error ? (
                <p className={/Quote edge .* is below the/i.test(broker.state.error) ? 'broker-warn' : 'broker-error'}>
                  {broker.state.error}
                </p>
              ) : null}
              {!connected ? <p className="settings-note">Connect a Deriv account in Broker before arming.</p> : null}
              <p className="settings-note">Real accounts use half the configured session loss cap and require the confirmation checkbox.</p>
            </section>

            <section className="settings-card">
              <h3>Live state</h3>
              <div className="settings-kv"><span>First edge</span><strong>{firstEdge ? `${firstEdge.symbol} · ${firstEdge.label}` : '—'}</strong></div>
              <div className="settings-kv"><span>Last decision</span><strong>{pro.lastDecision ? `${pro.lastDecision.symbol || '—'} · ${pro.lastDecision.label}` : '—'}</strong></div>
              <div className="settings-kv"><span>Last reason</span><strong>{pro.lastDecision ? 'Qualified' : reasonLabel(pro.error)}</strong></div>
              <div className="settings-kv"><span>Last trade</span><strong>{pro.lastTrade ? `${pro.lastTrade.symbol || '—'} · ${pro.lastTrade.label} · ${pro.lastTrade.expiryLabel}` : '—'}</strong></div>
              <div className="settings-kv"><span>Trades placed</span><strong>{pro.trades.length}</strong></div>
              {summary.confidenceBoost > 0 ? <div className="settings-kv"><span>Adaptive gate boost</span><strong>+{summary.confidenceBoost}%</strong></div> : null}
              {summary.cooling?.length ? <div className="settings-kv"><span>Cooling markets</span><strong>{summary.cooling.map(c => `${c.symbol} (${c.remainingSec}s)`).join(', ')}</strong></div> : null}
              <div className="pro-log">
                {pro.logs.length ? pro.logs.slice(0, 12).map((l, i) => (
                  <div key={`${l.at}-${i}`} className={`pine-log__row is-${l.kind}`}><span>{new Date(l.at).toLocaleTimeString('en-GB')}</span>{l.text}</div>
                )) : <p className="settings-note">No autotrader events yet.</p>}
              </div>
            </section>
          </div>

          {pro.trades.length ? (
            <section className="settings-card">
              <h3>Recent Pro tickets</h3>
              <div className="pro-trades">
                {pro.trades.slice(0, 6).map((t, i) => (
                  <div className="pro-trade" key={`${t.at}-${i}`}>
                    <div><strong>{t.symbol || '—'} · {t.label}</strong><span>{t.tradeType === 'multiplier' ? `x${t.multiplier} · ${t.riskReward}R` : t.tradeType === 'risefall' ? t.expiryLabel : `${t.barrierPct.toFixed(3)}% · ${t.expiryLabel}`}</span></div>
                    <div><strong>{t.confidence}%</strong><span>{fmtPct(t.ev * 100, 1)} EV</span></div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <div className="settings-about">
            <Icon name="warning" size={15} />
            <span>Autotrading scans all open markets for the selected family (Touch + No Touch by default) and takes the first edge that clears the gates. It is session-only and stops on account change, logout, the trade cap, the session loss cap or two consecutive losses. It is still a statistical filter, not a guarantee.</span>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
