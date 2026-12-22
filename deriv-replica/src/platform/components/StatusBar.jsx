import React from 'react';
import Icon from './Icon.jsx';
import { fmtClock } from '../format.js';
import { tfLabel } from '../periods.js';

const LABEL = {
  open: 'Live',
  connecting: 'Connecting',
  reconnecting: 'Reconnecting',
  idle: 'Idle',
  closed: 'Offline',
};

export default function StatusBar({ status, symbol, timeframeId, barsCount, theme }) {
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <footer className="statusbar">
      <div className="statusbar__left">
        <span className={`status-dot status-dot--${status?.state || 'idle'}`} />
        <span>{LABEL[status?.state] || status?.state || 'Idle'}</span>
        <span className="statusbar__sep" />
        <Icon name="wifi" size={12} />
        <span>Deriv public feed</span>
        {status?.latency != null ? <span className="muted">{status.latency} ms</span> : null}
      </div>
      <div className="statusbar__center">
        <span>{symbol}</span>
        <span className="statusbar__sep" />
        <span>{tfLabel(timeframeId)}</span>
        <span className="statusbar__sep" />
        <span>{barsCount} bars</span>
        <span className="statusbar__sep" />
        <span>Activity proxy</span>
      </div>
      <div className="statusbar__right">
        <span className="muted">{theme === 'light' ? 'Light' : 'Dark'} workspace</span>
        <span className="statusbar__sep" />
        <Icon name="clock" size={12} />
        <span className="mono">{fmtClock(now)} UTC</span>
        <span className="statusbar__sep" />
        <span className="muted">APEX 1.0</span>
      </div>
    </footer>
  );
}
