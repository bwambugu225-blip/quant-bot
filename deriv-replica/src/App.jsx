import React from 'react';
import Chart, { OVERLAY_DEFS } from './components/Chart.jsx';
import Watchlist from './components/Watchlist.jsx';
import TradePanel from './components/TradePanel.jsx';
import AnalysisPanel from './components/AnalysisPanel.jsx';
import StatusBar from './components/StatusBar.jsx';
import { Book, Logs } from './components/Tables.jsx';
import { Modal, LoginModal, IndicatorPicker } from './components/Modals.jsx';
import { useTerminal } from './lib/useTerminal.js';
import { symbolInfo, pipSize } from './lib/symbols.js';
import { TIMEFRAMES, TICK_BAR_SIZES } from './lib/marketStore.js';
import { studyKey } from './lib/studies.js';
import { CURRENCY, money } from './lib/format.js';

const CHART_MODES = [['candles', 'Candles'], ['heiken', 'Heikin'], ['line', 'Line'], ['area', 'Area']];
const DRAW_TOOLS = [
  ['cursor', '↖', 'Cursor / pan'],
  ['hline', '─', 'Horizontal line'],
  ['trend', '╱', 'Trend line'],
];
const DRAW_KEY = 'deriv_chart_drawings';

function loadDrawings() {
  try { const raw = localStorage.getItem(DRAW_KEY); return raw ? JSON.parse(raw) : {}; } catch (e) { return {}; }
}

export default function App() {
  const { terminal, client, state, tick, logs, toast, health, login, loginWithOAuth, logout, switchAccount } = useTerminal();

  const [barSource, setBarSource] = React.useState('time');    // time | tickbar | tick
  const [tickSize, setTickSize] = React.useState(10);
  const [chartMode, setChartMode] = React.useState('candles');
  const [overlays, setOverlays] = React.useState(['ema9', 'ema21']);
  const [studies, setStudies] = React.useState([]);
  const [tool, setTool] = React.useState('cursor');
  const [drawingsBySym, setDrawingsBySym] = React.useState(loadDrawings);
  const [dockTab, setDockTab] = React.useState('trade');
  const [barrier, setBarrier] = React.useState(null);
  const [pickBarrier, setPickBarrier] = React.useState(false);
  const [indOpen, setIndOpen] = React.useState(false);
  const [loginOpen, setLoginOpen] = React.useState(false);
  const [logOpen, setLogOpen] = React.useState(false);
  const [guideOpen, setGuideOpen] = React.useState(false);

  const symbol = state?.selectedSymbol || 'R_75';
  const info = symbolInfo(symbol);
  const tf = state?.selectedTf || '5s';

  const drawings = drawingsBySym[symbol] || [];
  React.useEffect(() => {
    try { localStorage.setItem(DRAW_KEY, JSON.stringify(drawingsBySym)); } catch (e) { /* storage may be blocked */ }
  }, [drawingsBySym]);

  // A barrier belongs to the market it was placed against.
  React.useEffect(() => { setBarrier(null); setPickBarrier(false); }, [symbol]);

  const candles = React.useMemo(() => {
    if (barSource === 'tick') {
      const { times, prices } = terminal.store.ticks(symbol);
      const n = Math.min(times.length, prices.length);
      const from = Math.max(0, n - 600);
      const out = [];
      for (let i = from; i < n; i++) {
        const p = prices[i];
        out.push({ epoch: times[i], open: p, high: p, low: p, close: p, ticks: 1, volume: 1 });
      }
      return out;
    }
    if (barSource === 'tickbar') return terminal.store.tickBars(symbol, tickSize);
    return terminal.store.candles(symbol, tf);
  }, [terminal, symbol, tf, tick, barSource, tickSize]);

  const digits = React.useMemo(() => terminal.store.digits(symbol), [terminal, symbol, tick]);
  const price = tick?.sym === symbol ? tick.price : (terminal.store.lastPrice(symbol) ?? null);

  const prev = React.useRef(price);
  const up = price != null && prev.current != null ? price >= prev.current : true;
  React.useEffect(() => { if (price != null) prev.current = price; }, [price]);
  const open = terminal.store.openPrice(symbol);
  const chg = open && price ? ((price - open) / open) * 100 : null;

  const addDrawing = d => setDrawingsBySym(p => ({
    ...p,
    [symbol]: [...(p[symbol] || []), { ...d, id: `${Date.now()}-${Math.round(Math.random() * 1e6)}` }],
  }));
  const clearDrawings = () => setDrawingsBySym(p => ({ ...p, [symbol]: [] }));
  const pickFromChart = p => { setBarrier(p); setPickBarrier(false); };

  const addStudy = study => {
    setStudies(prev => (prev.some(s => studyKey(s) === studyKey(study)) ? prev : [...prev, study]));
    setIndOpen(false);
  };
  const removeStudy = study => setStudies(prev => prev.filter(s => studyKey(s) !== studyKey(study)));
  const toggleOverlay = key => setOverlays(prev => (prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]));

  const live = !!state?.loggedIn;
  const dp = pipSize(symbol);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand__mark">S</span>
          <span className="brand__name">SYNTH DESK</span>
          <span className="brand__sub">Deriv synthetics · charting &amp; touch</span>
        </div>
        <div className="topbar__spacer" />
        <div className="conn">
          <span className={`dot ${live ? 'is-live is-pulse' : health?.connected ? 'is-warn' : ''}`} />
          <span>{live ? 'LIVE' : health?.connected ? 'FEED' : 'CONNECTING'}</span>
          <span style={{ color: 'var(--text-mute)' }}>· {health?.ticks ?? 0} ticks</span>
        </div>
        <button className="btn btn--ghost btn--sm" onClick={() => setLogOpen(true)} type="button">Log</button>
        <button className="btn btn--ghost btn--sm" onClick={() => setGuideOpen(true)} type="button">?</button>
        {state?.loggedIn ? (
          <div className="acct">
            <span className="acct__bal">{money(state.balance, state.currency)}</span>
            <span className="acct__cur">{state.currency || CURRENCY}</span>
            <span className={`acct__type ${state.accountType === 'real' ? 'is-real' : ''}`}>{state.accountType}</span>
            {state.accounts?.length > 1 && (
              <select className="sel" value={state.accountId || ''} onChange={e => switchAccount(e.target.value)} style={{ maxWidth: 118 }}>
                {state.accounts.map(a => <option key={a.account} value={a.account}>{a.account} ({a.currency})</option>)}
              </select>
            )}
            <button className="btn btn--ghost btn--sm" onClick={logout} type="button">Log out</button>
          </div>
        ) : (
          <button className="btn btn--primary" onClick={() => setLoginOpen(true)} type="button">Log in</button>
        )}
      </header>

      <div className="body">
        <Watchlist store={terminal.store} tick={tick} selected={symbol} onSelect={s => terminal.setSymbol(s)} />

        <div className="main">
          <div className="workspace">
            <div className="ctool">
              <div className="symblock">
                <div className="symblock__name">{info.name}</div>
                <div className="symblock__row">
                  <span className={`symblock__price ${up ? 'is-up' : 'is-down'}`}>{price != null ? price.toFixed(dp) : '—'}</span>
                  <span className={`symblock__chg ${chg == null ? 'is-flat' : chg > 0 ? 'is-up' : chg < 0 ? 'is-down' : 'is-flat'}`}>
                    {chg == null ? '—' : `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`}
                  </span>
                  <span className="symblock__sym">{symbol}</span>
                </div>
              </div>

              <div className="tool-sep" />

              <div className="tfbar">
                <button className={`tf${barSource === 'time' ? ' is-active' : ''}`} onClick={() => setBarSource('time')} type="button" title="Clock-based candles">Time</button>
                <button className={`tf${barSource === 'tickbar' ? ' is-active' : ''}`} onClick={() => setBarSource('tickbar')} type="button" title="Fixed tick-count bars">Tick bars</button>
                <button className={`tf${barSource === 'tick' ? ' is-active' : ''}`} onClick={() => setBarSource('tick')} type="button" title="Every tick as a line">Tick</button>
              </div>

              {barSource === 'tickbar' ? (
                <div className="tfbar">
                  {TICK_BAR_SIZES.map(n => (
                    <button key={n} className={`tf${tickSize === n ? ' is-active' : ''}`} onClick={() => setTickSize(n)} type="button">{n}t</button>
                  ))}
                </div>
              ) : barSource === 'time' ? (
                <div className="tfbar tfbar--scroll">
                  {TIMEFRAMES.map(t => (
                    <button key={t.id} className={`tf${tf === t.id ? ' is-active' : ''}`} onClick={() => terminal.setTimeframe(t.id)} type="button">{t.label}</button>
                  ))}
                </div>
              ) : (
                <div className="tfbar"><span className="tf is-active">Per-tick</span></div>
              )}

              <div className="tfbar">
                {CHART_MODES.map(([id, label]) => (
                  <button key={id} className={`tf${chartMode === id ? ' is-active' : ''}`} onClick={() => setChartMode(id)} type="button">{label}</button>
                ))}
              </div>

              <div className="tool-sep" />

              <div className="tfbar drawbar">
                {DRAW_TOOLS.map(([id, glyph, title]) => (
                  <button key={id} className={`tf${tool === id ? ' is-active' : ''}`} onClick={() => setTool(id)} title={title} type="button">{glyph}</button>
                ))}
              </div>

              <div className="topbar__spacer" />
              <button className="btn btn--ghost btn--sm" onClick={() => setIndOpen(true)} type="button">+ Indicator</button>
            </div>

            <div className="overlaybar">
              <span className="overlaybar__label">Overlays</span>
              {OVERLAY_DEFS.map(o => (
                <button key={o.key} className={`chip${overlays.includes(o.key) ? ' is-on' : ''}`} onClick={() => toggleOverlay(o.key)} type="button">
                  <span className="chip__dot" style={{ background: o.color }} />
                  {o.label}
                </button>
              ))}
              {studies.length > 0 && <span className="overlaybar__hint">{studies.length} study{studies.length > 1 ? 'ies' : ''}</span>}
            </div>

            <Chart
              candles={candles}
              symbol={symbol}
              mode={barSource === 'tick' ? 'line' : chartMode}
              overlays={overlays}
              studies={studies}
              onRemoveStudy={removeStudy}
              onRemoveOverlay={toggleOverlay}
              drawings={drawings}
              onAddDrawing={addDrawing}
              onClearDrawings={clearDrawings}
              tool={tool}
              barrier={barrier}
              pickBarrier={pickBarrier}
              onPickPrice={pickFromChart}
            />
          </div>

          <aside className="dock">
            <div className="dock__tabs">
              <button className={`dock__tab${dockTab === 'trade' ? ' is-active' : ''}`} onClick={() => setDockTab('trade')} type="button">Trade</button>
              <button className={`dock__tab${dockTab === 'analysis' ? ' is-active' : ''}`} onClick={() => setDockTab('analysis')} type="button">Analysis</button>
              <button className={`dock__tab${dockTab === 'book' ? ' is-active' : ''}`} onClick={() => setDockTab('book')} type="button">
                Book{state?.openCount ? <span className="dock__badge">{state.openCount}</span> : null}
              </button>
            </div>
            <div className="dock__scroll">
              {dockTab === 'trade' && (
                <>
                  <TradePanel
                    auth={!!state?.loggedIn}
                    onLogin={() => setLoginOpen(true)}
                    onTrade={order => terminal.placeTouch(order)}
                    client={client}
                    symbol={symbol}
                    price={price}
                    currency={state?.currency}
                    barrier={barrier}
                    setBarrier={setBarrier}
                    pickBarrier={pickBarrier}
                    setPickBarrier={setPickBarrier}
                  />
                  {state?.positions?.length > 0 && (
                    <div className="dock__block">
                      <div className="analysis__title">Open <span>{state.positions.length}</span></div>
                      <div className="dock__live">
                        {state.positions.slice(0, 4).map(p => (
                          <div className="livepos" key={p.id}>
                            <span className="livepos__c">{String(p.contractType).replace('ONE', '')}</span>
                            <span className="livepos__s">{p.symbol}</span>
                            <span className={`livepos__p ${p.profit > 0 ? 'is-up' : p.profit < 0 ? 'is-down' : ''}`}>{p.profit >= 0 ? '+' : ''}{money(p.profit || 0, state?.currency)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
              {dockTab === 'analysis' && (
                <AnalysisPanel candles={candles} digits={digits} sym={symbol} price={price} />
              )}
              {dockTab === 'book' && (
                <Book positions={state?.positions ?? []} reports={state?.reports ?? []} onReset={() => terminal.resetSession()} currency={state?.currency} />
              )}
            </div>
          </aside>
        </div>
      </div>

      <StatusBar state={state} health={health} symbol={symbol} />

      {indOpen && <IndicatorPicker existing={studies} onAdd={addStudy} onClose={() => setIndOpen(false)} />}
      {loginOpen && <LoginModal onToken={login} onOAuth={loginWithOAuth} onClose={() => setLoginOpen(false)} />}
      {logOpen && (
        <Modal title="Connection & trade log" onClose={() => setLogOpen(false)} width={720}>
          <div style={{ maxHeight: '62vh', overflow: 'auto' }}><Logs logs={logs} /></div>
        </Modal>
      )}
      {guideOpen && (
        <Modal title="How this desk works" onClose={() => setGuideOpen(false)}>
          <p style={{ color: 'var(--text-dim)', lineHeight: 1.7 }}>
            <b>Deriv synthetics only.</b> The terminal imports <b>1000 ticks</b> per index, aggregates them into
            candles across the full timeframe ladder (5s–15m) and keeps the tape live. The feed reconnects on its
            own and refreshes a stalled stream — a backgrounded tab or a laptop sleep needs no reload.
          </p>
          <p style={{ color: 'var(--text-dim)', lineHeight: 1.7 }}>
            <b>Charting.</b> Drag to pan, scroll or pinch to zoom, double-click to snap back to the live edge.
            Switch between clock candles, fixed tick-count bars and the raw tick line, and between candles,
            Heikin Ashi, line and area. Add any indicator from <b>+ Indicator</b>; price-scale studies overlay the
            candles and oscillators get their own pane. Use the drawing tools for horizontal and trend lines.
          </p>
          <p style={{ color: 'var(--text-dim)', lineHeight: 1.7 }}>
            <b>Trade.</b> Set a Touch/No Touch barrier above or below spot by distance in points, or press
            <b> Pick on chart</b> and click a level. Both Touch and No Touch payouts are quoted live; the two
            buttons place the contract at the barrier shown on the chart.
          </p>
          <p>
            Every amount is shown in Kenyan shillings, the default stake is <b>KES 0.35</b>. Market data needs no
            login; placing a trade requires a Deriv authorisation (OAuth, or an API token with trade scope).
          </p>
        </Modal>
      )}
      {toast && <div className={`toast toast--${toast.kind || 'info'}`}>{toast.msg}</div>}
    </div>
  );
}
