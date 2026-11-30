import React from 'react';
import { money, addComma } from '../lib/format.js';

export function Positions({ positions, currency = 'KES', decimals = 2 }) {
  if (!positions.length) return <div className="empty">No open positions</div>;
  return (
    <table className="tbl">
      <thead>
        <tr><th>Contract</th><th>Market</th><th>Barrier</th><th>Stake</th><th>P/L</th></tr>
      </thead>
      <tbody>
        {positions.map(p => {
          const dp = p.decimals ?? decimals;
          return (
            <tr key={p.id}>
              <td className="dim">{String(p.contractType).replace('DIGIT', '').replace('ONE', '')}</td>
              <td>{p.symbol}</td>
              <td>{p.barrier != null ? Number(p.barrier).toFixed(dp) : '—'}</td>
              <td>{money(p.stake, currency)}</td>
              <td className={p.profit > 0 ? 'is-up' : p.profit < 0 ? 'is-down' : ''}>{p.profit >= 0 ? '+' : ''}{money(p.profit || 0, currency)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function Book({ positions, reports, onReset, currency = 'KES' }) {
  const wins = reports.filter(r => r.won).length;
  const pnl = reports.reduce((a, r) => a + r.profit, 0);
  return (
    <div className="book">
      <div className="book__stats">
        <Stat k="Trades" v={reports.length} />
        <Stat k="Win rate" v={reports.length ? `${((wins / reports.length) * 100).toFixed(1)}%` : '—'} />
        <Stat k="Net P&L" v={`${pnl >= 0 ? '+' : ''}${money(pnl, currency)}`} cls={pnl >= 0 ? 'is-up' : 'is-down'} />
      </div>

      <div className="analysis__title">Open positions <span>{positions.length}</span></div>
      <Positions positions={positions} currency={currency} />

      <div className="analysis__title" style={{ marginTop: 14 }}>
        Closed trades <span>{reports.length}</span>
        {reports.length > 0 && <button className="btn btn--ghost btn--sm" onClick={onReset} type="button" style={{ marginLeft: 'auto' }}>Reset</button>}
      </div>
      {!reports.length ? <div className="empty">No closed trades yet</div> : (
        <table className="tbl">
          <thead>
            <tr><th>Time</th><th>Market</th><th>Contract</th><th>Stake</th><th>P/L</th></tr>
          </thead>
          <tbody>
            {reports.map(r => (
              <tr key={r.id}>
                <td className="dim">{r.time}</td>
                <td>{r.symbol}</td>
                <td className="dim">{String(r.contract).replace('ONE', '')}</td>
                <td>{money(r.stake, currency)}</td>
                <td className={r.profit >= 0 ? 'is-up' : 'is-down'}>{r.profit >= 0 ? '+' : ''}{money(r.profit, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Stat({ k, v, cls = '' }) {
  return (
    <div className="stat">
      <div className="stat__k">{k}</div>
      <div className={`stat__v ${cls}`}>{v}</div>
    </div>
  );
}

export function Logs({ logs }) {
  if (!logs.length) return <div className="empty">No log entries</div>;
  return (
    <div className="logs">
      {logs.slice(-200).reverse().map((l, i) => (
        <div className={`log-line k-${l.k || 'i'}`} key={i}>
          <span className="t">{new Date(l.at).toLocaleTimeString()}</span>
          <span>{l.t}</span>
        </div>
      ))}
    </div>
  );
}

export function SessionSummary({ state, currency = 'KES' }) {
  return (
    <div className="rows">
      <div className="row"><span className="row__k">Trades</span><span className="row__v">{addComma(state?.trades ?? 0, 0)}</span></div>
      <div className="row"><span className="row__k">Wins / Losses</span><span className="row__v"><span className="is-up">{state?.wins ?? 0}</span> / <span className="is-down">{state?.losses ?? 0}</span></span></div>
      <div className="row"><span className="row__k">Net P&L</span><span className={`row__v ${(state?.pnl ?? 0) >= 0 ? 'is-up' : 'is-down'}`}>{(state?.pnl ?? 0) >= 0 ? '+' : ''}{money(state?.pnl ?? 0, currency)}</span></div>
      <div className="row"><span className="row__k">Best / Worst</span><span className="row__v">{money(state?.bestTrade ?? 0, currency)} / {money(state?.worstTrade ?? 0, currency)}</span></div>
    </div>
  );
}
