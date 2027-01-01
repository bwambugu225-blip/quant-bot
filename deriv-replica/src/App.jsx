import React from 'react';
import ChartWorkspace from './platform/ChartWorkspace.jsx';
import CryptoDesk from './platform/crypto/CryptoDesk.jsx';

const MODE_KEY = 'apex_mode_v1';

function readMode() {
  try {
    return localStorage.getItem(MODE_KEY) === 'crypto' ? 'crypto' : 'charts';
  } catch {
    return 'charts';
  }
}

export default function App() {
  const [mode, setMode] = React.useState(readMode);

  React.useEffect(() => {
    try { localStorage.setItem(MODE_KEY, mode); } catch { /* storage can be blocked */ }
  }, [mode]);

  if (mode === 'crypto') return <CryptoDesk onOpenCharts={() => setMode('charts')} />;
  return <ChartWorkspace onOpenCrypto={() => setMode('crypto')} />;
}
