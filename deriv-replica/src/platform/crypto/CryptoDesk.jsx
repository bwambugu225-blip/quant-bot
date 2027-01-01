import React from 'react';
import { fmtCompact, fmtPct, fmtPrice, pctClass } from '../format.js';
import { useCryptoDesk } from './useCryptoDesk.js';
import { AlertsPanel, SniperCard, SniperTrack } from './SniperDesk.jsx';
import OptionsDesk from './OptionsDesk.jsx';
import './crypto.css';

const LEVEL_LABEL = {
  poc: 'POC',
  vah: 'VAH',
  val: 'VAL',
  pivot: 'SWING',
  ema: 'EMA',
  round: 'ROUND',
  liquidation: 'LIQ',
};

function priceDecimals(value) {
  const n = Math.abs(Number(value));
  if (!Number.isFinite(n) || n === 0) return 2;
  if (n >= 1000) return 2;
  if (n >= 100) return 3;
  if (n >= 1) return 4;
  if (n >= 0.1) return 5;
  if (n >= 0.01) return 6;
  if (n >= 0.001) return 7;
  return 8;
}

function money(value, decimals = priceDecimals(value)) {
  return fmtPrice(value, decimals);
}

function biasLabel(bias) {
  return bias === 'long' ? 'LONG' : bias === 'short' ? 'SHORT' : 'WAIT';
}

function tone(value) {
  if (value > 0) return 'up';
  if (value < 0) return 'down';
  return 'flat';
}

function timeAgo(at) {
  if (!at) return 'not synced';
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  return `${Math.round(seconds / 60)}m ago`;
}

function Meter({ label, value, min = 0, max = 100, detail = null, centered = false }) {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min || 1)) * 100));
  const fill = centered ? Math.abs(value) : pct;
  return (
    <div className={`oracle-meter ${centered ? 'oracle-meter--centered' : ''}`}>
      <div className="oracle-meter__head">
        <span>{label}</span>
        <strong>{detail ?? value.toFixed(0)}</strong>
      </div>
      <div className="oracle-meter__track">
        {centered ? <span className="oracle-meter__zero" /> : null}
        <span
          className={`oracle-meter__fill ${tone(value)}`}
          style={centered
            ? { left: value >= 0 ? '50%' : `${50 - fill / 2}%`, width: `${fill / 2}%` }
            : { width: `${fill}%` }}
        />
      </div>
    </div>
  );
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

function LevelLadder({ model }) {
  const rows = [...model.levels].sort((a, b) => b.price - a.price);
  return (
    <div className="oracle-ladder">
      <div className="oracle-ladder__head">
        <span>PRICE MAP</span>
        <span>DIST</span>
        <span>TYPE</span>
        <span>STRENGTH</span>
      </div>
      <div className="oracle-ladder__body">
        {rows.map(level => (
          <div className={`oracle-level oracle-level--${level.side} oracle-level--${level.kind}`} key={`${level.kind}-${level.price}`}>
            <span className="oracle-level__price">{money(level.price)}</span>
            <span className={`oracle-level__dist ${level.distancePct >= 0 ? 'up' : 'down'}`}>{fmtPct(level.distancePct, 2)}</span>
            <span className={`oracle-level__tag tag--${level.kind}`}>{LEVEL_LABEL[level.kind] || level.kind}</span>
            <span className="oracle-level__bar"><i style={{ width: `${level.strength}%` }} /></span>
            <span className="oracle-level__note">{level.note}</span>
          </div>
        ))}
        <div className="oracle-level oracle-level--spot">
          <span className="oracle-level__price">{money(model.price)}</span>
          <span className="oracle-level__dist">SPOT</span>
          <span className="oracle-level__tag">LIVE</span>
          <span className="oracle-level__bar"><i style={{ width: '100%' }} /></span>
          <span className="oracle-level__note">Last traded price · 1H model horizon</span>
        </div>
      </div>
    </div>
  );
}

function ProfileHeat({ model }) {
  const bins = [...(model.profile?.bins || [])].reverse();
  const max = Math.max(...bins.map(bin => bin.pct), 1);
  return (
    <div className="oracle-profile">
      <div className="oracle-profile__head">
        <span>VOLUME PROFILE</span>
        <span>120H</span>
      </div>
      <div className="oracle-profile__body">
        {bins.map(bin => {
          const isPoc = model.profile?.poc != null && Math.abs(bin.mid - model.profile.poc) < (bin.high - bin.low) / 2;
          const inValue = model.profile?.val != null && bin.mid >= model.profile.val && bin.mid <= model.profile.vah;
          return (
            <div className={`oracle-profile__row ${isPoc ? 'is-poc' : ''} ${inValue ? 'in-value' : ''}`} key={bin.mid}>
              <span className="oracle-profile__price">{money(bin.mid)}</span>
              <span className="oracle-profile__bar"><i style={{ width: `${(bin.pct / max) * 100}%` }} /></span>
            </div>
          );
        })}
      </div>
      <div className="oracle-profile__legend">
        <span><i className="dot dot--poc" /> POC {model.profile?.poc != null ? money(model.profile.poc) : '—'}</span>
        <span><i className="dot dot--value" /> VALUE {model.profile?.val != null ? `${money(model.profile.val)} – ${money(model.profile.vah)}` : '—'}</span>
      </div>
    </div>
  );
}

function DealerCard({ dealer }) {
  return (
    <section className={`oracle-card oracle-card--dealer ${dealer.available ? 'is-live' : 'is-proxy'}`}>
      <header className="oracle-card__head">
        <div>
          <span className="oracle-kicker">DEALER FLOW</span>
          <h3>{dealer.available ? 'Venue positioning' : 'Price-derived proxy'}</h3>
        </div>
        <Chip tone={dealer.available ? (dealer.partial ? 'warn' : 'live') : 'warn'}>
          {dealer.available ? (dealer.partial ? 'PARTIAL' : 'LIVE FEED') : 'PROXY'}
        </Chip>
      </header>
      <div className="oracle-metrics">
        <Metric
          label="Funding"
          value={dealer.fundingAnnualized != null ? `${dealer.fundingAnnualized.toFixed(1)}%` : '—'}
          hint={dealer.fundingZ ? `${dealer.fundingZ.toFixed(2)}σ` : 'annualised'}
          tone={dealer.fundingZ > 1 ? 'down' : dealer.fundingZ < -1 ? 'up' : ''}
        />
        <Metric
          label="Open interest"
          value={dealer.openInterestUsd != null ? `$${fmtCompact(dealer.openInterestUsd)}` : '—'}
          hint={`${fmtPct(dealer.oiChangePct, 1)} · ${dealer.oiSignal}`}
          tone={dealer.oiChangePct > 2 ? 'up' : dealer.oiChangePct < -2 ? 'down' : ''}
        />
        <Metric
          label="Long / short"
          value={dealer.longShort != null ? dealer.longShort.toFixed(2) : '—'}
          hint={dealer.longShortBias}
          tone={dealer.longShort > 2.2 ? 'down' : dealer.longShort < 0.8 ? 'up' : ''}
        />
        <Metric
          label="Taker flow"
          value={dealer.takerRatio != null ? `${(dealer.takerRatio * 100).toFixed(1)}%` : '—'}
          hint={dealer.takerBias}
          tone={dealer.takerRatio > 0.55 ? 'up' : dealer.takerRatio < 0.45 ? 'down' : ''}
        />
      </div>
      <div className="oracle-dealer__status">
        <div>
          <span>Positioning</span>
          <strong className={`positioning positioning--${dealer.positioning}`}>{dealer.positioning.replace('-', ' ')}</strong>
        </div>
        <div>
          <span>Squeeze risk</span>
          <strong>{dealer.squeezeRisk.toFixed(0)}%</strong>
        </div>
      </div>
      <div className="oracle-squeeze">
        <span style={{ width: `${dealer.squeezeRisk}%` }} />
      </div>
      <p className="oracle-note">{dealer.summary}</p>
    </section>
  );
}

function VolatilityCard({ volatility }) {
  return (
    <section className="oracle-card">
      <header className="oracle-card__head">
        <div>
          <span className="oracle-kicker">VOLATILITY</span>
          <h3>{volatility.label} regime</h3>
        </div>
        <Chip tone={volatility.regime === 'expansion' ? 'warn' : volatility.regime === 'compression' ? 'cool' : 'neutral'}>
          {volatility.percentile.toFixed(0)}TH PCT
        </Chip>
      </header>
      <Meter label="ATR percentile" value={volatility.percentile} detail={`${volatility.percentile.toFixed(0)}%`} />
      <div className="oracle-metrics">
        <Metric label="ATR 14" value={`${volatility.atrPct.toFixed(2)}%`} hint="1H expected move" />
        <Metric label="Realised" value={`${volatility.realizedPct.toFixed(0)}%`} hint="annualised 48H" />
        <Metric label="Band low" value={money(volatility.band.low)} hint="one ATR" />
        <Metric label="Band high" value={money(volatility.band.high)} hint="one ATR" />
      </div>
      <p className="oracle-note">
        {volatility.regime === 'compression'
          ? 'The range is coiled. Expansion is the next effect; the model prefers a break of value over a slow drift.'
          : volatility.regime === 'expansion'
            ? 'The tape is already moving. Chasing expansion is expensive; wait for the first pullback into a level.'
            : 'Volatility is normal. Levels should hold with ordinary two-sided reactions.'}
      </p>
    </section>
  );
}

function TrendCard({ model }) {
  const { trend, momentum, structure } = model;
  return (
    <section className="oracle-card">
      <header className="oracle-card__head">
        <div>
          <span className="oracle-kicker">TREND + MOMENTUM</span>
          <h3>{trend.label} · {structure.label}</h3>
        </div>
        <Chip tone={trend.direction === 'bullish' ? 'up' : trend.direction === 'bearish' ? 'down' : 'neutral'}>
          {trend.direction.toUpperCase()}
        </Chip>
      </header>
      <Meter label="Trend score" value={trend.score} min={-100} max={100} centered detail={trend.score.toFixed(0)} />
      <Meter label="Momentum score" value={momentum.score} min={-100} max={100} centered detail={momentum.score.toFixed(0)} />
      <div className="oracle-metrics">
        <Metric label="EMA 9 / 21" value={`${money(trend.ema9)} / ${money(trend.ema21)}`} hint="fast / slow" />
        <Metric label="Slope" value={`${trend.slopeBps.toFixed(2)} bps`} hint="per 1H bar" tone={tone(trend.slopeBps)} />
        <Metric label="RSI 14" value={momentum.rsi.toFixed(1)} hint={momentum.label} tone={momentum.rsi > 70 ? 'down' : momentum.rsi < 30 ? 'up' : ''} />
        <Metric label="MACD hist" value={momentum.macdHist.toFixed(4)} hint="ATR-normalised" tone={tone(momentum.macdHist)} />
        <Metric label="Range position" value={`${(structure.rangePos * 100).toFixed(0)}%`} hint={structure.label} />
        <Metric label="Structure" value={structure.bos === 'none' ? 'Inside' : structure.bos === 'bullish' ? 'BOS up' : 'BOS down'} hint={`${money(structure.rangeLow)} – ${money(structure.rangeHigh)}`} tone={structure.bos === 'bullish' ? 'up' : structure.bos === 'bearish' ? 'down' : ''} />
      </div>
      {momentum.divergence ? <p className="oracle-note oracle-note--warn">RSI divergence: {momentum.divergence}. The last push is losing participation.</p> : null}
    </section>
  );
}

function CrossCard({ model }) {
  const cross = model.cross || {};
  return (
    <section className="oracle-card">
      <header className="oracle-card__head">
        <div>
          <span className="oracle-kicker">CROSS-ASSET</span>
          <h3>Beta and breadth</h3>
        </div>
        <Chip tone={model.breadth?.riskOn === 'risk-on' ? 'up' : model.breadth?.riskOn === 'risk-off' ? 'down' : 'neutral'}>
          {model.breadth?.riskOn?.toUpperCase() || 'MIXED'}
        </Chip>
      </header>
      <div className="oracle-metrics">
        <Metric label="BTC 24H" value={fmtPct(cross.btcChange24h, 2)} tone={tone(cross.btcChange24h)} />
        <Metric label="Relative" value={cross.relativeStrength != null ? fmtPct(cross.relativeStrength, 2) : '—'} hint="vs BTC" tone={tone(cross.relativeStrength)} />
        <Metric label="Beta" value={cross.beta != null ? cross.beta.toFixed(2) : '—'} hint="48H vs BTC" />
        <Metric label="Breadth" value={model.breadth ? `${model.breadth.bullish}/${model.breadth.bearish}` : '—'} hint="long / short" />
      </div>
      <p className="oracle-note">
        {cross.relativeStrength > 2
          ? 'Outperforming BTC. Relative strength is a tailwind while the complex is risk-on.'
          : cross.relativeStrength < -2
            ? 'Underperforming BTC. The market is using this coin as a funding source, not a leader.'
            : 'Moving with the complex. BTC beta dominates the next move.'}
      </p>
    </section>
  );
}

function ReversalCard({ reversal }) {
  return (
    <section className="oracle-card oracle-card--reversal">
      <header className="oracle-card__head">
        <div>
          <span className="oracle-kicker">REVERSAL RADAR</span>
          <h3>{reversal.label}</h3>
        </div>
        <Chip tone={reversal.probability >= 65 ? 'down' : reversal.probability >= 50 ? 'warn' : 'up'}>
          {reversal.direction === 'none' ? 'NO SETUP' : `${reversal.direction.toUpperCase()} FADE`}
        </Chip>
      </header>
      <div className="oracle-reversal__hero">
        <strong>{reversal.probability.toFixed(0)}%</strong>
        <span>probability the current move mean-reverts before continuation</span>
      </div>
      <div className="oracle-reversal__track"><span style={{ width: `${reversal.probability}%` }} /></div>
      <div className="oracle-drivers">
        {reversal.drivers.length ? reversal.drivers.map(driver => <span key={driver}>{driver}</span>) : <span>No extreme is stretched enough to fade.</span>}
      </div>
    </section>
  );
}

function ScenarioCard({ model }) {
  const scenario = model.scenario;
  return (
    <section className="oracle-card oracle-card--scenario">
      <header className="oracle-card__head">
        <div>
          <span className="oracle-kicker">SCENARIO</span>
          <h3>{scenario.label}</h3>
        </div>
        <Chip tone={model.bias === 'long' ? 'up' : model.bias === 'short' ? 'down' : 'neutral'}>{model.grade}</Chip>
      </header>
      <p className="oracle-scenario__narrative">{scenario.narrative}</p>
      <div className="oracle-scenario__grid">
        <Metric label="Invalidation" value={scenario.invalidation != null ? money(scenario.invalidation) : '—'} hint="close through" />
        <Metric label="First target" value={scenario.targets?.[0] != null ? money(scenario.targets[0]) : '—'} hint="model level" />
        <Metric label="Second target" value={scenario.targets?.[1] != null ? money(scenario.targets[1]) : '—'} hint="extension" />
        <Metric label="Confidence" value={`${model.confidence}%`} hint={`${model.dataQuality.dealer} data`} />
      </div>
    </section>
  );
}

function ModelTrace({ model }) {
  return (
    <details className="oracle-trace">
      <summary>How ORACLE scored this market</summary>
      <div className="oracle-trace__grid">
        <Metric label="Trend weight" value="28%" hint={`${model.trend.score.toFixed(0)} raw`} />
        <Metric label="Momentum weight" value="18%" hint={`${model.momentum.score.toFixed(0)} raw`} />
        <Metric label="Structure weight" value="16%" hint={`${model.structure.score.toFixed(0)} raw`} />
        <Metric label="Dealer weight" value="30%" hint={`${model.dealer.score.toFixed(0)} raw`} />
        <Metric label="Reversal weight" value="8%" hint={`${model.reversal.probability.toFixed(0)}% probability`} />
        <Metric label="Bias" value={model.bias.toUpperCase()} hint={`score ${model.score.toFixed(1)}`} />
      </div>
      <p>
        ORACLE blends price maths with dealer maths. Trend and momentum describe the tape; funding, open interest,
        long/short crowding and taker flow describe who is trapped. The reversal radar raises the probability of a
        mean-reversion when price is stretched from VWAP, funding is extreme, RSI is exhausted, or price and open
        interest diverge. Levels are a merge of volume-profile value, swing liquidity, round numbers and estimated
        leverage clusters.
      </p>
      <p className="oracle-trace__meta">
        {model.dataQuality.bars} hourly bars · {model.dataQuality.sources.join(' · ')} · model {model.version}
      </p>
    </details>
  );
}

function MatrixRow({ asset, model, rank, selected, onSelect }) {
  const sniper = model?.sniper?.qualifies ? model.sniper : null;
  const dataTitle = sniper
    ? `Sniper ${sniper.direction} · score ${sniper.score} · strike ${money(sniper.entry)} · dealer ${model?.dataQuality?.dealer === 'live' ? 'live' : 'proxy'}`
    : model?.dataQuality?.dealer === 'live' ? 'Dealer feed live' : 'Price proxy';
  return (
    <button
      type="button"
      className={`oracle-row ${selected ? 'is-selected' : ''} ${model?.ready ? '' : 'is-loading'}`}
      onClick={() => onSelect(asset.id)}
    >
      <span className="oracle-row__rank">{String(rank).padStart(2, '0')}</span>
      <span className="oracle-row__sym" style={{ color: asset.color }}>{asset.sym}</span>
      <span className="oracle-row__price">{model?.price != null ? money(model.price) : '—'}</span>
      <span className={`oracle-row__change ${pctClass(model?.change24h)}`}>{model?.change24h != null ? fmtPct(model.change24h, 2) : '—'}</span>
      <span className={`oracle-row__bias bias--${model?.bias || 'neutral'}`}>{model?.ready ? biasLabel(model.bias) : 'SYNC'}</span>
      <span className="oracle-row__score">{model?.ready ? model.score.toFixed(0) : '—'}</span>
      <span className="oracle-row__conf">{model?.ready ? `${model.confidence}%` : '—'}</span>
      <span className={`oracle-row__data ${model?.dataQuality?.dealer === 'live' ? 'is-live' : ''} ${sniper ? 'is-sniper' : ''}`} title={dataTitle} />
    </button>
  );
}

function TopEffects({ ranked, onSelect }) {
  return (
    <section className="oracle-sidecard">
      <header>
        <span className="oracle-kicker">TOP EFFECTS</span>
        <strong>Highest-conviction reaction levels</strong>
      </header>
      <div className="oracle-toplist">
        {ranked.slice(0, 6).map(model => (
          <button type="button" key={model.id} className="oracle-toprow" onClick={() => onSelect(model.id)}>
            <span className="oracle-toprow__sym">{model.sym}</span>
            <span className={`oracle-toprow__verdict bias--${model.bias}`}>{biasLabel(model.bias)}</span>
            <span className="oracle-toprow__level">
              {model.effects?.[0] ? `${model.effects[0].title} ${money(model.effects[0].price)}` : model.scenario.label}
            </span>
            <span className="oracle-toprow__conf">{model.confidence}%</span>
          </button>
        ))}
        {!ranked.length ? <p className="oracle-note">Waiting for the first model pass…</p> : null}
      </div>
    </section>
  );
}

function BreadthCard({ breadth, btc, deepScanning, deepProgress }) {
  const total = breadth?.total || 0;
  const bullish = breadth?.bullish || 0;
  const bearish = breadth?.bearish || 0;
  const neutral = breadth?.neutral || 0;
  return (
    <section className="oracle-sidecard">
      <header>
        <span className="oracle-kicker">MARKET PULSE</span>
        <strong>{breadth?.riskOn?.toUpperCase() || 'WAITING'}</strong>
      </header>
      <div className="oracle-pulse">
        <div className="oracle-pulse__bar">
          <span className="is-long" style={{ width: `${total ? (bullish / total) * 100 : 0}%` }} />
          <span className="is-flat" style={{ width: `${total ? (neutral / total) * 100 : 0}%` }} />
          <span className="is-short" style={{ width: `${total ? (bearish / total) * 100 : 0}%` }} />
        </div>
        <div className="oracle-pulse__legend">
          <span><i className="dot dot--up" /> {bullish} long</span>
          <span><i className="dot dot--flat" /> {neutral} flat</span>
          <span><i className="dot dot--down" /> {bearish} short</span>
        </div>
      </div>
      <div className="oracle-pulse__stats">
        <Metric label="Avg score" value={breadth ? breadth.avgScore.toFixed(1) : '—'} tone={tone(breadth?.avgScore)} />
        <Metric label="Compression" value={breadth ? `${breadth.compression}/${total}` : '—'} hint="coiling" />
        <Metric label="BTC 24H" value={btc ? fmtPct(btc.change24h, 2) : '—'} tone={tone(btc?.change24h)} />
        <Metric label="Dealer sweep" value={deepScanning ? `${deepProgress.done}/${deepProgress.total}` : 'done'} hint="30 majors" />
      </div>
    </section>
  );
}

function MethodCard() {
  return (
    <section className="oracle-sidecard oracle-sidecard--method">
      <header>
        <span className="oracle-kicker">METHOD</span>
        <strong>Pure maths, no chart</strong>
      </header>
      <p>
        ORACLE does not read candles as a picture. It computes volatility percentiles, EMA geometry, RSI, MACD,
        volume-profile value, swing liquidity, funding, open interest, long/short crowding and taker flow. The
        output is where the market is likely to react and whether the current move is more likely to continue or
        mean-revert.
      </p>
      <p className="oracle-disclaimer">
        Statistical model, not financial advice. Crypto is volatile and can gap. No model guarantees a reversal or a touch.
      </p>
    </section>
  );
}

function LoadingState({ progress, phase, error, onRetry }) {
  return (
    <div className="oracle-loading">
      <div className="oracle-loading__orb" />
      <h2>{phase === 'error' ? 'FEED UNAVAILABLE' : 'ORACLE IS READING THE TAPE'}</h2>
      <p>
        {phase === 'error'
          ? error || 'The public crypto feed did not answer. Check the network and retry.'
          : `Pulling hourly candles and dealer data for the 30 majors · ${progress.done}/${progress.total}`}
      </p>
      <div className="oracle-loading__track"><span style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} /></div>
      {phase === 'error' ? <button type="button" className="oracle-btn" onClick={onRetry}>Retry feed</button> : null}
    </div>
  );
}

export default function CryptoDesk({ onOpenCharts }) {
  const desk = useCryptoDesk();
  const [query, setQuery] = React.useState('');
  const [sort, setSort] = React.useState('rank');
  const [alertsOpen, setAlertsOpen] = React.useState(false);
  const [workspace, setWorkspace] = React.useState(() => {
    try { return localStorage.getItem('apex_crypto_workspace_v1') === 'spot' ? 'spot' : 'options'; } catch { return 'options'; }
  });
  const unreadAlerts = desk.alerts.filter(alert => !alert.read).length;

  React.useEffect(() => {
    try { localStorage.setItem('apex_crypto_workspace_v1', workspace); } catch { /* storage can be blocked */ }
  }, [workspace]);

  const rows = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = desk.assets.map(asset => ({ asset, model: desk.models[asset.id] }));
    if (q) {
      list = list.filter(({ asset }) => (
        asset.sym.toLowerCase().includes(q)
        || asset.name.toLowerCase().includes(q)
        || asset.sector.toLowerCase().includes(q)
      ));
    }
    if (sort === 'score') list.sort((a, b) => (b.model?.score ?? -999) - (a.model?.score ?? -999));
    else if (sort === 'reversal') list.sort((a, b) => (b.model?.reversal?.probability ?? -1) - (a.model?.reversal?.probability ?? -1));
    else if (sort === 'change') list.sort((a, b) => (b.model?.change24h ?? -999) - (a.model?.change24h ?? -999));
    return list;
  }, [desk.assets, desk.models, query, sort]);

  const model = desk.selectedModel;

  React.useEffect(() => {
    document.title = `${desk.selected.sym} · CRYPTO ORACLE`;
  }, [desk.selected.sym]);

  return (
    <div className="crypto-desk">
      <header className="crypto-top">
        <div className="crypto-brand">
          <div className="crypto-brand__mark">◈</div>
          <div className="crypto-brand__text">
            <span className="crypto-brand__name">APEX</span>
            <span className="crypto-brand__sub">CRYPTO ORACLE</span>
          </div>
        </div>

        <div className="crypto-mode" role="group" aria-label="Workspace mode">
          <button type="button" onClick={onOpenCharts}>CHARTS</button>
          <button type="button" className="is-active">CRYPTO</button>
        </div>

        <div className="crypto-mode crypto-mode--sub" role="group" aria-label="Crypto workspace">
          <button type="button" className={workspace === 'options' ? 'is-active' : ''} onClick={() => setWorkspace('options')}>OPTIONS</button>
          <button type="button" className={workspace === 'spot' ? 'is-active' : ''} onClick={() => setWorkspace('spot')}>SPOT</button>
        </div>

        <div className="crypto-top__pulse">
          <span><em>BTC</em> {desk.btc?.price != null ? money(desk.btc.price) : '—'}</span>
          <span><em>BREADTH</em> {desk.breadth ? `${desk.breadth.bullish}L / ${desk.breadth.bearish}S` : '—'}</span>
          <span><em>REGIME</em> {desk.breadth?.riskOn?.toUpperCase() || '—'}</span>
          <span><em>FEED</em> {desk.phase === 'ready' ? 'LIVE' : desk.phase.toUpperCase()}</span>
        </div>

        <div className="crypto-top__actions">
          {workspace === 'spot' ? (
            <>
              <button
                type="button"
                className={`oracle-bell ${unreadAlerts ? 'has-unread' : ''}`}
                onClick={() => { setAlertsOpen(open => !open); desk.markAlertsRead(); }}
                aria-label="Sniper alerts"
              >
                ALERTS
                {unreadAlerts ? <span>{unreadAlerts}</span> : null}
              </button>
              {alertsOpen ? (
                <AlertsPanel
                  alerts={desk.alerts}
                  notificationsEnabled={desk.notificationsEnabled}
                  notificationsSupported={desk.notificationsSupported}
                  onEnableNotifications={desk.enableNotifications}
                  onSelect={desk.select}
                  onClear={desk.clearAlerts}
                  onClose={() => setAlertsOpen(false)}
                />
              ) : null}
              <label className="crypto-auto">
                <input type="checkbox" checked={desk.auto} onChange={event => desk.setAuto(event.target.checked)} />
                AUTO
              </label>
              <button type="button" className="oracle-btn oracle-btn--ghost" onClick={() => desk.refresh({ deep: true })} disabled={desk.phase === 'loading'}>
                SYNC
              </button>
              <button type="button" className="oracle-btn oracle-btn--ghost" onClick={() => desk.deepScan()} disabled={desk.deepScanning}>
                {desk.deepScanning ? `DEALER ${desk.deepProgress.done}/${desk.deepProgress.total}` : 'DEEP SCAN'}
              </button>
            </>
          ) : null}
          <span className="crypto-top__clock">{workspace === 'spot' ? timeAgo(desk.lastUpdate) : 'OPTIONS LAB'}</span>
        </div>
      </header>

      {workspace === 'options' ? (
        <OptionsDesk bundles={desk.bundles} />
      ) : (
      <div className="crypto-body">
        <aside className="oracle-matrix">
          <div className="oracle-matrix__head">
            <div className="oracle-matrix__title">
              <span className="oracle-kicker">UNIVERSE</span>
              <strong>30 MAJORS</strong>
            </div>
            <input
              className="oracle-search"
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="Search asset, sector…"
              aria-label="Search crypto assets"
            />
            <div className="oracle-matrix__sort">
              {[['rank', 'RANK'], ['score', 'SCORE'], ['reversal', 'REVERSAL'], ['change', '24H']].map(([id, label]) => (
                <button type="button" key={id} className={sort === id ? 'is-active' : ''} onClick={() => setSort(id)}>{label}</button>
              ))}
            </div>
            <div className="oracle-matrix__cols">
              <span>#</span><span>ASSET</span><span>PRICE</span><span>24H</span><span>BIAS</span><span>SCORE</span><span>CONF</span><span />
            </div>
          </div>
          <div className="oracle-matrix__list">
            {rows.map(({ asset, model: rowModel }, index) => (
              <MatrixRow
                key={asset.id}
                asset={asset}
                model={rowModel}
                rank={index + 1}
                selected={desk.selected.id === asset.id}
                onSelect={desk.select}
              />
            ))}
            {!rows.length ? <p className="oracle-note">No asset matches that search.</p> : null}
          </div>
          <div className="oracle-matrix__foot">
            <span>{desk.phase === 'ready' ? `${desk.ranked.length}/30 models ready` : 'Syncing…'}</span>
            <span>{desk.error ? desk.error : `dealer ${desk.deepScanning ? `${desk.deepProgress.done}/30` : 'complete'}`}</span>
          </div>
        </aside>

        <main className="oracle-main">
          {!model ? (
            <LoadingState progress={desk.progress} phase={desk.phase} error={desk.error} onRetry={() => desk.refresh({ deep: true })} />
          ) : (
            <div className={`oracle-detail ${model.ready ? '' : 'is-warming'}`}>
              <section className={`oracle-hero oracle-hero--${model.bias}`}>
                <div className="oracle-hero__id">
                  <span className="oracle-hero__dot" style={{ background: desk.selected.color }} />
                  <div>
                    <h1>{desk.selected.name} <span>{desk.selected.sym}/USDT</span></h1>
                    <p>{desk.selected.sector} · 1H ORACLE · {model.dataQuality?.dealer === 'live' ? (model.dealer.partial ? 'DEALER FEED PARTIAL' : 'DEALER FEED LIVE') : 'PRICE PROXY'}</p>
                  </div>
                </div>
                <div className="oracle-hero__price">
                  <strong>{money(model.price)}</strong>
                  <span className={pctClass(model.change24h)}>{fmtPct(model.change24h, 2)} 24H</span>
                </div>
                <div className={`oracle-hero__verdict verdict--${model.bias}`}>
                  <span className="verdict">{biasLabel(model.bias)}</span>
                  <span className="grade">{model.grade}</span>
                  <span className="confidence">{model.confidence}% CONF</span>
                </div>
                <div className="oracle-hero__narrative">
                  <strong>{model.scenario.label}</strong>
                  <p>{model.scenario.narrative}</p>
                </div>
              </section>

              {!model.ready ? (
                <section className="oracle-card">
                  <header className="oracle-card__head">
                    <div><span className="oracle-kicker">WARMING UP</span><h3>{model.reason}</h3></div>
                  </header>
                  <p className="oracle-note">The next candle close completes the model. Dealer data can still be read in the meantime.</p>
                </section>
              ) : (
                <>
                  <SniperCard
                    plan={desk.selectedSniper}
                    model={model}
                    notificationsEnabled={desk.notificationsEnabled}
                    notificationsSupported={desk.notificationsSupported}
                    onEnableNotifications={desk.enableNotifications}
                  />

                  <div className="oracle-grid oracle-grid--four">
                    <DealerCard dealer={model.dealer} />
                    <VolatilityCard volatility={model.volatility} />
                    <TrendCard model={model} />
                    <CrossCard model={model} />
                  </div>

                  <div className="oracle-grid oracle-grid--map">
                    <section className="oracle-card oracle-card--map">
                      <header className="oracle-card__head">
                        <div><span className="oracle-kicker">EFFECT MAP</span><h3>Where the market is likely to react</h3></div>
                        <Chip tone="cool">{model.levels.length} LEVELS</Chip>
                      </header>
                      <div className="oracle-map">
                        <LevelLadder model={model} />
                        <ProfileHeat model={model} />
                      </div>
                    </section>
                    <div className="oracle-stack">
                      <ReversalCard reversal={model.reversal} />
                      <ScenarioCard model={model} />
                    </div>
                  </div>

                  <SniperTrack history={desk.signalHistory} plan={desk.selectedSniper} />

                  <ModelTrace model={model} />
                </>
              )}
            </div>
          )}
        </main>

        <aside className="oracle-side">
          <BreadthCard
            breadth={desk.breadth}
            btc={desk.btc}
            deepScanning={desk.deepScanning}
            deepProgress={desk.deepProgress}
          />
          <TopEffects ranked={desk.ranked} onSelect={desk.select} />
          <MethodCard />
        </aside>
      </div>

      )}

      <footer className="crypto-foot">
        <span>{workspace === 'options' ? 'OPTIONS LAB · Deribit public chain · Black-Scholes · no orders' : 'ORACLE · dealer-flow maths on 30 crypto majors · data OKX public REST with Coinbase fallback'}</span>
        <span>No broker. No orders. Analysis only. Crypto can gap and lose value.</span>
      </footer>
    </div>
  );
}
