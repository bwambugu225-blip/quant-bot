import React from 'react';
import AutopilotPanel from './AutopilotPanel.jsx';
import { usePayout } from '../lib/usePayout.js';
import { buildDigitProposal, buildRiseFallProposal, buildTouchProposal } from '../lib/contracts.js';
import { fmtCurrency, convert } from '../lib/format.js';
import { OVER_DIGITS, UNDER_DIGITS, DIGIT_TICKS } from '../lib/digits.js';

const RISE_TICKS = [1, 2, 3, 5, 10];
const TOUCH_PCTS = [0.1, 0.25, 0.5, 1];

function QuoteButton({ client, fields, deps, stake, label, meta, tone = 'neutral', onClick, disabled, best }) {
  const payout = usePayout(client, fields, deps);
  const mult = payout != null && stake > 0 ? payout / stake : null;
  const prob = meta?.prob;
  const ev = mult != null && prob != null ? prob * mult - 1 : null;
  return (
    <button
      type="button"
      className={`trade-btn trade-btn--${tone}${best ? ' is-best' : ''}`}
      onClick={onClick}
      disabled={disabled}
    >
      {best && <span className="trade-btn__star">★</span>}
      <span className="trade-btn__label">{label}</span>
      <span className="trade-btn__quote">{payout === undefined ? '···' : mult == null ? 'NO QUOTE' : `${mult.toFixed(2)}×`}</span>
      <span className="trade-btn__meta">
        {prob != null ? `${(prob * 100).toFixed(1)}% hit` : meta?.text || ''}
        {ev != null ? ` · EV ${ev >= 0 ? '+' : ''}${(ev * 100).toFixed(0)}%` : ''}
      </span>
    </button>
  );
}

function PulseDetail({ pulse }) {
  if (!pulse?.ok) {
    return <div className="pulse-detail pulse-detail--wait">{pulse?.reason || 'PULSE warming up…'}</div>;
  }
  return (
    <div className="pulse-detail">
      <div className="pulse-detail__head">
        <span className={`pulse-detail__bias is-${pulse.bias}`}>{pulse.bias.toUpperCase()}</span>
        <span className="pulse-detail__grade">{pulse.grade}</span>
        <span className="pulse-detail__conf">{pulse.confidence}%</span>
      </div>
      {pulse.components.map(c => (
        <div className="pulse-detail__row" key={c.key}>
          <span>{c.label}</span>
          <div className="pulse-detail__track">
            <i
              className={c.value >= 0 ? 'is-up' : 'is-down'}
              style={{
                width: `${Math.abs(c.value) * 50}%`,
                left: c.value >= 0 ? '50%' : `${50 - Math.abs(c.value) * 50}%`,
              }}
            />
          </div>
          <b>{c.value >= 0 ? '+' : ''}{c.value.toFixed(2)}</b>
        </div>
      ))}
      <div className="pulse-detail__facts">
        <span>RSI {pulse.rsi ?? '—'}</span>
        <span>ATR {pulse.atrPct ?? '—'}%</span>
        <span>{pulse.regime}</span>
      </div>
      <p className="pulse-detail__note">{pulse.reason}</p>
    </div>
  );
}

export default function TradeDesk({
  state, client, symbol, pip, price, pulse, stats, stake, onStake,
  family, onFamily, ticks, onTicks, onDigitPick,
  touch, onTouch, onRiseFall, onDigit, onTouchTrade, onLogin,
  autopilot, onAutoArm, onAutoDisarm, onAutoReset, onAutoConfig,
}) {
  const loggedIn = !!state?.loggedIn;
  const orderStake = convert(stake, 'USD', state?.currency || 'USD');
  const best = pulse?.digit?.ok ? pulse.digit : null;
  const digitTicks = Math.max(5, ticks);

  return (
    <aside className="desk">
      <AutopilotPanel
        snap={autopilot}
        state={state}
        onArm={onAutoArm}
        onDisarm={onAutoDisarm}
        onResetLearning={onAutoReset}
        onConfig={onAutoConfig}
        onLogin={onLogin}
      />

      <div className="desk__pulse">
        <div className="desk__eyebrow">
          <span>PULSE</span>
          <span className="desk__eyebrow-sub">confluence filter</span>
        </div>
        <PulseDetail pulse={pulse} />
      </div>

      <div className="desk__stake">
        <label className="field">
          <span>STAKE · USD</span>
          <input
            type="number"
            min="0.35"
            step="0.05"
            value={stake}
            onChange={e => onStake(Math.max(0.35, Number(e.target.value) || 0.35))}
            inputMode="decimal"
          />
        </label>
        <div className="stake-presets">
          {[0.35, 1, 5, 10].map(v => (
            <button key={v} type="button" className={Math.abs(stake - v) < 1e-9 ? 'is-active' : ''} onClick={() => onStake(v)}>
              {v}
            </button>
          ))}
        </div>
      </div>

      <div className="desk__tabs" role="tablist">
        <button type="button" role="tab" className={family === 'risefall' ? 'is-active' : ''} onClick={() => onFamily('risefall')}>RISE / FALL</button>
        <button type="button" role="tab" className={family === 'digits' ? 'is-active' : ''} onClick={() => onFamily('digits')}>OVER / UNDER</button>
        <button type="button" role="tab" className={family === 'touch' ? 'is-active' : ''} onClick={() => onFamily('touch')}>TOUCH</button>
      </div>

      {family === 'risefall' && (
        <section className="desk__panel">
          <div className="desk__row-head">
            <span>TICKS</span>
            <div className="chip-row">
              {RISE_TICKS.map(n => (
                <button key={n} type="button" className={ticks === n ? 'is-active' : ''} onClick={() => onTicks(n)}>{n}t</button>
              ))}
            </div>
          </div>
          <div className="trade-grid trade-grid--2">
            {['rise', 'fall'].map(side => (
              <QuoteButton
                key={side}
                client={client}
                fields={buildRiseFallProposal({ side, stake, ticks, symbol, currency: 'USD' })}
                deps={[client, symbol, side, ticks, stake]}
                stake={stake}
                label={side === 'rise' ? 'RISE' : 'FALL'}
                tone={side === 'rise' ? 'up' : 'down'}
                meta={{ text: `${ticks}t · ${pulse?.bias || 'neutral'} bias` }}
                best={pulse?.riseFall?.ok && pulse.riseFall.side === side}
                onClick={() => onRiseFall({ side, ticks, stake: orderStake })}
                disabled={!price}
              />
            ))}
          </div>
          <p className="desk__hint">
            {pulse?.riseFall?.reason || 'CALL wins if the exit tick is above entry; PUT if below.'}
          </p>
        </section>
      )}

      {family === 'digits' && (
        <section className="desk__panel">
          <div className="desk__row-head">
            <span>TICKS</span>
            <div className="chip-row">
              {DIGIT_TICKS.filter(n => n >= 5).map(n => (
                <button key={n} type="button" className={digitTicks === n ? 'is-active' : ''} onClick={() => onTicks(n)}>{n}t</button>
              ))}
            </div>
          </div>
          <div className="digit-picks">
            {OVER_DIGITS.map(d => {
              const row = stats?.over?.[d];
              const isBest = best && best.side === 'over' && best.digit === d;
              return (
                <QuoteButton
                  key={`over-${d}`}
                  client={client}
                  fields={buildDigitProposal({ side: 'over', digit: d, stake, ticks: digitTicks, symbol, currency: 'USD' })}
                  deps={[client, symbol, 'over', d, digitTicks, stake]}
                  stake={stake}
                  label={`OVER ${d}`}
                  tone="over"
                  meta={{ prob: row?.win, text: row ? `${(row.win * 100).toFixed(1)}% vs ${(row.base * 100).toFixed(0)}% base` : '' }}
                  best={isBest}
                  onClick={() => {
                    onDigitPick({ side: 'over', digit: d });
                    onDigit({ side: 'over', digit: d, ticks: digitTicks, stake: orderStake });
                  }}
                />
              );
            })}
            {UNDER_DIGITS.map(d => {
              const row = stats?.under?.[d];
              const isBest = best && best.side === 'under' && best.digit === d;
              return (
                <QuoteButton
                  key={`under-${d}`}
                  client={client}
                  fields={buildDigitProposal({ side: 'under', digit: d, stake, ticks: digitTicks, symbol, currency: 'USD' })}
                  deps={[client, symbol, 'under', d, digitTicks, stake]}
                  stake={stake}
                  label={`UNDER ${d}`}
                  tone="under"
                  meta={{ prob: row?.win, text: row ? `${(row.win * 100).toFixed(1)}% vs ${(row.base * 100).toFixed(0)}% base` : '' }}
                  best={isBest}
                  onClick={() => {
                    onDigitPick({ side: 'under', digit: d });
                    onDigit({ side: 'under', digit: d, ticks: digitTicks, stake: orderStake });
                  }}
                />
              );
            })}
          </div>
          <p className="desk__hint">
            {best
              ? `PULSE digit read: ${best.label} — ${(best.win * 100).toFixed(1)}% over ${best.stats.n} ticks, ${(best.recentWin * 100).toFixed(1)}% in the recent 30%.`
              : 'Over 2/3/4 and Under 6/7/8. A star marks the strongest measured frequency.'}
          </p>
        </section>
      )}

      {family === 'touch' && (
        <section className="desk__panel">
          <div className="desk__row-head">
            <span>SIDE</span>
            <div className="chip-row chip-row--wide">
              <button type="button" className={touch.side === 'touch' ? 'is-active' : ''} onClick={() => onTouch({ side: 'touch' })}>TOUCH</button>
              <button type="button" className={touch.side === 'no_touch' ? 'is-active' : ''} onClick={() => onTouch({ side: 'no_touch' })}>NO TOUCH</button>
            </div>
          </div>
          <div className="desk__row-head">
            <span>BARRIER</span>
            <div className="chip-row">
              <button type="button" className={touch.dir === 'below' ? 'is-active' : ''} onClick={() => onTouch({ dir: 'below' })}>BELOW</button>
              <button type="button" className={touch.dir === 'above' ? 'is-active' : ''} onClick={() => onTouch({ dir: 'above' })}>ABOVE</button>
            </div>
          </div>
          <div className="desk__row-head">
            <span>DISTANCE</span>
            <div className="chip-row">
              {TOUCH_PCTS.map(p => (
                <button key={p} type="button" className={Math.abs(touch.pct - p) < 1e-9 ? 'is-active' : ''} onClick={() => onTouch({ pct: p, unlock: true })}>{p}%</button>
              ))}
            </div>
          </div>
          <div className="desk__row-head">
            <span>EXPIRY</span>
            <div className="chip-row">
              {[2, 3, 5, 15].map(m => (
                <button key={m} type="button" className={touch.duration === m ? 'is-active' : ''} onClick={() => onTouch({ duration: m })}>{m}m</button>
              ))}
            </div>
          </div>
          <div className="touch-price">
            <span>{touch.locked ? 'LOCKED BARRIER' : 'LIVE BARRIER'}</span>
            <strong>{touch.barrier == null ? '—' : Number(touch.barrier).toFixed(pip)}</strong>
            <button
              type="button"
              className={`touch-price__apply${pulse?.touch?.ok ? ' is-ready' : ''}`}
              onClick={() => onTouch({ ...(pulse?.touch || {}), unlock: true })}
              disabled={!pulse?.touch?.ok}
            >USE PULSE</button>
          </div>
          <QuoteButton
            client={client}
            fields={touch.barrier == null ? null : buildTouchProposal({
              side: touch.side, barrier: touch.barrier, stake, duration: touch.duration, unit: 'm', symbol, currency: 'USD',
            })}
            deps={[client, symbol, touch.side, touch.barrier, touch.duration, stake]}
            stake={stake}
            label={touch.side === 'touch' ? `TOUCH ${touch.dir.toUpperCase()}` : `NO TOUCH ${touch.dir.toUpperCase()}`}
            tone={touch.side === 'touch' ? 'up' : 'over'}
            meta={{ text: `${touch.pct}% from spot` }}
            onClick={() => onTouchTrade({
              side: touch.side, barrier: touch.barrier, duration: touch.duration, stake: orderStake,
            })}
            disabled={!price || touch.barrier == null}
          />
          <p className="desk__hint">
            Touch wins if price reaches the barrier before expiry. Drag the barrier on the chart to lock a price.
            {pulse?.touch?.reason ? ` PULSE — ${pulse.touch.reason}` : ''}
          </p>
        </section>
      )}

      {!loggedIn && (
        <button type="button" className="desk__login" onClick={onLogin}>CONNECT DERIV TO TRADE</button>
      )}

      <div className="desk__book">
        <div className="desk__book-head">
          <span>OPEN</span>
          <span>{state?.positions?.length ?? 0}</span>
        </div>
        {(state?.positions ?? []).map(p => (
          <div className="book-row" key={p.id}>
            <span className={`book-row__tag is-${p.kind}`}>{p.kind === 'digit' ? `D${p.digit}` : p.kind === 'risefall' ? p.contractType : p.contractType}</span>
            <span className="book-row__sym">{p.symbol}</span>
            <span className="book-row__stake">{fmtCurrency(p.stake, state?.currency || 'USD')}</span>
            <span className={`book-row__pnl ${p.profit >= 0 ? 'is-up' : 'is-down'}`}>{p.profit >= 0 ? '+' : ''}{Number(p.profit || 0).toFixed(2)}</span>
          </div>
        ))}
        {!(state?.positions ?? []).length && <div className="book-empty">No open contracts.</div>}

        <div className="desk__book-head desk__book-head--reports">
          <span>SETTLED</span>
          <span className={state?.pnl >= 0 ? 'is-up' : 'is-down'}>{state?.pnl >= 0 ? '+' : ''}{Number(state?.pnl || 0).toFixed(2)}</span>
        </div>
        {(state?.reports ?? []).slice(0, 5).map(r => (
          <div className="book-row" key={r.id}>
            <span className={`book-row__tag ${r.won ? 'is-win' : 'is-loss'}`}>{r.won ? 'W' : 'L'}</span>
            <span className="book-row__sym">{r.symbol}</span>
            <span className="book-row__stake">{r.contract}</span>
            <span className={`book-row__pnl ${r.profit >= 0 ? 'is-up' : 'is-down'}`}>{r.profit >= 0 ? '+' : ''}{r.profit.toFixed(2)}</span>
          </div>
        ))}
        {!(state?.reports ?? []).length && <div className="book-empty">Settlements appear here.</div>}
      </div>
    </aside>
  );
}
