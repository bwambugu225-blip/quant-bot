import React from 'react';
import Chart, { OVERLAY_DEFS } from './components/Chart.jsx';
import Watchlist from './components/Watchlist.jsx';
import TradePanel from './components/TradePanel.jsx';
import QuickTrade from './components/QuickTrade.jsx';
import StatusBar from './components/StatusBar.jsx';
import { Modal, LoginModal, IndicatorPicker, Logs } from './components/Modals.jsx';
import { useTerminal } from './lib/useTerminal.js';
import { SYMBOLS, symbolInfo, pipSize } from './lib/symbols.js';
import { barrierFromPercent } from './lib/contracts.js';
import { TIMEFRAMES, TICK_BAR_SIZES } from './lib/marketStore.js';
import { studyKey } from './lib/studies.js';
import { buildInsight } from './lib/insight.js';
import { analyzePriceAction } from './lib/priceAction.js';
import { CURRENCY, DEFAULT_STAKE, DISPLAY_CURRENCIES, money } from './lib/format.js';

const CHART_MODES = [['candles', 'Candles'], ['heiken', 'Heikin'], ['line', 'Line'], ['area', 'Area']];
const DRAW_TOOLS = [
  ['cursor', '↖', 'Cursor / pan'],
  ['hline', '─', 'Horizontal line'],
  ['trend', '╱', 'Trend line'],
];
const DRAW_KEY = 'deriv_chart_drawings';
const WATCH_KEY = 'synth_watch_open';
const CURRENCY_KEY = 'synth_display_currency';

function loadDrawings() {
  try { const raw = localStorage.getItem(DRAW_KEY); return raw ? JSON.parse(raw) : {}; } catch (e) { return {}; }
}
function loadWatch() {
  try { return localStorage.getItem(WATCH_KEY) === '1'; } catch (e) { return false; }
}
function loadCurrency() {
  try {
    const c = localStorage.getItem(CURRENCY_KEY);
    return DISPLAY_CURRENCIES.includes(c) ? c : CURRENCY;
  } catch (e) { return CURRENCY; }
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
  const [watchOpen, setWatchOpen] = React.useState(loadWatch);
  const [displayCurrency, setDisplayCurrency] = React.useState(loadCurrency);
  const [showInsight, setShowInsight] = React.useState(true);
  const [barrier, setBarrier] = React.useState(null);
  const [barrierLocked, setBarrierLocked] = React.useState(false);
  const [pickBarrier, setPickBarrier] = React.useState(false);
  const [indOpen, setIndOpen] = React.useState(false);
  const [loginOpen, setLoginOpen] = React.useState(false);
  const [logOpen, setLogOpen] = React.useState(false);
  const [chartFull, setChartFull] = React.useState(false);
  const [stakeQuote, setStakeQuote] = React.useState(DEFAULT_STAKE);
  const [tradeMode, setTradeMode] = React.useState('touch');

  const symbol = state?.selectedSymbol || 'R_75';
  const info = symbolInfo(symbol);
  const tf = state?.selectedTf || '5s';

  const drawings = drawingsBySym[symbol] || [];
  React.useEffect(() => {
    try { localStorage.setItem(DRAW_KEY, JSON.stringify(drawingsBySym)); } catch (e) { /* storage may be blocked */ }
  }, [drawingsBySym]);
  React.useEffect(() => {
    try { localStorage.setItem(WATCH_KEY, watchOpen ? '1' : '0'); } catch (e) { /* storage may be blocked */ }
  }, [watchOpen]);
  React.useEffect(() => {
    try { localStorage.setItem(CURRENCY_KEY, displayCurrency); } catch (e) { /* storage may be blocked */ }
  }, [displayCurrency]);

  // A barrier belongs to the market it was placed against.
  React.useEffect(() => { setBarrier(null); setBarrierLocked(false); setPickBarrier(false); }, [symbol]);

  React.useEffect(() => {
    if (!chartFull) return undefined;
    const onKey = e => { if (e.key === 'Escape') setChartFull(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [chartFull]);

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

  const price = tick?.sym === symbol ? tick.price : (terminal.store.lastPrice(symbol) ?? null);

  const prev = React.useRef(price);
  const up = price != null && prev.current != null ? price >= prev.current : true;
  React.useEffect(() => { if (price != null) prev.current = price; }, [price]);
  const open = terminal.store.openPrice(symbol);
  const chg = open && price ? ((price - open) / open) * 100 : null;

  const dp = pipSize(symbol);
  const insight = React.useMemo(() => buildInsight(candles, price, { pip: dp }), [candles, price, dp]);
  const setup = React.useMemo(() => analyzePriceAction(candles.slice(0, -1), { pip: dp }), [candles, dp]);

  const addDrawing = d => setDrawingsBySym(p => ({
    ...p,
    [symbol]: [...(p[symbol] || []), { ...d, id: `${Date.now()}-${Math.round(Math.random() * 1e6)}` }],
  }));
  const clearDrawings = () => setDrawingsBySym(p => ({ ...p, [symbol]: [] }));
  const lockBarrier = p => { setBarrier(p); setBarrierLocked(true); };
  const pickFromChart = p => { lockBarrier(p); setPickBarrier(false); };
  const applyPlay = () => {
    if (!insight || price == null) return;
    const dir = insight.bias === 'bearish' ? 'below' : 'above';
    const pct = insight.bias === 'neutral' ? 1 : 0.25;
    lockBarrier(barrierFromPercent(price, dir, pct, dp));
    setPickBarrier(false);
  };

  const addStudy = study => {
    setStudies(prevList => (prevList.some(s => studyKey(s) === studyKey(study)) ? prevList : [...prevList, study]));
    setIndOpen(false);
  };
  const removeStudy = study => setStudies(prevList => prevList.filter(s => studyKey(s) !== studyKey(study)));
  const toggleOverlay = key => setOverlays(prevList => (prevList.includes(key) ? prevList.filter(k => k !== key) : [...prevList, key]));

  const marketLive = !!health?.connected && (health?.age == null || health.age < 5000);
  const feedState = marketLive ? 'LIVE' : health?.connected ? 'FEED' : 'LINKING';

  return (
    <div className={`app${chartFull ? ' app--fullchart' : ''}`}>
      <header className="topbar">
        <div className="brand">
          <span className="brand__mark">S</span>
          <span className="brand__name">SYNTH DESK</span>
          <span className="brand__sub">DERIV MULTI-ASSET</span>
        </div>

        <button className={`topbtn${watchOpen ? ' is-on' : ''}`} onClick={() => setWatchOpen(v => !v)} type="button" title="Toggle markets">
          <span className="topbtn__grid" aria-hidden="true"><i /><i /><i /><i /></span>
          Markets
          <span className="topbtn__count">{SYMBOLS.length}</span>
        </button>

        <div className="topbar__spacer" />

        <div className="feed">
          <span className={`dot ${marketLive ? 'is-live is-pulse' : health?.connected ? 'is-warn' : ''}`} />
          <span className="feed__state">{feedState}</span>
          <span className="feed__meta">{health?.ticks ?? 0} ticks</span>
          {health?.rate != null && <span className="feed__meta">{health.rate.toFixed(1)} t/s</span>}
        </div>

        <div className="curs" role="group" aria-label="Display currency">
          {DISPLAY_CURRENCIES.map(c => (
            <button key={c} className={`curs__btn${displayCurrency === c ? ' is-on' : ''}`} onClick={() => setDisplayCurrency(c)} type="button">{c}</button>
          ))}
        </div>
        <button className="topbtn topbtn--quiet" onClick={() => setLogOpen(true)} type="button">Log</button>
        {state?.loggedIn ? (
          <div className="acct">
            <span className="acct__bal" title={`Account ${state.currency}`}>{money(state.balance, state.currency, displayCurrency)}</span>
            <span className="acct__cur">{displayCurrency}</span>
            <span className={`acct__type ${state.accountType === 'real' ? 'is-real' : ''}`}>{state.accountType}</span>
            {state.accounts?.length > 1 && (
              <select className="sel" value={state.accountId || ''} onChange={e => switchAccount(e.target.value)} style={{ maxWidth: 118 }}>
                {state.accounts.map(a => <option key={a.account} value={a.account}>{a.account} ({a.currency})</option>)}
              </select>
            )}
            <button className="topbtn topbtn--quiet" onClick={logout} type="button">Log out</button>
          </div>
        ) : (
          <button className="btn btn--primary" onClick={() => setLoginOpen(true)} type="button">Log in</button>
        )}
      </header>

      <div className={`body${watchOpen ? '' : ' watch-closed'}`}>
        {watchOpen && (
          <Watchlist
            store={terminal.store}
            tick={tick}
            selected={symbol}
            onSelect={s => { terminal.setSymbol(s); if (window.innerWidth <= 1080) setWatchOpen(false); }}
            onCollapse={() => setWatchOpen(false)}
          />
        )}

        <div className="main">
          <div className="workspace">
            <div className="ctool">
              <button className="symblock" onClick={() => setWatchOpen(v => !v)} type="button" title="Toggle markets">
                <div className="symblock__name">{info.name}</div>
                <div className="symblock__row">
                  <span className={`symblock__price ${up ? 'is-up' : 'is-down'}`}>{price != null ? price.toFixed(dp) : '—'}</span>
                  <span className={`symblock__chg ${chg == null ? 'is-flat' : chg > 0 ? 'is-up' : chg < 0 ? 'is-down' : 'is-flat'}`}>
                    {chg == null ? '—' : `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`}
                  </span>
                  <span className="symblock__sym">{symbol}</span>
                  <span className="symblock__caret">⌄</span>
                </div>
              </button>

              <div className="tool-sep" />

              <div className="tfbar tfbar--scroll">
                {TIMEFRAMES.map(t => (
                  <button key={t.id} className={`tf${tf === t.id ? ' is-active' : ''}`} onClick={() => terminal.setTimeframe(t.id)} type="button">{t.label}</button>
                ))}
              </div>

              <div className="tool-sep" />

              <div className="tfbar">
                {CHART_MODES.map(([id, label]) => (
                  <button key={id} className={`tf${chartMode === id ? ' is-active' : ''}`} onClick={() => setChartMode(id)} type="button">{label}</button>
                ))}
              </div>

              <div className="topbar__spacer" />
              <button className="btn btn--primary btn--sm" onClick={() => setIndOpen(true)} type="button">+ Indicator</button>
            </div>

            <div className="overlaybar">
              <span className="overlaybar__label">Bars</span>
              <div className="tfbar">
                <button className={`tf${barSource === 'time' ? ' is-active' : ''}`} onClick={() => setBarSource('time')} type="button" title="Clock-based candles">Time</button>
                <button className={`tf${barSource === 'tickbar' ? ' is-active' : ''}`} onClick={() => setBarSource('tickbar')} type="button" title="Fixed tick-count bars">Tick bars</button>
                <button className={`tf${barSource === 'tick' ? ' is-active' : ''}`} onClick={() => setBarSource('tick')} type="button" title="Every tick as a line">Tick</button>
              </div>
              {barSource === 'tickbar' && (
                <div className="tfbar">
                  {TICK_BAR_SIZES.map(n => (
                    <button key={n} className={`tf${tickSize === n ? ' is-active' : ''}`} onClick={() => setTickSize(n)} type="button">{n}t</button>
                  ))}
                </div>
              )}
              {barSource === 'tick' && <span className="chip is-on">Per-tick</span>}

              <span className="overlaybar__sep" />

              <span className="overlaybar__label">Draw</span>
              <div className="tfbar drawbar">
                {DRAW_TOOLS.map(([id, glyph, title]) => (
                  <button key={id} className={`tf${tool === id ? ' is-active' : ''}`} onClick={() => setTool(id)} title={title} type="button">{glyph}</button>
                ))}
              </div>

              <span className="overlaybar__sep" />

              <span className="overlaybar__label">Layers</span>
              {OVERLAY_DEFS.map(o => (
                <button key={o.key} className={`chip${overlays.includes(o.key) ? ' is-on' : ''}`} onClick={() => toggleOverlay(o.key)} type="button">
                  <span className="chip__dot" style={{ background: o.color }} />
                  {o.label}
                </button>
              ))}

              <div className="topbar__spacer" />
              {studies.length > 0 && <span className="overlaybar__hint">{studies.length} study{studies.length > 1 ? 'ies' : ''}</span>}
              <button className={`chip chip--ai${showInsight ? ' is-on' : ''}`} onClick={() => setShowInsight(v => !v)} type="button" title="Toggle chart AI read">
                AI READ
              </button>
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
              insight={insight}
              setup={setup}
              showInsight={showInsight}
              onApplyPlay={applyPlay}
              onBarrierChange={lockBarrier}
              fullscreen={chartFull}
              onToggleFullscreen={() => setChartFull(v => !v)}
            />
            {chartFull && (
              <QuickTrade
                auth={!!state?.loggedIn}
                onLogin={() => setLoginOpen(true)}
                onTrade={order => terminal.placeTouch(order)}
                client={client}
                symbol={symbol}
                price={price}
                accountCurrency={state?.currency}
                displayCurrency={displayCurrency}
                barrier={barrier}
                stakeQuote={stakeQuote}
                mode={tradeMode}
                onMode={setTradeMode}
                onMultiplier={order => terminal.placeMultiplier(order)}
                onExit={() => setChartFull(false)}
              />
            )}
          </div>

          <aside className="dock">
            <div className="dock__head">
              <div>
                <div className="dock__eyebrow">TRADE DESK</div>
                <div className="dock__title">{tradeMode === 'multiplier' ? 'Multipliers' : 'Touch / No Touch'}</div>
              </div>
              <div className="dock__market">
                <span className={`dot ${health?.connected ? 'is-live is-pulse' : 'is-err'}`} />
                {symbol}
              </div>
            </div>
            <div className="dock__scroll">
              <TradePanel
                auth={!!state?.loggedIn}
                onLogin={() => setLoginOpen(true)}
                onTrade={order => terminal.placeTouch(order)}
                client={client}
                symbol={symbol}
                price={price}
                accountCurrency={state?.currency}
                displayCurrency={displayCurrency}
                barrier={barrier}
                setBarrier={setBarrier}
                locked={barrierLocked}
                onLock={setBarrierLocked}
                pickBarrier={pickBarrier}
                setPickBarrier={setPickBarrier}
                stakeQuote={stakeQuote}
                onStakeChange={setStakeQuote}
                mode={tradeMode}
                onMode={setTradeMode}
                onMultiplier={order => terminal.placeMultiplier(order)}
                onClose={id => terminal.closePosition(id)}
                positions={state?.positions ?? []}
                reports={state?.reports ?? []}
                pnl={state?.pnl ?? 0}
                wins={state?.wins ?? 0}
                losses={state?.losses ?? 0}
              />
            </div>
          </aside>
        </div>
      </div>

      <StatusBar state={state} health={health} symbol={symbol} displayCurrency={displayCurrency} />

      {indOpen && <IndicatorPicker existing={studies} onAdd={addStudy} onClose={() => setIndOpen(false)} />}
      {loginOpen && <LoginModal onToken={login} onOAuth={loginWithOAuth} onClose={() => setLoginOpen(false)} />}
      {logOpen && (
        <Modal title="Connection & trade log" onClose={() => setLogOpen(false)} width={720}>
          <div style={{ maxHeight: '62vh', overflow: 'auto' }}><Logs logs={logs} /></div>
        </Modal>
      )}
      {toast && <div className={`toast toast--${toast.kind || 'info'}`}>{toast.msg}</div>}
    </div>
  );
}
