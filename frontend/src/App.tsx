import { useEffect, useMemo, useRef, useState } from "react";
import { AlertPanel } from "./components/AlertPanel";
import { Chart } from "./components/Chart";
import { GuidePanel } from "./components/GuidePanel";
import { IndicatorPanel } from "./components/IndicatorPanel";
import { NewsPanel } from "./components/NewsPanel";
import { PredictionPanel } from "./components/PredictionPanel";
import { SignalPanel } from "./components/SignalPanel";
import { PriceCard } from "./components/PriceCard";
import { StockSearch } from "./components/StockSearch";
import { Watchlist, addItemToActiveWatchlist } from "./components/Watchlist";
import { useWebSocket } from "./hooks/useWebSocket";
import { useStockData, INTERVAL_CONFIG } from "./hooks/useStockData";
import { getMarketStatus, getOHLCV, getWatchlists } from "./services/api";
import { LangContext, makeTFn, type Lang, type TKey } from "./i18n";
import type { CompareEntry, Interval, MarketStatus, OHLCV, SearchResult, WsMessage } from "./types";

const DEFAULT_INDICES = [
  { symbol: "000001", market: "INDEX", label: "SSE",      labelZh: "上证" },
  { symbol: "000300", market: "INDEX", label: "CSI 300",  labelZh: "沪深300" },
  { symbol: "000905", market: "INDEX", label: "CSI 500",  labelZh: "中证500" },
  { symbol: "399001", market: "INDEX", label: "SZSE",     labelZh: "深证" },
  { symbol: "399006", market: "INDEX", label: "ChiNext",  labelZh: "创业板" },
  { symbol: "000688", market: "INDEX", label: "STAR 50",  labelZh: "科创50" },
  { symbol: "HSI",    market: "INDEX", label: "HSI",      labelZh: "恒生" },
  { symbol: "HSCEI",  market: "INDEX", label: "HSCEI",    labelZh: "国企" },
  { symbol: "HSTECH", market: "INDEX", label: "HSTECH",   labelZh: "科技" },
];

const STOCK_INTERVALS: Interval[] = ["1s", "1m", "5m", "15m", "30m", "1h", "1D", "1W", "1M", "1Y", "ALL"];
const INTERVAL_KEY: Record<Interval, TKey> = {
  "1s":  "interval1s",
  "1m":  "interval1m",  "5m":  "interval5m",  "15m": "interval15m",
  "30m": "interval30m", "1h":  "interval1h",
  "1D":  "interval1D",  "1W":  "interval1W",
  "1M":  "interval1M",  "1Y":  "interval1Y",  "ALL": "intervalALL",
};

export default function App() {
  const [selected, setSelected] = useState<{
    symbol: string;
    market: string;
    name?: string;
  } | null>(null);
  const [interval, setIntervalState]          = useState<Interval>("15m");
  const [marketStatus, setMarketStatus]       = useState<MarketStatus | null>(null);
  const [activeWatchlistId, setActiveWatchlistId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen]           = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [lang, setLang]                       = useState<Lang>("en");
  const [indexQuotes, setIndexQuotes]         = useState<
    Record<string, { price?: number; change_pct?: number; is_stale?: boolean }>
  >({});
  const [compareList, setCompareList]         = useState<Array<{ symbol: string; market: string; name?: string }>>([]);
  const [compareData, setCompareData]         = useState<CompareEntry[]>([]);
  const [showCompareSearch, setShowCompareSearch] = useState(false);
  const [candles52w, setCandles52w]           = useState<OHLCV[]>([]);
  const [guideOpen, setGuideOpen]             = useState(false);
  const [activeTab, setActiveTab]             = useState<"analysis" | "news" | "alerts">("analysis");

  const COMPARE_COLORS = useRef(["#3fb950", "#f78166", "#d2a8ff", "#ffa657", "#79c0ff"]);

  const t = useMemo(() => makeTFn(lang), [lang]);
  const langCtx = useMemo(() => ({ lang, t }), [lang, t]);

  const { onMessage, subscribe, connected } = useWebSocket();
  const { quote, bidAsk, candles, indicators, predictions, signal, loading, error } = useStockData(
    selected?.symbol ?? null,
    selected?.market ?? null,
    interval
  );

  useEffect(() => {
    getMarketStatus().then(setMarketStatus).catch(console.error);
    getWatchlists().then((wls) => {
      if (wls.length > 0) setActiveWatchlistId(wls[0].id);
    });
    subscribe(DEFAULT_INDICES.map((i) => i.symbol));
  }, [subscribe]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      getMarketStatus().then(setMarketStatus).catch(console.error);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const idxSyms = new Set(DEFAULT_INDICES.map((i) => i.symbol));
    const unsub = onMessage((msg: WsMessage) => {
      if (msg.type === "quote" && msg.symbol && msg.data) {
        if (idxSyms.has(msg.symbol)) {
          const q = msg.data as { price?: number; change_pct?: number };
          setIndexQuotes((prev) => ({ ...prev, [msg.symbol!]: q }));
        }
      }
      if (msg.type === "market_status" && msg.data) {
        setMarketStatus(msg.data as MarketStatus);
      }
    });
    return unsub;
  }, [onMessage]);

  // Fetch dedicated 1Y daily candles for accurate 52W range (independent of chart interval)
  useEffect(() => {
    if (!selected?.symbol || !selected?.market || selected.market === "INDEX") {
      setCandles52w([]);
      return;
    }
    let cancelled = false;
    getOHLCV(selected.symbol, selected.market, "1d", 365)
      .then(data => { if (!cancelled) setCandles52w(data); })
      .catch(() => { if (!cancelled) setCandles52w([]); });
    return () => { cancelled = true; };
  }, [selected?.symbol, selected?.market]);

  // Fetch OHLCV for comparison symbols whenever list or interval changes
  useEffect(() => {
    if (!compareList.length || !selected) { setCompareData([]); return; }
    let cancelled = false;
    const { timeframe, days } = INTERVAL_CONFIG[interval];
    Promise.all(
      compareList.map(async (c, i) => {
        const data = await getOHLCV(c.symbol, c.market, timeframe, days).catch(() => [] as OHLCV[]);
        return { symbol: c.symbol, color: COMPARE_COLORS.current[i % COMPARE_COLORS.current.length], candles: data };
      })
    ).then(entries => { if (!cancelled) setCompareData(entries); })
     .catch(console.error);
    return () => { cancelled = true; };
  }, [compareList, interval, selected?.symbol]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSelectStock = (sym: string, market: string, name?: string) => {
    setSelected({ symbol: sym, market, name });
    setSidebarOpen(false);
    setCompareList([]);
    setShowCompareSearch(false);
    setActiveTab("analysis");
  };

  const handleSearchSelect = async (result: SearchResult) => {
    handleSelectStock(result.symbol, result.market, result.name);
    if (activeWatchlistId) {
      await addItemToActiveWatchlist(activeWatchlistId, result).catch(() => null);
    }
  };

  const handleCompareSelect = (result: SearchResult) => {
    if (
      result.symbol !== selected?.symbol &&
      !compareList.find(c => c.symbol === result.symbol) &&
      compareList.length < 4
    ) {
      setCompareList(prev => [...prev, { symbol: result.symbol, market: result.market, name: result.name }]);
    }
    setShowCompareSearch(false);
  };

  const availableIntervals = STOCK_INTERVALS;

  const high52w = useMemo(
    () => candles52w.length > 0 ? Math.max(...candles52w.map(c => c.high)) : undefined,
    [candles52w]
  );
  const low52w = useMemo(
    () => candles52w.length > 0 ? Math.min(...candles52w.map(c => c.low)) : undefined,
    [candles52w]
  );

const IndexTicker = ({ compact = false }: { compact?: boolean }) => (
    <>
      {DEFAULT_INDICES.map(({ symbol, label, labelZh }) => {
        const q = indexQuotes[symbol];
        const idxPct = q?.is_stale ? null : (q?.change_pct ?? null);
        const isFlat = idxPct != null && Math.abs(idxPct) < 0.005;
        const isGain = !isFlat && (idxPct ?? 0) > 0;
        const isSelected = selected?.symbol === symbol;
        return (
          <button
            key={symbol}
            onClick={() => handleSelectStock(symbol, "INDEX")}
            className={`flex items-center shrink-0 transition-all ${
              compact ? "gap-1" : "gap-1.5"
            } ${
              isSelected
                ? "border-b border-white/50 pb-px opacity-100"
                : "opacity-50 hover:opacity-100"
            }`}
          >
            <span className="text-muted text-[11px]">{lang === "zh" ? labelZh : label}</span>
            <span className="text-white text-[11px] font-mono tabular-nums">
              {q?.price != null ? q.price.toFixed(2) : "—"}
            </span>
            {idxPct != null && (
              <span className={`text-[11px] font-mono tabular-nums ${isFlat ? "text-muted" : isGain ? "text-gain" : "text-loss"}`}>
                {isFlat ? "" : isGain ? "+" : ""}{idxPct.toFixed(2)}%
              </span>
            )}
          </button>
        );
      })}
    </>
  );

  return (
    <LangContext.Provider value={langCtx}>
      <div className="flex flex-col h-[100dvh] bg-surface overflow-hidden">
        {/* Header */}
        <header className="flex items-center gap-4 px-4 h-11 border-b border-white/[0.06] bg-[#212226] shrink-0 min-w-0">
          {/* Logo — toggles watchlist sidebar on both mobile and desktop */}
          <button
            className="flex items-center gap-2 text-white font-semibold text-sm tracking-tight shrink-0 hover:opacity-80 transition-opacity"
            onClick={() => {
              if (window.innerWidth >= 768) {
                setDesktopSidebarOpen(o => !o);
              } else {
                setSidebarOpen(o => !o);
              }
            }}
            title={desktopSidebarOpen ? "Collapse watchlist" : "Open watchlist"}
          >
            <span className="w-7 h-7 shrink-0 relative">
              <span className="absolute inset-0 rounded-full bg-white/10 blur-md scale-110 pointer-events-none" />
              <img src="/logo.png" alt="炬火"
                   className="relative w-full h-full object-contain"
                   style={{ filter: "drop-shadow(0 0 6px rgba(255,255,255,0.30)) drop-shadow(0 0 4px rgba(0,0,0,0.45))" }} />
            </span>
            {t("appName")}
          </button>

          <StockSearch onSelect={handleSearchSelect} />

          {/* Indices — looping ticker, hidden on mobile */}
          <div className="hidden md:block flex-1 overflow-hidden min-w-0">
            <div
              className="flex items-center"
              style={{ width: "max-content", animation: "ticker-scroll 25s linear infinite" }}
            >
              <div className="flex items-center gap-5 pr-5"><IndexTicker /></div>
              <div className="flex items-center gap-5 pr-5"><IndexTicker /></div>
            </div>
          </div>

          {/* Market status badges + connection dot */}
          <div className="flex items-center gap-3 shrink-0">
            {marketStatus && (
              <>
                <span className={`text-xs px-2 py-0.5 rounded-full ${marketStatus.sse ? "bg-[#3fb950]/10 text-[#3fb950]" : "text-muted"}`}>
                  {marketStatus.sse ? t("aOpen") : t("aClosed")}
                </span>
                <span className={`hidden sm:inline text-xs px-2 py-0.5 rounded-full ${marketStatus.hkex ? "bg-[#3fb950]/10 text-[#3fb950]" : "text-muted"}`}>
                  {marketStatus.hkex ? t("hkOpen") : t("hkClosed")}
                </span>
              </>
            )}
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${connected ? "bg-[#3fb950]" : "bg-[#f85149]"}`}
              title={connected ? "Connected" : "Disconnected"}
            />
          </div>
        </header>

        {/* Mobile indices ticker */}
        <div
          className="md:hidden flex items-center gap-4 px-4 py-2 border-b border-border bg-card/60 overflow-x-auto shrink-0"
          style={{ scrollbarWidth: "none" }}
        >
          <IndexTicker compact />
        </div>

        {/* Body */}
        <div className="flex flex-1 overflow-hidden relative">
          {/* Mobile overlay backdrop */}
          {sidebarOpen && (
            <div
              className="fixed inset-0 bg-black/60 z-30 md:hidden"
              onClick={() => setSidebarOpen(false)}
            />
          )}

          {/* Sidebar */}
          <div className={`
            fixed inset-y-0 left-0 z-40 overflow-hidden shrink-0 flex flex-col
            transition-all duration-200 ease-in-out
            ${sidebarOpen ? "translate-x-0" : "-translate-x-full"}
            md:relative md:z-auto md:translate-x-0
            ${desktopSidebarOpen ? "md:w-56" : "md:w-0"}
          `}>
            <Watchlist
              onSelectStock={handleSelectStock}
              selectedSymbol={selected?.symbol}
              onActiveChange={setActiveWatchlistId}
              className="flex-1 min-h-0"
            />
            <div className="px-4 py-3 border-t border-white/[0.06] bg-card flex items-center justify-between shrink-0">
              <button
                onClick={() => setLang(l => l === "en" ? "zh" : "en")}
                className="text-xs text-muted hover:text-white transition-colors font-mono"
                title="Toggle language"
              >
                {lang === "en" ? "中文" : "EN"}
              </button>
              <button
                onClick={() => setGuideOpen(true)}
                className="text-xs text-muted hover:text-white transition-colors"
              >
                {t("guide")}
              </button>
            </div>
          </div>

          <main className="flex-1 overflow-y-auto p-4 md:p-5 space-y-4">
            {!selected && (
              <div className="flex flex-col items-center justify-center h-full text-muted gap-2">
                <p className="text-base font-medium">{t("tagline")}</p>
                <p className="text-sm">{t("taglineSub")}</p>
              </div>
            )}

            {selected && (
              <>
                {loading && <p className="text-muted text-sm">{t("loading")}</p>}
                {error && (
                  <div className="bg-[#f85149]/8 border border-[#f85149]/20 rounded-lg p-3 text-[#f85149] text-sm">
                    {error}
                  </div>
                )}

                {quote && <PriceCard quote={quote} bidAsk={bidAsk} high52w={high52w} low52w={low52w} />}

                {/* Interval selector + compare controls */}
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="flex items-center gap-0.5 flex-wrap">
                    {availableIntervals.map((iv) => (
                      <button
                        key={iv}
                        onClick={() => setIntervalState(iv)}
                        className={`text-xs px-3 py-1.5 rounded-md transition-colors ${
                          interval === iv
                            ? "bg-white/10 text-white font-medium"
                            : "text-muted hover:text-white"
                        }`}
                      >
                        {t(INTERVAL_KEY[iv])}
                      </button>
                    ))}
                  </div>

                  {/* Comparison chips — only for non-index stocks */}
                  {selected.market !== "INDEX" && (
                    <div className="flex items-center gap-1.5 flex-wrap ml-1">
                      {compareList.map((c, i) => (
                        <span
                          key={c.symbol}
                          className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-mono"
                          style={{
                            backgroundColor: `${COMPARE_COLORS.current[i % COMPARE_COLORS.current.length]}22`,
                            color: COMPARE_COLORS.current[i % COMPARE_COLORS.current.length],
                          }}
                        >
                          {c.symbol}
                          <button
                            onClick={() => setCompareList(prev => prev.filter(x => x.symbol !== c.symbol))}
                            className="opacity-60 hover:opacity-100 leading-none"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                      {compareList.length < 4 && !showCompareSearch && (
                        <button
                          onClick={() => setShowCompareSearch(true)}
                          className="text-xs text-muted hover:text-white px-2 py-0.5 rounded border border-border transition-colors"
                        >
                          + {t("compare")}
                        </button>
                      )}
                      {showCompareSearch && (
                        <div className="w-56">
                          <StockSearch onSelect={handleCompareSelect} />
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {!loading && candles.length === 0 && ["1s","1m","5m","15m","30m","1h","1D","1W"].includes(interval) && (
                  <div className="bg-card border border-border rounded-xl p-6 text-center text-muted text-xs">
                    {lang === "zh"
                      ? "分钟数据仅在交易时段（工作日 09:30–15:00）可用"
                      : "Intraday data is only available during market hours (Mon–Fri 09:30–15:00 CST)"}
                  </div>
                )}

                {candles.length > 0 && (
                  <div className="bg-card border border-border rounded-xl overflow-hidden">
                    <Chart
                      candles={candles}
                      indicators={indicators}
                      predictions={predictions}
                      symbol={selected.symbol}
                      name={lang === "en" ? (quote?.name_en ?? quote?.name) : quote?.name}
                      market={selected.market}
                      interval={interval}
                      compareData={compareData.length > 0 ? compareData : undefined}
                      onIntervalChange={setIntervalState}
                    />
                  </div>
                )}

                {/* Tab bar */}
                <div className="flex gap-1 border-b border-white/[0.06]">
                  {(["analysis", "news", "alerts"] as const).map(tab => (
                    <button key={tab} onClick={() => setActiveTab(tab)}
                      className={`px-4 py-2.5 text-xs font-medium transition-colors
                        ${activeTab === tab ? "text-white border-b border-white -mb-px" : "text-muted hover:text-white"}`}>
                      {tab === "analysis" ? t("indicators") : tab === "news" ? t("news") : t("alerts")}
                    </button>
                  ))}
                </div>

                {/* Tab content */}
                {activeTab === "analysis" && (
                  <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
                    {indicators && <IndicatorPanel indicators={indicators} />}
                    {selected.market !== "INDEX" && <SignalPanel signal={signal} />}
                    {predictions && <PredictionPanel predictions={predictions} />}
                  </div>
                )}
                {activeTab === "news" && (
                  <NewsPanel symbol={selected.symbol} market={selected.market} />
                )}
                {activeTab === "alerts" && (
                  <AlertPanel
                    symbol={selected.symbol}
                    market={selected.market}
                    displayName={selected.name}
                    currentPrice={quote?.price}
                  />
                )}
              </>
            )}
          </main>
        </div>
      </div>

      <GuidePanel open={guideOpen} onClose={() => setGuideOpen(false)} />
    </LangContext.Provider>
  );
}
