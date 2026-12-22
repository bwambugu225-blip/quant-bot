import React from 'react';
import Modal from './Modal.jsx';
import Icon from './Icon.jsx';
import { fmtPrice, sparkPath } from '../format.js';
import { PINE_PRESETS, tryRunPine } from '../pine/index.js';

const SCRIPT_KEY = 'apex_pine_script_v1';

function readScript() {
  try { return localStorage.getItem(SCRIPT_KEY) || PINE_PRESETS[0].script; } catch { return PINE_PRESETS[0].script; }
}
function writeScript(script) {
  try { localStorage.setItem(SCRIPT_KEY, script); } catch { /* storage can be blocked */ }
}

function PlotPreview({ plot }) {
  const values = (plot?.values || []).filter(Number.isFinite);
  if (!values.length) return null;
  const path = sparkPath(values, 260, 54, 4);
  const last = values[values.length - 1];
  return (
    <div className="pine-plot">
      <div className="pine-plot__head">
        <span>{plot.title}</span>
        <strong>{Number(last).toFixed(4)}</strong>
      </div>
      <svg viewBox="0 0 260 54" className="pine-plot__svg" aria-hidden="true">
        {path ? <path d={path} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /> : null}
      </svg>
    </div>
  );
}

export default function PineModal({
  open, onClose, candles, symbolInfo, timeframeId, decimals, lastPrice, analysis, broker, automation,
}) {
  const [script, setScript] = React.useState(readScript);
  const [preset, setPreset] = React.useState(PINE_PRESETS[0].id);
  const [result, setResult] = React.useState(null);
  const [error, setError] = React.useState(null);
  const [running, setRunning] = React.useState(false);
  const [mode, setMode] = React.useState(automation.config?.mode || 'touch');
  const [stake, setStake] = React.useState(automation.config?.stake || 1);
  const [maxTrades, setMaxTrades] = React.useState(automation.config?.maxTrades || 5);
  const [allowReal, setAllowReal] = React.useState(false);
  const [tab, setTab] = React.useState('editor');
  const [armError, setArmError] = React.useState('');

  React.useEffect(() => {
    if (!open) return;
    const stored = readScript();
    setScript(stored);
    setPreset(PINE_PRESETS.find(p => p.script === stored)?.id || 'custom');
    automation.setScript(stored);
  }, [open]);

  React.useEffect(() => {
    automation.setScript(script);
    writeScript(script);
  }, [script]);

  React.useEffect(() => {
    automation.setConfig({ name: preset, mode, stake: Number(stake), maxTrades: Number(maxTrades), allowReal });
  }, [preset, mode, stake, maxTrades, allowReal]);

  const loadPreset = id => {
    if (id === 'custom') { setPreset('custom'); return; }
    const p = PINE_PRESETS.find(x => x.id === id);
    if (!p) return;
    setPreset(id);
    setScript(p.script);
    setResult(null);
    setError(null);
  };

  const run = () => {
    setRunning(true);
    setError(null);
    const out = tryRunPine(script, candles, {
      symbol: symbolInfo?.symbol,
      currency: broker.state.currency || 'USD',
      decimals,
      timeframeId,
      initialCapital: 1000,
    });
    if (out.ok) setResult(out.result);
    else { setResult(null); setError(out.error); }
    setRunning(false);
  };

  const arm = () => {
    setArmError('');
    const closed = candles.length > 1 ? candles.slice(0, -1) : candles;
    const probe = tryRunPine(script, closed, {
      symbol: symbolInfo?.symbol,
      currency: broker.state.currency || 'USD',
      decimals,
      timeframeId,
      initialCapital: 1000,
    });
    if (!probe.ok) {
      setArmError(`Line ${probe.error.line}: ${probe.error.message}`);
      return;
    }
    const res = automation.arm({
      script,
      config: { name: preset, mode, stake: Number(stake), maxTrades: Number(maxTrades), allowReal },
    });
    if (!res.ok) setArmError(res.error || 'Could not arm');
  };

  const stats = result?.stats;
  const entry = result?.latestEntry;
  const connected = !!broker.state.auth;
  const real = broker.state.accountType === 'real';

  React.useEffect(() => {
    if (real && automation.armed && !allowReal) automation.disarm();
  }, [real, allowReal, automation.armed, automation.disarm]);

  return (
    <Modal open={open} onClose={onClose} title="Pine automation" subtitle="A tested Pine Script subset that can drive Touch / No Touch orders." size="lg">
      <div className="broker-tabs" role="tablist">
        <button type="button" className={`broker-tab ${tab === 'editor' ? 'is-active' : ''}`} onClick={() => setTab('editor')}>Editor</button>
        <button type="button" className={`broker-tab ${tab === 'automation' ? 'is-active' : ''}`} onClick={() => setTab('automation')}>Automation</button>
      </div>

      {tab === 'editor' ? (
        <div className="pine-grid">
          <section className="settings-card pine-editor">
            <div className="pine-editor__head">
              <h3>Script</h3>
              <select className="select select--compact" value={preset} onChange={e => loadPreset(e.target.value)}>
                {PINE_PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                <option value="custom">Custom script</option>
              </select>
            </div>
            <textarea className="pine-code" value={script} onChange={e => { setPreset('custom'); setScript(e.target.value); setResult(null); setError(null); }} spellCheck="false" />
            <div className="pine-actions">
              <button type="button" className="btn btn--primary" onClick={run} disabled={running || !candles.length}>
                <Icon name="play" size={14} /> {running ? 'Running…' : 'Run backtest'}
              </button>
              <span className="muted">{candles.length} bars · {timeframeId} · {symbolInfo?.symbol}</span>
            </div>
            {error ? <p className="broker-error">Line {error.line}: {error.message}</p> : null}
          </section>

          <section className="settings-card">
            <h3>Result</h3>
            {stats ? (
              <>
                <div className="pine-stats">
                  <div><span>Trades</span><strong>{stats.trades}</strong></div>
                  <div><span>Win rate</span><strong>{stats.winRate.toFixed(1)}%</strong></div>
                  <div><span>Net</span><strong className={stats.netPct >= 0 ? 'up' : 'down'}>{stats.netPct >= 0 ? '+' : ''}{stats.netPct.toFixed(2)}%</strong></div>
                  <div><span>Max DD</span><strong>{stats.maxDrawdown.toFixed(2)}%</strong></div>
                  <div><span>Profit factor</span><strong>{Number.isFinite(stats.profitFactor) ? stats.profitFactor.toFixed(2) : '—'}</strong></div>
                  <div><span>Equity</span><strong>{stats.equity.toFixed(2)}</strong></div>
                </div>
                <div className="settings-kv"><span>Latest signal</span><strong>{entry ? `${entry.side.toUpperCase()} @ ${fmtPrice(entry.price, decimals)}` : '—'}</strong></div>
                <div className="settings-kv"><span>Signal bar</span><strong>{entry ? entry.bar : '—'}</strong></div>
                <div className="settings-kv"><span>Spot</span><strong>{fmtPrice(lastPrice, decimals)}</strong></div>
                {result.plots.slice(0, 2).map(p => <PlotPreview key={p.title} plot={p} />)}
                {result.alerts.length ? <p className="settings-note">Alerts: {result.alerts.map(a => a.title).join(', ')}</p> : null}
              </>
            ) : <p className="settings-note">Run a script to see its trade count, win rate and latest signal.</p>}
          </section>
        </div>
      ) : null}

      {tab === 'automation' ? (
        <div className="pine-grid">
          <section className="settings-card">
            <h3>Order mapping</h3>
            <div className="settings-row">
              <span>Contract</span>
              <div className="segmented">
                <button type="button" className={mode === 'touch' ? 'is-active' : ''} onClick={() => setMode('touch')}>Touch</button>
                <button type="button" className={mode === 'no_touch' ? 'is-active' : ''} onClick={() => setMode('no_touch')}>No Touch</button>
              </div>
            </div>
            <div className="settings-row">
              <span>Stake ({broker.state.currency || 'USD'})</span>
              <input className="input input--tiny" type="number" min="0.35" step="0.05" value={stake} onChange={e => setStake(Number(e.target.value))} />
            </div>
            <div className="settings-row">
              <span>Max trades</span>
              <input className="input input--tiny" type="number" min="1" step="1" value={maxTrades} onChange={e => setMaxTrades(Number(e.target.value))} />
            </div>
            {real ? (
              <label className="broker-confirm">
                <input type="checkbox" checked={allowReal} onChange={e => setAllowReal(e.target.checked)} />
                I understand this is a real-money automation.
              </label>
            ) : null}
            <div className="settings-kv"><span>Market</span><strong>{symbolInfo?.symbol} · {timeframeId}</strong></div>
            <div className="settings-kv"><span>Broker</span><strong>{connected ? `${broker.state.accountId} · ${real ? 'real' : 'demo'}` : 'not connected'}</strong></div>
            <div className="settings-kv"><span>Balance</span><strong>{connected ? `${broker.state.currency} ${Number(broker.state.balance || 0).toFixed(2)}` : '—'}</strong></div>
            {automation.armed ? (
              <button type="button" className="btn btn--danger btn--block" onClick={() => automation.disarm()}><Icon name="pause" size={14} /> Disarm automation</button>
            ) : (
              <button type="button" className="btn btn--primary btn--block" onClick={arm} disabled={!connected || candles.length < 60 || (real && !allowReal)}><Icon name="play" size={14} /> Arm automation</button>
            )}
            {armError ? <p className="broker-error">{armError}</p> : null}
            <p className="settings-note">The runner acts once per new closed bar. It skips stale or already-traded signals, waits for ATR, refuses an expiry whose modelled edge is below 4%, and halts after two consecutive losses or a 5.00 session loss (2.50 on a real account).</p>
          </section>

          <section className="settings-card">
            <h3>Automation state</h3>
            <div className="settings-kv"><span>Status</span><strong className={automation.armed ? 'up' : 'muted'}>{automation.armed ? 'ARMED' : 'DISARMED'}</strong></div>
            <div className="settings-kv"><span>Last signal</span><strong>{automation.lastSignal ? `${automation.lastSignal.side.toUpperCase()} @ ${fmtPrice(automation.lastSignal.price, decimals)}` : '—'}</strong></div>
            <div className="settings-kv"><span>Last order</span><strong>{automation.lastTrade ? `${automation.lastTrade.side} ${automation.lastTrade.direction} ${automation.lastTrade.duration}${automation.lastTrade.unit}` : '—'}</strong></div>
            {automation.error ? <p className="broker-error">{automation.error}</p> : null}
            <div className="pine-log">
              {automation.logs.length ? automation.logs.slice(0, 8).map((l, i) => (
                <div key={`${l.at}-${i}`} className={`pine-log__row is-${l.kind}`}><span>{new Date(l.at).toLocaleTimeString('en-GB')}</span>{l.text}</div>
              )) : <p className="settings-note">No automation events yet.</p>}
            </div>
          </section>
        </div>
      ) : null}

      <div className="settings-about">
        <Icon name="warning" size={15} />
        <span>Pine Script is a TradingView language. This workspace implements a practical subset locally; it is not TradingView and does not execute TradingView-hosted scripts. Automation is a statistical filter, not a guarantee.</span>
      </div>
    </Modal>
  );
}
