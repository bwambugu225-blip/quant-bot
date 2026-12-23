import React from 'react';
import { useMarketData } from './useMarketData.js';
import { TIMEFRAMES } from './periods.js';
import TopBar from './components/TopBar.jsx';
import Watchlist from './components/Watchlist.jsx';
import DrawingToolbar from './components/DrawingToolbar.jsx';
import ChartCanvas from './components/ChartCanvas.jsx';
import MultiTfGrid from './components/MultiTfGrid.jsx';
import RightRail from './components/RightRail.jsx';
import BottomPanel from './components/BottomPanel.jsx';
import StatusBar from './components/StatusBar.jsx';
import IndicatorModal from './components/IndicatorModal.jsx';
import SymbolSearch from './components/SymbolSearch.jsx';
import AiToolsModal from './components/AiToolsModal.jsx';
import SettingsModal from './components/SettingsModal.jsx';
import BrokerModal from './components/BrokerModal.jsx';
import PineModal from './components/PineModal.jsx';
import ProModal from './components/ProModal.jsx';
import Modal from './components/Modal.jsx';
import Toast from './components/Toast.jsx';
import QuantWidget from './components/QuantWidget.jsx';
import { useBroker } from './broker/useBroker.js';
import { usePineAutomation } from './pine/usePineAutomation.js';
import { useProAutotrader } from './pro/useProAutotrader.js';
import { useQuant } from './quant/useQuant.js';

export default function ChartWorkspace() {
  const d = useMarketData();
  const broker = useBroker();
  const [proOpen, setProOpen] = React.useState(false);
  const automation = usePineAutomation(broker.broker, {
    candles: d.bars,
    symbol: d.symbol,
    symbolInfo: d.symbolInfo,
    timeframeId: d.timeframeId,
    decimals: d.decimals,
    lastPrice: d.lastPrice,
    analysis: d.analysis,
  });
  const pro = useProAutotrader(broker.broker, {
    feed: d.feed,
    symbols: d.symbols,
    timeframeId: d.timeframeId,
    enabled: proOpen,
  });
  const [symbolsOpen, setSymbolsOpen] = React.useState(false);
  const [indicatorsOpen, setIndicatorsOpen] = React.useState(false);
  const [aiOpen, setAiOpen] = React.useState(false);
  const [brokerOpen, setBrokerOpen] = React.useState(false);
  const [pineOpen, setPineOpen] = React.useState(false);
  const [railOpen, setRailOpen] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const [drawTool, setDrawTool] = React.useState('cursor');
  const [drawColor, setDrawColor] = React.useState('#2563eb');
  const [magnet, setMagnet] = React.useState(false);
  const [drawText, setDrawText] = React.useState('Text');
  const [bottomOpen, setBottomOpen] = React.useState(() => (typeof window !== 'undefined' ? window.innerHeight > 820 && window.innerWidth > 900 : true));
  const [bottomTab, setBottomTab] = React.useState('mtf');
  const chartRef = React.useRef(null);

  const openPanel = React.useCallback(panel => {
    const closeAll = () => {
      setIndicatorsOpen(false);
      setSymbolsOpen(false);
      setAiOpen(false);
      setBrokerOpen(false);
      setPineOpen(false);
      setProOpen(false);
      setRailOpen(false);
      setSettingsOpen(false);
    };
    if (panel === 'none') { closeAll(); return; }
    closeAll();
    if (panel === 'indicators') setIndicatorsOpen(true);
    else if (panel === 'symbols') setSymbolsOpen(true);
    else if (panel === 'ai') setAiOpen(true);
    else if (panel === 'broker') setBrokerOpen(true);
    else if (panel === 'pine') setPineOpen(true);
    else if (panel === 'pro') setProOpen(true);
    else if (panel === 'analysis') setRailOpen(true);
    else if (panel === 'settings') setSettingsOpen(true);
  }, []);

  const quant = useQuant({
    d,
    broker,
    pro,
    automation,
    panels: { setBottomOpen, setBottomTab, openPanel },
  });

  React.useEffect(() => {
    document.title = `${d.symbolInfo?.name || d.symbol} · APEX CHARTS`;
  }, [d.symbolInfo?.name, d.symbol]);

  React.useEffect(() => {
    const onKey = e => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') setDrawTool('cursor');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSymbolsOpen(true);
      }
      if (e.altKey && /^[1-8]$/.test(e.key)) {
        e.preventDefault();
        const tf = TIMEFRAMES[Number(e.key) - 1];
        if (tf) d.selectTimeframe(tf.id);
      }
      if (!e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'i') setIndicatorsOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [d.selectTimeframe]);

  const handleTool = id => {
    if (id === 'text') {
      const text = window.prompt('Text annotation', drawText || 'Text');
      if (!text) { setDrawTool('cursor'); return; }
      setDrawText(text);
      setDrawTool('text');
      return;
    }
    setDrawTool(prev => (prev === id ? 'cursor' : id));
  };

  const handleOverlayCreated = spec => {
    d.addDrawings(spec);
    d.showToast('Drawing saved', 'ok');
    setDrawTool('cursor');
  };

  const handleScreenshot = () => {
    const chart = chartRef.current;
    if (!chart) return;
    try {
      const url = chart.getConvertPictureUrl(true, 'png', d.theme === 'light' ? '#ffffff' : '#0b1220');
      const a = document.createElement('a');
      a.href = url;
      a.download = `apex-${d.symbol}-${d.timeframeId}.png`;
      a.click();
      d.showToast('Chart image downloaded', 'ok');
    } catch {
      d.showToast('Screenshot failed', 'error');
    }
  };

  const handleFullscreen = () => {
    if (typeof document === 'undefined') return;
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.();
  };

  const handleSelectTf = id => {
    d.selectTimeframe(id);
    d.setLayout('single');
  };

  const handleSelectSymbol = sym => {
    d.selectSymbol(sym);
    setSymbolsOpen(false);
    setSearch('');
  };

  const handleAddAlert = alert => {
    d.addAlert(alert);
    setBottomTab('alerts');
    setBottomOpen(true);
  };

  const handleResetWorkspace = () => {
    try {
      Object.keys(localStorage).filter(k => k.startsWith('apex_')).forEach(k => localStorage.removeItem(k));
    } catch { /* storage can be blocked */ }
    window.location.reload();
  };

  const indicatorCount = d.indicators.filter(i => i.visible !== false).length;

  return (
    <div className="app">
      <TopBar
        symbolInfo={d.symbolInfo}
        decimals={d.decimals}
        lastPrice={d.lastPrice}
        dayChange={d.dayChange}
        timeframeId={d.timeframeId}
        onTimeframe={d.selectTimeframe}
        chartType={d.chartType}
        onChartType={d.setChartType}
        indicatorCount={indicatorCount}
        onOpenIndicators={() => setIndicatorsOpen(true)}
        onOpenAi={() => setAiOpen(true)}
        onOpenPro={() => setProOpen(true)}
        proArmed={pro.armed}
        onOpenRail={() => setRailOpen(true)}
        onOpenBroker={() => setBrokerOpen(true)}
        onOpenPine={() => setPineOpen(true)}
        brokerState={broker.state}
        pineArmed={automation.armed}
        onOpenSymbols={() => setSymbolsOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onScreenshot={handleScreenshot}
        onFullscreen={handleFullscreen}
        theme={d.theme}
        onTheme={() => d.setTheme(d.theme === 'light' ? 'dark' : 'light')}
        layout={d.layout}
        onLayout={d.setLayout}
        status={d.status}
      />

      <div className="app__body">
        <Watchlist
          groups={d.groups}
          watch={d.watch}
          symbol={d.symbol}
          onSelect={handleSelectSymbol}
          search={search}
          onSearch={setSearch}
        />

        <main className="app__main">
          <div className="chart-area">
            <DrawingToolbar
              activeTool={drawTool}
              onTool={handleTool}
              color={drawColor}
              onColor={setDrawColor}
              magnet={magnet}
              onMagnet={setMagnet}
              onUndo={d.undoDrawing}
              onClear={d.clearDrawings}
              onOpenAi={() => setAiOpen(true)}
            />
            <div className="chart-stage">
              {d.layout === 'single' ? (
                <ChartCanvas
                  feed={d.feed}
                  symbol={d.symbol}
                  symbolInfo={d.symbolInfo}
                  timeframeId={d.timeframeId}
                  chartType={d.chartType}
                  indicators={d.indicators}
                  drawings={d.drawings}
                  drawTool={drawTool}
                  drawColor={drawColor}
                  magnet={magnet}
                  drawText={drawText}
                  theme={d.theme}
                  onBars={d.handleBars}
                  onOverlayCreated={handleOverlayCreated}
                  onToolDone={() => setDrawTool('cursor')}
                  onChart={chart => { chartRef.current = chart; }}
                />
              ) : (
                <MultiTfGrid
                  rows={d.multi.rows}
                  activeTf={d.timeframeId}
                  onSelect={handleSelectTf}
                  decimals={d.decimals}
                />
              )}
            </div>
          </div>

          <BottomPanel
            open={bottomOpen}
            onToggle={() => setBottomOpen(v => !v)}
            tab={bottomTab}
            onTab={setBottomTab}
            indicators={d.indicators}
            onRemoveIndicator={d.removeIndicator}
            onOpenIndicators={() => setIndicatorsOpen(true)}
            multi={d.multi}
            onSelectTf={handleSelectTf}
            analysis={d.analysis}
            alerts={d.alerts}
            onAddAlert={handleAddAlert}
            onRemoveAlert={d.removeAlert}
            symbol={d.symbol}
            lastPrice={d.lastPrice}
            decimals={d.decimals}
            logs={d.logs}
            status={d.status}
            symbolInfo={d.symbolInfo}
          />
        </main>

        <RightRail
          analysis={d.analysis}
          multi={d.multi}
          symbolInfo={d.symbolInfo}
          decimals={d.decimals}
          lastPrice={d.lastPrice}
          dayChange={d.dayChange}
          dayHigh={d.dayHigh}
          dayLow={d.dayLow}
          onAddAlert={handleAddAlert}
          onSelectTf={handleSelectTf}
        />
      </div>

      <StatusBar
        status={d.status}
        symbol={d.symbol}
        timeframeId={d.timeframeId}
        barsCount={d.bars.length}
        theme={d.theme}
      />

      <IndicatorModal
        open={indicatorsOpen}
        onClose={() => setIndicatorsOpen(false)}
        indicators={d.indicators}
        onAdd={d.addIndicator}
        onRemove={d.removeIndicator}
        onUpdate={d.updateIndicator}
      />
      <SymbolSearch
        open={symbolsOpen}
        onClose={() => setSymbolsOpen(false)}
        groups={d.groups}
        watch={d.watch}
        onSelect={handleSelectSymbol}
        symbol={d.symbol}
      />
      <AiToolsModal
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        onRun={d.addAiDrawing}
        onClear={d.clearDrawings}
        analysis={d.analysis}
        symbolInfo={d.symbolInfo}
      />
      <BrokerModal
        open={brokerOpen}
        onClose={() => setBrokerOpen(false)}
        broker={broker}
        symbolInfo={d.symbolInfo}
        contracts={d.contracts}
        lastPrice={d.lastPrice}
        decimals={d.decimals}
        timeframeId={d.timeframeId}
        analysis={d.analysis}
      />
      <PineModal
        open={pineOpen}
        onClose={() => setPineOpen(false)}
        candles={d.bars}
        symbolInfo={d.symbolInfo}
        timeframeId={d.timeframeId}
        decimals={d.decimals}
        lastPrice={d.lastPrice}
        analysis={d.analysis}
        broker={broker}
        automation={automation}
      />
      <ProModal
        open={proOpen}
        onClose={() => setProOpen(false)}
        broker={broker}
        symbolInfo={d.symbolInfo}
        decimals={d.decimals}
        pro={pro}
        onSelectSymbol={handleSelectSymbol}
      />
      <Modal open={railOpen} onClose={() => setRailOpen(false)} title="Market analysis" subtitle="Confluence, levels, patterns and multi-timeframe reads." size="md">
        <div className="rail-modal">
          <RightRail
            analysis={d.analysis}
            multi={d.multi}
            symbolInfo={d.symbolInfo}
            decimals={d.decimals}
            lastPrice={d.lastPrice}
            dayChange={d.dayChange}
            dayHigh={d.dayHigh}
            dayLow={d.dayLow}
            onAddAlert={a => { handleAddAlert(a); setRailOpen(false); }}
            onSelectTf={id => { handleSelectTf(id); setRailOpen(false); }}
          />
        </div>
      </Modal>
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        theme={d.theme}
        onTheme={d.setTheme}
        layout={d.layout}
        onLayout={d.setLayout}
        chartType={d.chartType}
        onChartType={d.setChartType}
        onClearDrawings={d.clearDrawings}
        onResetIndicators={d.resetIndicators}
        onClearAlerts={d.clearAlerts}
        onResetWorkspace={handleResetWorkspace}
        status={d.status}
        symbolInfo={d.symbolInfo}
      />
      <QuantWidget quant={quant} broker={broker} symbolInfo={d.symbolInfo} />
      <Toast toast={d.toast} />
    </div>
  );
}
