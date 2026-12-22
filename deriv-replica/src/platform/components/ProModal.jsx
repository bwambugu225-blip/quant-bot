import React from 'react';
import Modal from './Modal.jsx';
import Icon from './Icon.jsx';
import { fmtPrice, fmtPct } from '../format.js';
import { buildProDecision } from '../pro/decision.js';

const REASONS = {
  'warming-up': 'Warming up',
  'no-volatility': 'No volatility estimate',
  'no-plan': 'No expiry clears the edge gate',
  'low-confidence': 'Confidence below the floor',
  'thin-edge': 'Expected value below the floor',
  'stand-aside': 'Standing aside',
  'position-open': 'A contract is already open',
  'cooldown': 'Cooldown is active',
  'trade-cap': 'Trade cap reached',
  'loss-cap': 'Session loss cap reached',
  'loss-streak': 'Consecutive-loss halt',
  'broker-not-connected': 'Broker is not connected',
  'real-not-confirmed': 'Real-money confirmation is missing',
  'order-rejected': 'Order rejected',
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

function Metric({ label, value, tone }) {
  return (
    <div className={`pro-metric ${tone || ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

export default function ProModal({
  open, onClose, broker, symbolInfo, lastPrice, decimals, timeframeId, analysis, multi, pro,
}) {
  const [tab, setTab] = React.useState('insights');
  const [previewMode, setPreviewMode] = React.useState('auto');
  const [stake, setStake] = React.useState(1);
  const [allowReal, setAllowReal] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [nonce, setNonce] = React.useState(0);
  const [config, setConfig] = React.useState(() => ({ ...pro.config }));

  React.useEffect(() => {
    if (!open) return;
    setTab('insights');
    setMessage('');
    setAllowReal(false);
    setConfig({ ...pro.config });
  }, [open]);

  const decision = React.useMemo(() => (open ? buildProDecision({
    analysis,
    multi,
    symbolInfo,
    lastPrice,
    decimals,
    timeframeId,
    mode: previewMode,
  }) : null), [open, analysis, multi, symbolInfo?.symbol, lastPrice, decimals, timeframeId, previewMode, nonce]);

  if (!open || !decision) return null;
  const insights = decision.insights;
  const trade = decision.action === 'trade';
  const connected = !!broker.state.auth;
  const real = broker.state.accountType === 'real';
  const currency = broker.state.currency || 'USD';
  const spot = Number(lastPrice) > 0 ? fmtPrice(lastPrice, decimals) : '—';
  const summary = pro.summary || { settled: 0, wins: 0, losses: 0, pnl: 0, winRate: null, open: 0 };

  const updateConfig = patch => {
    const next = { ...config, ...patch };
    setConfig(next);
    pro.setConfig(next);
  };

  const place = () => {
    setMessage('');
    if (!trade) return;
    if (!connected) { setMessage('Connect a Deriv account first.'); return; }
    if (real && !allowReal) { setMessage('Tick the real-money confirmation first.'); return; }
    try {
      broker.placeTouch({
        side: decision.side,
        barrier: decision.barrier,
        stake: Number(stake),
        duration: decision.duration,
        unit: decision.unit,
        symbol: symbolInfo?.symbol,
        source: 'pro',
        signal: {
          bias: decision.bias,
          score: decision.score,
          confidence: decision.confidence,
          timeframeId: decision.timeframeId,
          label: decision.label,
          reasons: decision.rationale.slice(0, 2),
        },
        prob: decision.prob,
        minEdge: decision.minEdge,
      });
      setMessage('Proposal sent. The venue quote will fill the order.');
    } catch (err) {
      setMessage(err.message || 'Order rejected');
    }
  };

  const arm = () => {
    setMessage('');
    const result = pro.arm({ ...config, allowReal });
    if (!result.ok) setMessage(result.error || 'Could not arm the autotrader');
  };

  const scan = () => {
    setMessage('');
    const result = pro.scanNow();
    if (result.ok) setMessage('Autotrader placed a Pro ticket.');
    else setMessage(reasonLabel(result.reason));
  };

  const best = trade ? decision : decision.best;
  const candidates = decision.candidates || [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="APEX Pro"
      subtitle="Deterministic market insights, an explicit Touch / No Touch decision and a guarded autotrader."
      size="lg"
    >
      <div className="broker-tabs" role="tablist">
        <button type="button" className={`broker-tab ${tab === 'insights' ? 'is-active' : ''}`} onClick={() => setTab('insights')}>Insights</button>
        <button type="button" className={`broker-tab ${tab === 'decision' ? 'is-active' : ''}`} onClick={() => setTab('decision')}>Decision</button>
        <button type="button" className={`broker-tab ${tab === 'autotrade' ? 'is-active' : ''}`} onClick={() => setTab('autotrade')}>Autotrade</button>
      </div>

      {tab === 'insights' ? (
        <div className="pro-stack">
          <section className="pro-hero">
            <div className={`pro-grade pro-grade--${insights.grade.replace('+', 'plus')}`}>{insights.grade}</div>
            <div className="pro-hero__body">
              <span className="pro-kicker">Pro AI market read · {timeframeId} · {symbolInfo?.symbol || '—'}</span>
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
              <div className="settings-kv"><span>Support</span><strong>{insights.invalidation.support != null ? fmtPrice(insights.invalidation.support, decimals) : '—'}</strong></div>
              <div className="settings-kv"><span>Resistance</span><strong>{insights.invalidation.resistance != null ? fmtPrice(insights.invalidation.resistance, decimals) : '—'}</strong></div>
              <div className="settings-kv"><span>Pivot</span><strong>{insights.invalidation.pivot != null ? fmtPrice(insights.invalidation.pivot, decimals) : '—'}</strong></div>
              <div className="settings-kv"><span>VWAP</span><strong>{insights.invalidation.vwap != null ? fmtPrice(insights.invalidation.vwap, decimals) : '—'}</strong></div>
              <p className="settings-note">A close through support or resistance invalidates the directional read. The decision is re-priced on every tick.</p>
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
              )) : <p className="settings-note">Timeframe scan is still loading.</p>}
            </section>
          </div>

          {insights.warnings.length ? (
            <section className="pro-warnings">
              <div className="pro-warnings__head"><Icon name="warning" size={14} /> Risk flags</div>
              <ul>{insights.warnings.map(w => <li key={w}>{w}</li>)}</ul>
            </section>
          ) : null}

          <div className="settings-about">
            <Icon name="info" size={15} />
            <span>Pro is a statistical read built from the same indicators as the chart. It is not a language model, a forecast or a guarantee. Touch / No Touch contracts can lose the full stake.</span>
          </div>
        </div>
      ) : null}

      {tab === 'decision' ? (
        <div className="pro-stack">
          <section className={`pro-decision ${trade ? 'is-trade' : 'is-stand'}`}>
            <div className="pro-decision__head">
              <div>
                <span className="pro-kicker">Pro AI trade decision</span>
                <h3>{trade ? decision.label : 'STAND ASIDE'}</h3>
                <p>
                  {trade
                    ? `${decision.confidence}% confidence · grade ${decision.grade} · ${biasLabel(decision.bias)} bias`
                    : `${reasonLabel(decision.reason)} · ${decision.confidence}% confidence`}
                </p>
              </div>
              <div className={`pro-grade pro-grade--${decision.grade.replace('+', 'plus')}`}>{decision.grade}</div>
            </div>

            {trade ? (
              <>
                <div className="pro-metrics">
                  <Metric label="Barrier" value={`${decision.barrierPct.toFixed(3)}%`} />
                  <Metric label="Barrier price" value={fmtPrice(decision.barrier, decimals)} />
                  <Metric label="Expiry" value={decision.expiryLabel} />
                  <Metric label="Model hit" value={`${(decision.prob * 100).toFixed(1)}%`} tone="is-up" />
                  <Metric label="Modelled EV" value={fmtPct(decision.ev * 100, 1)} tone={decision.ev >= 0 ? 'is-up' : 'is-down'} />
                  <Metric label="Payout est." value={`${decision.payout.toFixed(2)}×`} />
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
                      <button type="button" className={previewMode === 'auto' ? 'is-active' : ''} onClick={() => setPreviewMode('auto')}>Auto</button>
                      <button type="button" className={previewMode === 'touch' ? 'is-active' : ''} onClick={() => setPreviewMode('touch')}>Touch</button>
                      <button type="button" className={previewMode === 'no_touch' ? 'is-active' : ''} onClick={() => setPreviewMode('no_touch')}>No Touch</button>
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
                    <button type="button" className="btn btn--primary" onClick={place} disabled={!connected || (real && !allowReal) || !(Number(stake) > 0)}>
                      <Icon name="zap" size={14} /> Trade this decision
                    </button>
                    <button type="button" className="btn btn--soft" onClick={() => setNonce(n => n + 1)}>
                      <Icon name="refresh" size={14} /> Refresh
                    </button>
                  </div>
                  {message ? <p className="broker-error">{message}</p> : null}
                  {broker.state.error ? <p className="broker-error">{broker.state.error}</p> : null}
                  {!connected ? <p className="settings-note">Connect a Deriv account in Broker to place the ticket.</p> : null}
                </div>
              </>
            ) : (
              <>
                <p className="pro-stand__copy">
                  {decision.reason === 'warming-up'
                    ? 'The Pro engine needs 60 closed bars before it will size a Touch / No Touch ticket.'
                    : decision.reason === 'no-volatility'
                      ? 'ATR is not usable yet, so the barrier and expiry cannot be priced.'
                      : decision.reason === 'no-plan'
                        ? 'No expiry keeps the modelled edge above the gate at this volatility and barrier.'
                        : decision.reason === 'thin-edge'
                          ? 'The best ticket is below the expected-value gate. Pro will not force a trade.'
                          : 'The confluence read is below the confidence floor. Pro will not force a trade.'}
                </p>
                {decision.best ? (
                  <div className="pro-stand__best">
                    <span>Closest candidate</span>
                    <strong>{decision.best.label} · {decision.best.expiryLabel} · {decision.best.confidence}%</strong>
                    <span>{decision.best.barrierPct.toFixed(3)}% barrier · {fmtPct(decision.best.ev * 100, 1)} EV</span>
                  </div>
                ) : null}
                <div className="pro-actions">
                  <button type="button" className="btn btn--soft" onClick={() => setNonce(n => n + 1)}><Icon name="refresh" size={14} /> Refresh read</button>
                </div>
              </>
            )}
          </section>

          {candidates.length ? (
            <section className="settings-card">
              <h3>Candidate ladder</h3>
              <div className="pro-candidates">
                {candidates.map(c => {
                  const isBest = best && c.side === best.side && c.direction === best.direction;
                  return (
                    <div className={`pro-candidate ${isBest ? 'is-best' : ''}`} key={`${c.side}:${c.direction}`}>
                      <div className="pro-candidate__head">
                        <strong>{c.label}</strong>
                        <span>{c.confidence}% · {c.grade}</span>
                      </div>
                      <div className="pro-candidate__meta">
                        <span>{c.barrierPct.toFixed(3)}% barrier</span>
                        <span>{c.expiryLabel}</span>
                        <span>{fmtPct(c.ev * 100, 1)} EV</span>
                      </div>
                      <div className="pro-candidate__bar"><span style={{ width: `${c.confidence}%` }} /></div>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          <div className="settings-about">
            <Icon name="warning" size={15} />
            <span>Touch / No Touch are binary contracts. The barrier is a price level, not a forecast. The broker's live quote gate can reject a ticket whose real payout is worse than the model.</span>
          </div>
        </div>
      ) : null}

      {tab === 'autotrade' ? (
        <div className="pro-stack">
          <section className={`pro-autostatus ${pro.armed ? 'is-armed' : ''}`}>
            <div>
              <span className="pro-kicker">Pro autotrader</span>
              <h3>{pro.armed ? 'ARMED' : 'DISARMED'}</h3>
              <p>{pro.armed ? `Scanning ${symbolInfo?.symbol || 'the chart'} · ${timeframeId} on each new closed bar.` : 'Arm the controller to let Pro execute its own decisions on the current chart market.'}</p>
              <p className="settings-note">{connected ? `${broker.state.accountId} · ${real ? 'REAL' : 'DEMO'} · ${currency} ${Number(broker.state.balance || 0).toFixed(2)}` : 'No broker connected'}</p>
            </div>
            <div className="pro-autostatus__stats">
              <div><span>Open</span><strong>{summary.open}</strong></div>
              <div><span>Settled</span><strong>{summary.settled}</strong></div>
              <div><span>Win rate</span><strong>{summary.winRate != null ? `${summary.winRate.toFixed(0)}%` : '—'}</strong></div>
              <div><span>P&L</span><strong className={summary.pnl >= 0 ? 'up' : 'down'}>{summary.pnl >= 0 ? '+' : ''}{summary.pnl.toFixed(2)}</strong></div>
            </div>
          </section>

          <div className="pro-grid">
            <section className="settings-card">
              <h3>Risk controls</h3>
              <div className="settings-row">
                <span>Mode</span>
                <div className="segmented">
                  <button type="button" className={config.mode === 'auto' ? 'is-active' : ''} onClick={() => updateConfig({ mode: 'auto' })}>Auto</button>
                  <button type="button" className={config.mode === 'touch' ? 'is-active' : ''} onClick={() => updateConfig({ mode: 'touch' })}>Touch</button>
                  <button type="button" className={config.mode === 'no_touch' ? 'is-active' : ''} onClick={() => updateConfig({ mode: 'no_touch' })}>No Touch</button>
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
                <button type="button" className="btn btn--soft" onClick={scan} disabled={!pro.armed}><Icon name="refresh" size={14} /> Scan now</button>
                <button type="button" className="btn btn--soft" onClick={() => pro.reset()}><Icon name="trash" size={14} /> Reset</button>
              </div>
              {message ? <p className="broker-error">{message}</p> : null}
              {pro.error ? <p className="broker-error">{reasonLabel(pro.error)}</p> : null}
              {broker.state.error ? <p className="broker-error">{broker.state.error}</p> : null}
              {!connected ? <p className="settings-note">Connect a Deriv account in Broker before arming.</p> : null}
              <p className="settings-note">Real accounts use half the configured session loss cap and require the confirmation checkbox.</p>
            </section>

            <section className="settings-card">
              <h3>Live state</h3>
              <div className="settings-kv"><span>Last decision</span><strong>{pro.lastDecision ? (pro.lastDecision.action === 'trade' ? pro.lastDecision.label : 'STAND ASIDE') : '—'}</strong></div>
              <div className="settings-kv"><span>Last reason</span><strong>{pro.lastDecision ? (pro.lastDecision.action === 'trade' ? 'Qualified' : reasonLabel(pro.lastDecision.reason)) : '—'}</strong></div>
              <div className="settings-kv"><span>Last trade</span><strong>{pro.lastTrade ? `${pro.lastTrade.label} · ${pro.lastTrade.expiryLabel}` : '—'}</strong></div>
              <div className="settings-kv"><span>Trades placed</span><strong>{pro.trades.length}</strong></div>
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
                    <div><strong>{t.label}</strong><span>{t.barrierPct.toFixed(3)}% · {t.expiryLabel}</span></div>
                    <div><strong>{t.confidence}%</strong><span>{fmtPct(t.ev * 100, 1)} EV</span></div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <div className="settings-about">
            <Icon name="warning" size={15} />
            <span>Autotrading is session-only and stops on account change, logout, the trade cap, the session loss cap or two consecutive losses. It is still a statistical filter, not a guarantee.</span>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
