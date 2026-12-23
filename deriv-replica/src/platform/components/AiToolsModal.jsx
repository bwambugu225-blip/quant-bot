import React from 'react';
import Modal from './Modal.jsx';
import Icon from './Icon.jsx';
import { AI_TOOLS } from '../aiDrawings.js';

const ICONS = {
  trendline: 'trend',
  channel: 'channel',
  sr: 'hline',
  fib: 'fib',
  regression: 'chart',
  patterns: 'sparkles',
  liquidity: 'layers',
  smc: 'layers',
};

export default function AiToolsModal({ open, onClose, onRun, onClear, analysis, symbolInfo }) {
  const patterns = analysis?.patterns || [];
  const divergences = analysis?.divergences || [];
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="AI drawing tools"
      subtitle="Pivot, regression and pattern detection drawn straight onto the chart. Deterministic, not a forecast."
      size="md"
    >
      <div className="ai-tools">
        {AI_TOOLS.map(tool => (
          <button type="button" className="ai-tool" key={tool.id} onClick={() => { onRun(tool.id); onClose(); }}>
            <span className="ai-tool__icon"><Icon name={ICONS[tool.id] || 'sparkles'} size={18} /></span>
            <span className="ai-tool__body">
              <strong>{tool.label}</strong>
              <span>{tool.hint}</span>
            </span>
            <Icon name="right" size={14} />
          </button>
        ))}
      </div>
      <div className="ai-tools__summary">
        <div>
          <span className="muted">Detected on {symbolInfo?.symbol}</span>
          <strong>{patterns.length} patterns · {divergences.length} divergences</strong>
        </div>
        <button type="button" className="btn btn--soft btn--sm" onClick={() => { onRun('patterns'); onClose(); }} disabled={!patterns.length}>
          <Icon name="sparkles" size={14} /> Draw patterns
        </button>
      </div>
      <div className="ai-tools__foot">
        <span><Icon name="info" size={14} /> The tools read confirmed swing pivots, linear regression and candlestick shapes. They do not predict price.</span>
        <button type="button" className="text-btn" onClick={() => { onClear(); onClose(); }}>Clear drawings</button>
      </div>
    </Modal>
  );
}
