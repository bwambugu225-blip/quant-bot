import React from 'react';
import Chart from './components/Chart.jsx';
import TradeDesk from './components/TradeDesk.jsx';
import { LoginModal, Logs, Modal } from './components/Modals.jsx';
import { useTerminal } from './lib/useTerminal.js';
import { useAutopilot } from './lib/useAutopilot.js';
import { isDemoAccount } from './lib/derivClient.js';
import { DIGIT_MARKETS, digitStats } from './lib/digits.js';
import { symbolInfo, decimalsFor, barrierDecimals } from './lib/symbols.js';
import { DESK_TICK_SIZE } from './lib/marketStore.js';
import { computePulse } from './lib/signalEngine.js';
import { barrierFromPercent, percentFromBarrier } from './lib/contracts.js';
import { fmtCurrency, convert } from './lib/format.js';

// SYNTH DESK — PULSE edition. Three contract families on twelve digit markets,
// one 15-tick chart, one confluence score and a digit rail. Nothing else.
const MARKETS = DIGIT_MARKETS
  .map(sym => ({ sym, ...symbolInfo(sym) }))
  .filter(m => m.name);

export default function App() {
  const { terminal, client, state, tick, logs, toast, health, login, loginWithOAuth, switchAccountType } = useTerminal();
  const { snap: autoSnap, arm: armAutopilot, disarm: disarmAutopilot, resetLearning, setConfig: setAutopilotConfig } = useAutopilot({ terminal });

  const [family, setFamily] = React.useState('digits');
  const [stake, setStake] = React.useState(1);
  const [ticks, setTicks] = React.useState(5);
  const [digitPick, setDigitPick] = React.useState({ side: 'over', digit: 2 });
  const [touch, setTouch] = React.useState({
    side: 'touch', dir: 'below', pct: 0.25, duration: 5, lockedBarrier: null,
  });
  const [loginOpen, setLoginOpen] = React.useState(false);
  const [logOpen, setLogOpen] = React.useState(false);
  const [realSwitchOpen, setRealSwitchOpen] = React.useState(false);

  const symbol = state?.selectedSymbol || 'R_75';
  const info = symbolInfo(symbol);
  const pip = decimalsFor(symbol);
  const bpip = barrierDecimals(symbol);
  const bars = terminal.store.tickBars(symbol, DESK_TICK_SIZE);
  const tape = terminal.store.ticks(symbol);
  const price = tick?.sym === symbol ? tick.price : terminal.store.lastPrice(symbol);
  const stats = React.useMemo(() => digitStats(tape.prices, pip), [tape.prices, pip, tick]);
  const pulse = React.useMemo(
    () => computePulse({ candles: bars, prices: tape.prices, pip }),
    [bars, tape.prices, pip, tick],
  );

  const prev = React.useRef(price);
  const up = price != null && prev.current != null ? price >= prev.current : true;
  React.useEffect(() => { if (price != null) prev.current = price; }, [price]);

  const open = terminal.store.openPrice(symbol);
  const chg = open && price ? ((price - open) / open) * 100 : null;

  const liveBarrier = barrierFromPercent(price, touch.dir, touch.pct, bpip);
  const barrier = touch.lockedBarrier ?? liveBarrier;
  const shownPct = touch.lockedBarrier != null && price ? percentFromBarrier(price, touch.lockedBarrier) : touch.pct;

  React.useEffect(() => {
    setTouch(prevTouch => ({ ...prevTouch, lockedBarrier: null }));
  }, [symbol]);

  const patchTouch = patch => setTouch(prevTouch => {
    const next = { ...prevTouch };
    if (patch.side) next.side = patch.side;
    if (patch.dir || patch.direction) next.dir = patch.dir || patch.direction;
    if (patch.pct != null) next.pct = +patch.pct;
    if (patch.duration != null) next.duration = patch.duration;
    if (patch.unlock) next.lockedBarrier = null;
    return next;
  });

  const needLogin = () => {
    if (!state?.loggedIn) { setLoginOpen(true); return false; }
    return true;
  };
  const placeRiseFall = order => { if (needLogin()) terminal.placeRiseFall(order); };
  const placeDigit = order => { if (needLogin()) terminal.placeDigit(order); };
  const placeTouch = order => { if (needLogin()) terminal.placeTouch(order); };

  const changeMarket = sym => {
    terminal.setSymbol(sym);
    setTouch(t => ({ ...t, lockedBarrier: null }));
  };

  const accounts = state?.accounts || [];
  const hasDemo = accounts.some(isDemoAccount);
  const hasReal = accounts.some(a => !isDemoAccount(a));
  const doSwitchType = async type => {
    setRealSwitchOpen(false);
    try {
      await switchAccountType(type);
      terminal.toast(`Switched to ${type.toUpperCase()}`, 'info');
    } catch (e) {
      terminal.toast(e.message || `No ${type} account available`, 'w');
    }
  };
  const switchType = type => {
    if (state?.accountType === type) return;
    if (type === 'real') { setRealSwitchOpen(true); return; }
    doSwitchType(type);
  };

  const touchView = {
    ...touch,
    pct: +Number(shownPct || 0).toFixed(2),
    barrier,
  };
  const digitRule = family === 'digits'
    ? (digitPick || (pulse?.digit?.ok ? { side: pulse.digit.side, digit: pulse.digit.digit } : null))
    : null;

  return (
    <div className="shell">
      <header className="shell__head">
        <div className="brand">
          <span className="brand__mark">◈</span>
          <div>
            <div className="brand__name">SYNTH DESK</div>
            <div className="brand__sub">PULSE EDITION</div>
          </div>
        </div>

        <div className="market">
          <select value={symbol} onChange={e => changeMarket(e.target.value)} aria-label="Market">
            {MARKETS.map(m => <option key={m.sym} value={m.sym}>{m.name}</option>)}
          </select>
          <span className="market__sym">{symbol}</span>
        </div>

        <div className={`quote ${up ? 'is-up' : 'is-down'}`}>
          <span className="quote__price">{price == null ? '—' : Number(price).toFixed(pip)}</span>
          <span className="quote__chg">{chg == null ? '—' : `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`}</span>
        </div>

        <div className="feed">
          <span className={`dot ${health?.connected ? 'is-live' : 'is-err'}`} />
          <span>{health?.connected ? 'LIVE' : 'SYNC'}</span>
          <span className="feed__ticks">{tape.prices.length.toLocaleString()} ticks</span>
        </div>

        <div className="account">
          {state?.loggedIn ? (
            <>
              <div className="account-switch" role="group" aria-label="Deriv account type">
                <button
                  type="button"
                  className={state.accountType !== 'real' ? 'is-active' : ''}
                  onClick={() => switchType('demo')}
                  disabled={!hasDemo}
                  title={hasDemo ? 'Virtual funds' : 'No demo account on this login'}
                >DEMO</button>
                <button
                  type="button"
                  className={state.accountType === 'real' ? 'is-active is-real' : ''}
                  onClick={() => switchType('real')}
                  disabled={!hasReal}
                  title={hasReal ? 'Real funds' : 'No real account on this login'}
                >REAL</button>
              </div>
              <span className="account__bal" title={state.accountId || ''}>{fmtCurrency(state.balance, state.currency || 'USD')}</span>
              <span className={`account__type${state.accountType === 'real' ? ' is-real' : ''}`}>{state.accountType}</span>
            </>
          ) : (
            <button type="button" className="btn btn--ghost" onClick={() => setLoginOpen(true)}>LOG IN</button>
          )}
          <button type="button" className="btn btn--ghost" onClick={() => setLogOpen(true)}>LOG</button>
        </div>
      </header>

      <main className="shell__main">
        <section className="workspace">
          <div className="workspace__top">
            <div className="workspace__title">
              {info.name}
              <span>{DESK_TICK_SIZE}-tick chart</span>
            </div>
            <div className="workspace__badges">
              {autoSnap?.config?.enabled && (
                <span className={`badge badge--auto${autoSnap.accountType === 'real' ? ' is-real' : ''}`}>
                  AI AUTO · {autoSnap.accountType === 'real' ? 'REAL' : 'DEMO'}
                </span>
              )}
              <span className={`badge badge--${pulse?.bias || 'neutral'}`}>{(pulse?.bias || 'neutral').toUpperCase()}</span>
              <span className="badge">{pulse?.regime || '—'}</span>
              <span className="badge">DIGITS {stats?.n ?? 0}</span>
            </div>
          </div>

          <Chart
            candles={bars}
            price={price}
            pip={pip}
            pulse={pulse}
            digits={stats?.digits || []}
            stats={stats}
            digitRule={digitRule}
            barrier={family === 'touch' ? barrier : null}
            onBarrierChange={p => setTouch(t => ({ ...t, lockedBarrier: p }))}
            tickSize={DESK_TICK_SIZE}
          />
        </section>

        <TradeDesk
          state={state}
          client={client}
          symbol={symbol}
          pip={pip}
          price={price}
          pulse={pulse}
          stats={stats}
          stake={stake}
          onStake={setStake}
          family={family}
          onFamily={setFamily}
          ticks={ticks}
          onTicks={setTicks}
          digitPick={digitPick}
          onDigitPick={setDigitPick}
          touch={touchView}
          onTouch={patchTouch}
          onRiseFall={placeRiseFall}
          onDigit={placeDigit}
          onTouchTrade={placeTouch}
          onLogin={() => setLoginOpen(true)}
          autopilot={autoSnap}
          onAutoArm={armAutopilot}
          onAutoDisarm={disarmAutopilot}
          onAutoReset={resetLearning}
          onAutoConfig={setAutopilotConfig}
        />
      </main>

      <footer className="shell__foot">
        <span className={`dot ${health?.connected ? 'is-live' : 'is-err'}`} />
        <span>{health?.connected ? `feed ${health.age == null ? '—' : `${Math.round(health.age / 100) / 10}s`}` : 'reconnecting'}</span>
        <span>{health?.rate != null ? `${health.rate.toFixed(1)} ticks/s` : '—'}</span>
        <span>{state?.trades ?? 0} trades · {state?.wins ?? 0}W / {state?.losses ?? 0}L</span>
        <span className={(state?.pnl ?? 0) >= 0 ? 'is-up' : 'is-down'}>
          {(state?.pnl ?? 0) >= 0 ? '+' : ''}{Number(state?.pnl || 0).toFixed(2)} {state?.currency || 'USD'}
        </span>
        <span className="shell__foot-spacer" />
        <span className="shell__disclaimer">PULSE is a statistical filter, not a guarantee. Trade only what you can lose.</span>
        {state?.currency && state.currency !== 'USD' && (
          <span className="shell__convert">stake {fmtCurrency(convert(stake, 'USD', state.currency), state.currency)}</span>
        )}
      </footer>

      {loginOpen && (
        <LoginModal
          onToken={login}
          onOAuth={loginWithOAuth}
          onClose={() => setLoginOpen(false)}
        />
      )}
      {realSwitchOpen && (
        <Modal title="Switch to real money?" onClose={() => setRealSwitchOpen(false)} width={430}>
          <p style={{ marginTop: 0, color: 'var(--dim)', lineHeight: 1.6 }}>
            Every order placed from this desk will use real funds. The autopilot is disarmed
            when the account changes, and real-money autopilot needs a separate confirmation.
          </p>
          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <button
              type="button"
              className="btn btn--primary"
              style={{ flex: 1, background: 'linear-gradient(135deg, #ff4d7d, #ff8a4d)' }}
              onClick={() => doSwitchType('real')}
            >YES, USE REAL FUNDS</button>
            <button type="button" className="btn" style={{ flex: 1 }} onClick={() => setRealSwitchOpen(false)}>CANCEL</button>
          </div>
        </Modal>
      )}
      {logOpen && (
        <Modal title="Connection & trade log" onClose={() => setLogOpen(false)} width={720}>
          <div style={{ maxHeight: '62vh', overflow: 'auto' }}><Logs logs={logs} /></div>
        </Modal>
      )}
      {toast && <div className={`toast toast--${toast.kind || 'info'}`}>{toast.msg}</div>}
    </div>
  );
}
