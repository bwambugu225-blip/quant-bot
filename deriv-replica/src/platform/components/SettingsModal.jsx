import React from 'react';
import Modal from './Modal.jsx';
import Icon from './Icon.jsx';
import { CHART_TYPES } from '../chartStyles.js';

export default function SettingsModal({
  open, onClose, theme, onTheme, layout, onLayout, chartType, onChartType,
  onClearDrawings, onResetIndicators, onClearAlerts, onResetWorkspace, status, symbolInfo,
}) {
  return (
    <Modal open={open} onClose={onClose} title="Workspace settings" subtitle="Preferences are stored locally in this browser." size="md">
      <div className="settings-grid">
        <section className="settings-card">
          <h3>Appearance</h3>
          <div className="settings-row">
            <span>Theme</span>
            <div className="segmented">
              <button type="button" className={theme === 'light' ? 'is-active' : ''} onClick={() => onTheme('light')}><Icon name="sun" size={14} /> Light</button>
              <button type="button" className={theme === 'dark' ? 'is-active' : ''} onClick={() => onTheme('dark')}><Icon name="moon" size={14} /> Dark</button>
            </div>
          </div>
          <div className="settings-row">
            <span>Layout</span>
            <div className="segmented">
              <button type="button" className={layout === 'single' ? 'is-active' : ''} onClick={() => onLayout('single')}>Single</button>
              <button type="button" className={layout === 'grid' ? 'is-active' : ''} onClick={() => onLayout('grid')}>2 × 2</button>
            </div>
          </div>
          <div className="settings-row">
            <span>Chart type</span>
            <select className="select" value={chartType} onChange={e => onChartType(e.target.value)}>
              {CHART_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
          </div>
        </section>

        <section className="settings-card">
          <h3>Data</h3>
          <div className="settings-kv"><span>Feed</span><strong>Deriv public market socket</strong></div>
          <div className="settings-kv"><span>State</span><strong className={`state-${status?.state}`}>{status?.state || 'idle'}</strong></div>
          <div className="settings-kv"><span>Latency</span><strong>{status?.latency != null ? `${status.latency} ms` : '—'}</strong></div>
          <div className="settings-kv"><span>Market</span><strong>{symbolInfo?.symbol} · {symbolInfo?.submarket}</strong></div>
          <p className="settings-note">Volume panes use a range-derived activity proxy because the public candle feed does not publish exchange volume.</p>
        </section>

        <section className="settings-card">
          <h3>Workspace</h3>
          <div className="settings-actions">
            <button type="button" className="btn btn--soft btn--sm" onClick={onClearDrawings}><Icon name="trash" size={14} /> Clear drawings</button>
            <button type="button" className="btn btn--soft btn--sm" onClick={onResetIndicators}><Icon name="refresh" size={14} /> Reset indicators</button>
            <button type="button" className="btn btn--soft btn--sm" onClick={onClearAlerts}><Icon name="bell" size={14} /> Clear alerts</button>
            <button type="button" className="btn btn--danger btn--sm" onClick={onResetWorkspace}><Icon name="warning" size={14} /> Reset workspace</button>
          </div>
          <p className="settings-note">Reset workspace clears saved symbols, drawings, indicators and alerts in this browser.</p>
        </section>
      </div>
      <div className="settings-about">
        <Icon name="info" size={15} />
        <span>APEX CHARTS is an independent charting workspace on the Deriv public feed. It is not affiliated with Deriv. Nothing here is financial advice.</span>
      </div>
    </Modal>
  );
}
