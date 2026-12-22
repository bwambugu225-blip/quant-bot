import React from 'react';
import Icon from './Icon.jsx';
import { TIMEFRAMES } from '../periods.js';
import { CHART_TYPES } from '../chartStyles.js';
import { fmtPrice, fmtPct, pctClass, marketLabel } from '../format.js';

const STATE_LABEL = {
  open: 'LIVE',
  connecting: 'CONNECTING',
  reconnecting: 'RECONNECTING',
  idle: 'OFFLINE',
  closed: 'OFFLINE',
};

export default function TopBar({
  symbolInfo,
  decimals,
  lastPrice,
  dayChange,
  timeframeId,
  onTimeframe,
  chartType,
  onChartType,
  indicatorCount,
  onOpenIndicators,
  onOpenAi,
  onOpenPro,
  proArmed,
  onOpenRail,
  onOpenBroker,
  onOpenPine,
  brokerState,
  pineArmed,
  onOpenSymbols,
  onOpenSettings,
  onScreenshot,
  onFullscreen,
  theme,
  onTheme,
  layout,
  onLayout,
  status,
}) {
  const state = status?.state || 'idle';
  return (
    <header className="topbar">
      <div className="topbar__brand">
        <div className="brand-mark"><Icon name="chart" size={18} /></div>
        <div className="brand-text">
          <span className="brand-name">APEX</span>
          <span className="brand-sub">CHARTS</span>
        </div>
      </div>

      <button type="button" className="symbol-picker" onClick={onOpenSymbols} title="Search markets">
        <span className="symbol-picker__main">
          <span className="symbol-picker__name">{symbolInfo?.name || 'Select market'}</span>
          <span className="symbol-picker__meta">{symbolInfo?.symbol} · {marketLabel(symbolInfo?.market)}</span>
        </span>
        <Icon name="chevron" size={15} />
      </button>

      <div className="topbar__quote">
        <span className="topbar__price">{fmtPrice(lastPrice, decimals)}</span>
        <span className={`topbar__change ${pctClass(dayChange)}`}>{fmtPct(dayChange)}</span>
      </div>

      <nav className="tf-pills" aria-label="Timeframe">
        {TIMEFRAMES.map(t => (
          <button
            key={t.id}
            type="button"
            className={`tf-pill ${timeframeId === t.id ? 'is-active' : ''}`}
            onClick={() => onTimeframe(t.id)}
            title={`${t.label} timeframe`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <select className="select select--compact tf-select" value={timeframeId} onChange={e => onTimeframe(e.target.value)} title="Timeframe" aria-label="Timeframe">
        {TIMEFRAMES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
      </select>

      <div className="topbar__actions">
        <select className="select select--compact" value={chartType} onChange={e => onChartType(e.target.value)} title="Chart type">
          {CHART_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
        <button type="button" className="btn btn--soft" onClick={onOpenIndicators} title="Indicators">
          <Icon name="sliders" size={16} />
          <span className="btn__label">Indicators</span>
          {indicatorCount ? <span className="badge">{indicatorCount}</span> : null}
        </button>
        <button type="button" className="btn btn--ai" onClick={onOpenAi} title="AI drawing tools">
          <Icon name="sparkles" size={16} />
          <span className="btn__label">AI</span>
        </button>
        <button type="button" className={`btn btn--pro ${proArmed ? 'is-armed' : ''}`} onClick={onOpenPro} title="APEX Pro insights and autotrading">
          <Icon name="target" size={16} />
          <span className="btn__label">Pro</span>
          {proArmed ? <span className="pro-led" /> : null}
        </button>
        <button type="button" className="btn btn--soft btn--rail" onClick={onOpenRail} title="Market analysis">
          <Icon name="chart" size={16} />
          <span className="btn__label">Analysis</span>
        </button>
        <button
          type="button"
          className={`btn btn--broker ${brokerState?.auth ? 'is-connected' : ''}`}
          onClick={onOpenBroker}
          title={brokerState?.auth ? `Broker: ${brokerState.accountId}` : 'Connect a Deriv broker account'}
        >
          <Icon name="zap" size={16} />
          <span className="btn__label">{brokerState?.auth ? `${brokerState.accountType === 'real' ? 'REAL' : 'DEMO'}` : 'Broker'}</span>
          {brokerState?.auth ? <span className={`broker-led ${brokerState.accountType === 'real' ? 'is-real' : 'is-demo'}`} /> : null}
        </button>
        <button
          type="button"
          className={`btn btn--pine ${pineArmed ? 'is-armed' : ''}`}
          onClick={onOpenPine}
          title="Pine Script automation"
        >
          <Icon name="code" size={16} />
          <span className="btn__label">Pine</span>
          {pineArmed ? <span className="pine-led" /> : null}
        </button>
        <div className="segmented" role="group" aria-label="Chart layout">
          <button type="button" className={layout === 'single' ? 'is-active' : ''} onClick={() => onLayout('single')} title="Single chart"><Icon name="single" size={15} /></button>
          <button type="button" className={layout === 'grid' ? 'is-active' : ''} onClick={() => onLayout('grid')} title="Multi-chart grid"><Icon name="grid" size={15} /></button>
        </div>
        <button type="button" className="icon-btn" onClick={onTheme} title={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}>
          <Icon name={theme === 'light' ? 'moon' : 'sun'} size={17} />
        </button>
        <button type="button" className="icon-btn icon-btn--desktop" onClick={onScreenshot} title="Download chart image"><Icon name="camera" size={17} /></button>
        <button type="button" className="icon-btn icon-btn--desktop" onClick={onFullscreen} title="Fullscreen"><Icon name="expand" size={17} /></button>
        <button type="button" className="icon-btn" onClick={onOpenSettings} title="Workspace settings"><Icon name="settings" size={17} /></button>
        <span className={`status-pill status-pill--${state}`} title={status?.latency ? `${status.latency} ms` : 'Feed status'}>
          <span className="status-dot" />
          {STATE_LABEL[state] || state.toUpperCase()}
        </span>
      </div>
    </header>
  );
}
