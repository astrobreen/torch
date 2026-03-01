import {
  CandlestickData,
  ColorType,
  createChart,
  IChartApi,
  ISeriesApi,
  LineData,
  LineStyle,
  LogicalRange,
  PriceScaleMode,
  TickMarkType,
  Time,
} from "lightweight-charts";
import React, { useEffect, useRef, useState } from "react";
import { useLang } from "../i18n";
import type { CompareEntry, IndicatorResult, Interval, OHLCV, PredictionResult } from "../types";

// Auto-zoom constants
const INTERVAL_ORDER: Interval[] = ["1s", "1m", "5m", "15m", "30m", "1h", "1D", "1W", "1M", "1Y", "ALL"];
const ZOOM_FINE_THRESH   = 25;   // switch to finer when < 25 bars visible
const ZOOM_COARSE_THRESH = 500;  // switch to coarser when > 500 bars visible

// Per-interval initial bar window — chosen so each label shows a sensible default range.
const INITIAL_BARS_MAP: Record<Interval, number> = {
  "1s":  120, "1m":  90,  "5m":  80,
  "15m": 100, "30m": 80,  "1h":  60,
  "1D":  48,  "1W":  20,  "1M":  30,
  "1Y":  252, "ALL": 260,
};
// Fraction of visible bars kept as empty space to the right of the last data bar.
// Applied dynamically at first data load so short-interval charts (48 bars) get ~10 bars
// of padding while long-interval charts (252 bars) get ~50, scaling naturally.
const RIGHT_OFFSET_FRAC = 0.2;

const getMainHeight = (w: number) => w < 500 ? 240 : 420;
const getSubHeight  = (w: number) => w < 500 ? 70  : 100;

interface Props {
  candles: OHLCV[];
  indicators?: IndicatorResult | null;
  predictions?: PredictionResult | null;
  symbol?: string;
  name?: string;
  market?: string;
  interval?: Interval;
  compareData?: CompareEntry[];
  onIntervalChange?: (iv: Interval) => void;
}

interface LegendData {
  open: number;
  high: number;
  low: number;
  close: number;
}

type ScaleMode = "normal" | "log" | "pct";
type IndicatorKey = "vol" | "sma" | "ema" | "bb" | "rsi" | "macd";

const ACCENT = "rgba(255,255,255,0.75)";
const CHART_COLORS = {
  background:     "#212226",
  text:           "#71747b",
  grid:           "#2a2b30",
  upColor:        "#f85149",
  downColor:      "#3fb950",
  prediction:     "#e3b341",
  predictionBand: "rgba(227,179,65,0.1)",
  volUp:          "rgba(248,81,73,0.20)",
  volDown:        "rgba(63,185,80,0.20)",
  macdLine:       "rgba(255,255,255,0.75)",
  macdSignal:     "rgba(255,255,255,0.55)",
  macdHistPos:    "rgba(248,81,73,0.55)",
  macdHistNeg:    "rgba(63,185,80,0.55)",
};
const MA_COLORS = [
  "rgba(255,255,255,0.85)",
  "rgba(255,255,255,0.55)",
  "rgba(255,255,255,0.35)",
  "rgba(255,255,255,0.20)",
];
const SCALE_MAP: Record<ScaleMode, PriceScaleMode> = {
  normal: PriceScaleMode.Normal,
  log:    PriceScaleMode.Logarithmic,
  pct:    PriceScaleMode.Percentage,
};

// Show time on the time scale for intraday intervals
const INTRADAY_SET = new Set<Interval>(["1s", "1m", "5m", "15m", "30m", "1h"]);

function toChartTime(ts: number): Time { return ts as Time; }
function cn(...classes: (string | boolean | undefined)[]) { return classes.filter(Boolean).join(" "); }

function makeTickFormatter(lang: string) {
  const locale = lang === "zh" ? "zh-CN" : "en-US";
  const tz = "Asia/Shanghai";
  return (ts: number, type: TickMarkType) => {
    const d = new Date(ts * 1000);
    switch (type) {
      case TickMarkType.Year:
        return d.toLocaleDateString(locale, { timeZone: tz, year: "numeric" });
      case TickMarkType.Month:
        return d.toLocaleDateString(locale, { timeZone: tz, month: "short", year: "2-digit" });
      case TickMarkType.DayOfMonth:
        return d.toLocaleDateString(locale, { timeZone: tz, month: "short", day: "numeric" });
      case TickMarkType.Time:
        return d.toLocaleTimeString(locale, { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false });
      default:
        return d.toLocaleDateString(locale, { timeZone: tz, month: "short", day: "numeric" });
    }
  };
}

const DEFAULT_VISIBLE: Record<IndicatorKey, boolean> = {
  vol: true, sma: false, ema: false, bb: false, rsi: true, macd: true,
};

// Pulsing dot + value label above it — positioned via imperative DOM updates for perf.
// Structure (DOM order): [dot-wrapper][value-span] with flex-col-reverse so text appears on top.
// updateDots writes to el.children[1].textContent for the value.
// transform: translate(-2px, calc(-100% + 2px)) places the dot centre at the price coordinate.
function PulsingMarker({ elRef }: { elRef: React.RefObject<HTMLDivElement> }) {
  return (
    <div
      ref={elRef}
      className="absolute pointer-events-none z-20 flex flex-col-reverse items-start gap-0.5"
      style={{ transform: "translate(-2px, calc(-100% + 2px))" }}
    >
      <span className="relative flex h-1 w-1 shrink-0">
        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-40" />
        <span className="relative inline-flex h-1 w-1 rounded-full bg-white/80" />
      </span>
      <span className="animate-pulse text-[11px] font-mono text-white/70 whitespace-nowrap" />
    </div>
  );
}

export function Chart({ candles, indicators, predictions, symbol, name, market, interval = "1Y", compareData, onIntervalChange }: Props) {
  const { lang, t } = useLang();

  // Keep latest interval + callback in refs to avoid stale closures in subscribers
  const intervalRef           = useRef<Interval>(interval);
  intervalRef.current         = interval;
  const onIntervalChangeRef   = useRef(onIntervalChange);
  onIntervalChangeRef.current = onIntervalChange;

  // Chart refs
  const containerRef    = useRef<HTMLDivElement>(null);
  const chartRef        = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volSeriesRef    = useRef<ISeriesApi<"Histogram"> | null>(null);
  const smaSeriesRefs   = useRef<ISeriesApi<"Line">[]>([]);
  const emaSeriesRefs   = useRef<ISeriesApi<"Line">[]>([]);
  const bbSeriesRefs    = useRef<ISeriesApi<"Line">[]>([]);
  const predSeriesRefs    = useRef<ISeriesApi<"Line">[]>([]);
  const compareSeriesRefs = useRef<ISeriesApi<"Line">[]>([]);
  // Invisible line series on the main chart — used solely for priceToCoordinate()
  // because CandlestickSeries doesn't reliably expose the method via the cast path.
  const mainDotLineRef    = useRef<ISeriesApi<"Line"> | null>(null);

  // Sub-chart refs
  const rsiContainerRef  = useRef<HTMLDivElement>(null);
  const rsiChartRef      = useRef<IChartApi | null>(null);
  const rsiSeriesRef     = useRef<ISeriesApi<"Line"> | null>(null);

  const macdContainerRef = useRef<HTMLDivElement>(null);
  const macdChartRef     = useRef<IChartApi | null>(null);
  const macdLineRef      = useRef<ISeriesApi<"Line"> | null>(null);
  const macdSignalRef    = useRef<ISeriesApi<"Line"> | null>(null);
  const macdHistRef      = useRef<ISeriesApi<"Histogram"> | null>(null);

  // Pulsing-dot overlay elements
  const mainDotElRef = useRef<HTMLDivElement>(null);
  const rsiDotElRef  = useRef<HTMLDivElement>(null);
  const macdDotElRef = useRef<HTMLDivElement>(null);

  // Latest last-bar values — updated by data effects, read by updateDots
  const lastMainBarRef = useRef<{ time: number; close: number } | null>(null);
  const lastRsiBarRef  = useRef<{ time: number; value: number } | null>(null);
  const lastMacdBarRef = useRef<{ time: number; value: number } | null>(null);

  // Ref so the init-effect subscription always calls the latest updateDots
  const updateDotsRef = useRef<() => void>(() => {});

  // Tracks whether we've done the initial range setup for the current chart instance
  const dataLoadedRef    = useRef(false);
  const rightOffsetRef   = useRef(10); // updated at first candle load; read by sub-chart effects

  // State
  const [legend, setLegend]         = useState<LegendData | null>(null);
  const [scaleMode, setScaleMode]   = useState<ScaleMode>("normal");
  const [visible, setVisible]       = useState<Record<IndicatorKey, boolean>>(DEFAULT_VISIBLE);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  // ── Initialize charts ────────────────────────────────────────────────
  useEffect(() => {
    if (!containerRef.current) return;
    dataLoadedRef.current = false; // Reset on every chart creation
    // Hide pulsing dots until data positions them (not in JSX to avoid React override)
    if (mainDotElRef.current) mainDotElRef.current.style.display = "none";
    if (rsiDotElRef.current)  rsiDotElRef.current.style.display  = "none";
    if (macdDotElRef.current) macdDotElRef.current.style.display = "none";

    const timeVisible = INTRADAY_SET.has(interval);
    const initW  = containerRef.current.clientWidth;
    const mainH  = getMainHeight(initW);
    const fmtLocale = (ts: number, opts: Intl.DateTimeFormatOptions) =>
      new Date(ts * 1000).toLocaleString(lang === "zh" ? "zh-CN" : "en-US", { timeZone: "Asia/Shanghai", ...opts });

    const chart = createChart(containerRef.current, {
      layout: { background: { type: ColorType.Solid, color: CHART_COLORS.background }, textColor: CHART_COLORS.text, attributionLogo: false },
      grid: { vertLines: { color: CHART_COLORS.grid }, horzLines: { color: CHART_COLORS.grid } },
      crosshair: { mode: 1 },
      rightPriceScale: { borderColor: CHART_COLORS.grid, minimumWidth: 70 },
      timeScale: { borderColor: CHART_COLORS.grid, timeVisible, secondsVisible: false, rightOffset: 10, tickMarkFormatter: makeTickFormatter(lang) },
      width:  initW,
      height: mainH,
      localization: { timeFormatter: (ts: number) =>
        fmtLocale(ts, { year: "numeric", month: "2-digit", day: "2-digit",
          ...(timeVisible ? { hour: "2-digit", minute: "2-digit" } : {}) }),
      },
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: CHART_COLORS.upColor, downColor: CHART_COLORS.downColor,
      borderUpColor: CHART_COLORS.upColor, borderDownColor: CHART_COLORS.downColor,
      wickUpColor: CHART_COLORS.upColor, wickDownColor: CHART_COLORS.downColor,
      lastValueVisible: false,
    });

    const volSeries = chart.addHistogramSeries({
      priceScaleId: "volume", color: "rgba(255,255,255,0.10)",
      priceLineVisible: false, lastValueVisible: false,
    });
    chart.priceScale("volume").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });

    // Ghost close-price line — visually transparent, right price scale.
    // Exists purely so priceToCoordinate() works for the pulsing dot.
    // visible:false would exclude it from firstValue() tracking in LWC, breaking priceToCoordinate.
    const mainDotLine = chart.addLineSeries({
      color: "rgba(0,0,0,0)",
      // LineWidth type in lightweight-charts is a small union (e.g. 1–3), so 0
      // is not assignable. Use the minimum allowed width but keep it invisible
      // via fully transparent color.
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    chartRef.current        = chart;
    candleSeriesRef.current = candleSeries;
    volSeriesRef.current    = volSeries;
    mainDotLineRef.current  = mainDotLine;

    // Hover legend via crosshair
    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !candleSeriesRef.current) { setLegend(null); return; }
      const bar = param.seriesData.get(candleSeriesRef.current) as CandlestickData<Time> | undefined;
      if (bar) setLegend({ open: bar.open, high: bar.high, low: bar.low, close: bar.close });
    });

    // RSI sub-chart
    const subH = getSubHeight(initW);
    let rsiChart: IChartApi | null = null;
    if (rsiContainerRef.current) {
      rsiChart = createChart(rsiContainerRef.current, {
        layout: { background: { type: ColorType.Solid, color: CHART_COLORS.background }, textColor: CHART_COLORS.text, attributionLogo: false },
        grid: { vertLines: { color: CHART_COLORS.grid }, horzLines: { color: CHART_COLORS.grid } },
        rightPriceScale: { borderColor: CHART_COLORS.grid, scaleMargins: { top: 0.1, bottom: 0.1 }, minimumWidth: 70 },
        timeScale: { borderColor: CHART_COLORS.grid, timeVisible, secondsVisible: false, rightOffset: 10, tickMarkFormatter: makeTickFormatter(lang) },
        handleScroll: false,
        handleScale: false,
        width: rsiContainerRef.current.clientWidth, height: subH,
      });
      const rsiSeries = rsiChart.addLineSeries({ color: ACCENT, lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
      rsiChartRef.current  = rsiChart;
      rsiSeriesRef.current = rsiSeries;
    }

    // MACD sub-chart
    let macdChart: IChartApi | null = null;
    if (macdContainerRef.current) {
      macdChart = createChart(macdContainerRef.current, {
        layout: { background: { type: ColorType.Solid, color: CHART_COLORS.background }, textColor: CHART_COLORS.text, attributionLogo: false },
        grid: { vertLines: { color: CHART_COLORS.grid }, horzLines: { color: CHART_COLORS.grid } },
        rightPriceScale: { borderColor: CHART_COLORS.grid, scaleMargins: { top: 0.1, bottom: 0.1 }, minimumWidth: 70 },
        timeScale: { borderColor: CHART_COLORS.grid, timeVisible, secondsVisible: false, rightOffset: 10, tickMarkFormatter: makeTickFormatter(lang) },
        handleScroll: false,
        handleScale: false,
        width: macdContainerRef.current.clientWidth, height: subH,
      });
      macdLineRef.current   = macdChart.addLineSeries({ color: CHART_COLORS.macdLine, lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
      macdSignalRef.current = macdChart.addLineSeries({ color: CHART_COLORS.macdSignal, lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
      macdHistRef.current   = macdChart.addHistogramSeries({ priceScaleId: "right", priceLineVisible: false, lastValueVisible: false });
      macdChartRef.current  = macdChart;
    }

    // ── One-way range sync: Main → RSI + MACD ───────────────────────────
    // RSI/MACD are locked to the main chart's time axis (handleScroll/Scale disabled).
    // Syncing by timestamp range (not logical index) ensures correct alignment since
    // RSI/MACD data starts later than candles due to indicator warmup.
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
      const timeRange = chart.timeScale().getVisibleRange();
      if (!timeRange) return;
      rsiChart?.timeScale().setVisibleRange(timeRange);
      macdChart?.timeScale().setVisibleRange(timeRange);
      requestAnimationFrame(syncPriceScaleWidths);
    });

    // ── Auto-zoom: switch interval based on visible bar count ────────────
    const chartCreatedAt = Date.now();
    const lastAutoSwitch = { time: 0 };
    chart.timeScale().subscribeVisibleLogicalRangeChange((range: LogicalRange | null) => {
      if (!range || !onIntervalChangeRef.current) return;
      if (Date.now() - chartCreatedAt < 2000) return; // ignore initial fitContent
      const visible = range.to - range.from;
      if (visible <= 0) return;
      const now = Date.now();
      if (now - lastAutoSwitch.time < 3000) return; // 3s cooldown
      const currentIdx = INTERVAL_ORDER.indexOf(intervalRef.current);
      if (visible < ZOOM_FINE_THRESH && currentIdx > 0) {
        lastAutoSwitch.time = now;
        onIntervalChangeRef.current(INTERVAL_ORDER[currentIdx - 1]);
      } else if (visible > ZOOM_COARSE_THRESH && currentIdx < INTERVAL_ORDER.length - 1) {
        lastAutoSwitch.time = now;
        onIntervalChangeRef.current(INTERVAL_ORDER[currentIdx + 1]);
      }
    });

    // ── Dot position: update on every scroll / zoom ──────────────────────
    // rAF ensures LWC has finished computing pixel coordinates before we read them
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
      requestAnimationFrame(() => updateDotsRef.current());
    });

    const ro = new ResizeObserver(() => {
      if (!containerRef.current) return;
      const w  = containerRef.current.clientWidth;
      const mh = getMainHeight(w);
      const sh = getSubHeight(w);
      chart.resize(w, mh);
      if (rsiContainerRef.current && rsiChartRef.current)
        rsiChartRef.current.resize(rsiContainerRef.current.clientWidth, sh);
      if (macdContainerRef.current && macdChartRef.current)
        macdChartRef.current.resize(macdContainerRef.current.clientWidth, sh);
      // Re-sync price scale widths + dot positions after resize
      requestAnimationFrame(() => { requestAnimationFrame(syncPriceScaleWidths); updateDotsRef.current(); });
    });
    if (containerRef.current) ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      chart.remove();
      rsiChartRef.current?.remove();
      macdChartRef.current?.remove();
      chartRef.current = candleSeriesRef.current = volSeriesRef.current = mainDotLineRef.current = null;
      smaSeriesRefs.current = emaSeriesRefs.current = bbSeriesRefs.current = predSeriesRefs.current = compareSeriesRefs.current = [];
      rsiChartRef.current = rsiSeriesRef.current = null;
      macdChartRef.current = macdLineRef.current = macdSignalRef.current = macdHistRef.current = null;
    };
  }, [interval]); // re-create charts only when interval changes

  // ── Update locale formatters in-place when language changes ──────────
  useEffect(() => {
    if (!chartRef.current) return;
    const timeVisible = INTRADAY_SET.has(interval);
    const fmtOptions = {
      timeScale: { tickMarkFormatter: makeTickFormatter(lang) },
      localization: { timeFormatter: (ts: number) =>
        new Date(ts * 1000).toLocaleString(lang === "zh" ? "zh-CN" : "en-US", {
          timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
          ...(timeVisible ? { hour: "2-digit", minute: "2-digit" } : {}),
        }),
      },
    };
    chartRef.current.applyOptions(fmtOptions);
    rsiChartRef.current?.applyOptions(fmtOptions);
    macdChartRef.current?.applyOptions(fmtOptions);
  }, [lang, interval]);

  // ── Apply scale mode ─────────────────────────────────────────────────
  useEffect(() => {
    chartRef.current?.priceScale("right").applyOptions({ mode: SCALE_MAP[scaleMode] });
  }, [scaleMode]);

  // ── Indicator visibility ─────────────────────────────────────────────
  useEffect(() => { volSeriesRef.current?.applyOptions({ visible: visible.vol }); }, [visible.vol]);
  useEffect(() => { smaSeriesRefs.current.forEach(s => s.applyOptions({ visible: visible.sma })); }, [visible.sma]);
  useEffect(() => { emaSeriesRefs.current.forEach(s => s.applyOptions({ visible: visible.ema })); }, [visible.ema]);
  useEffect(() => { bbSeriesRefs.current.forEach(s => s.applyOptions({ visible: visible.bb })); }, [visible.bb]);
  useEffect(() => {
    if (rsiContainerRef.current) rsiContainerRef.current.style.display = visible.rsi ? "" : "none";
  }, [visible.rsi]);
  useEffect(() => {
    if (macdContainerRef.current) macdContainerRef.current.style.display = visible.macd ? "" : "none";
  }, [visible.macd]);

  // ── Pulsing dot: position overlay elements at last data point ────────
  const updateDots = () => {
    const positionDot = (
      el: HTMLDivElement | null,
      chart: IChartApi | null,
      series: ISeriesApi<"Candlestick"> | ISeriesApi<"Line"> | ISeriesApi<"Histogram"> | null,
      time: number,
      price: number,
      decimals: number,
    ) => {
      if (!el || !chart || !series) { if (el) el.style.display = "none"; return; }
      const x = chart.timeScale().timeToCoordinate(time as Time);
      const y = (series as ISeriesApi<"Line">).priceToCoordinate(price);
      if (x == null || y == null) { el.style.display = "none"; return; }
      el.style.left    = `${x}px`;
      el.style.top     = `${y}px`;
      el.style.display = "";
      // Write value into the text span (el.children[1])
      const valueSpan = el.children[1] as HTMLElement | undefined;
      if (valueSpan) valueSpan.textContent = price.toFixed(decimals);
    };

    const lb = lastMainBarRef.current;
    positionDot(mainDotElRef.current, chartRef.current, mainDotLineRef.current,
      lb?.time ?? 0, lb?.close ?? 0, 3);

    const lr = lastRsiBarRef.current;
    positionDot(rsiDotElRef.current, rsiChartRef.current, rsiSeriesRef.current,
      lr?.time ?? 0, lr?.value ?? 0, 2);

    const lm = lastMacdBarRef.current;
    positionDot(macdDotElRef.current, macdChartRef.current, macdLineRef.current,
      lm?.time ?? 0, lm?.value ?? 0, 3);
  };
  // Keep the ref current so the subscription in the init effect always calls
  // the latest closure (which reads the latest lastBarRefs).
  updateDotsRef.current = updateDots;

  // ── Re-apply main chart's visible time range to sub-charts ──────────
  // Must be called after every sub-chart setData() because lightweight-charts
  // resets the view to fitContent() on the first data load, overriding any
  // prior setVisibleRange calls made while the chart was empty.
  // Uses TIME RANGE (timestamps) not logical range (bar indices) so that
  // RSI and MACD — whose series start later due to warmup filtering — still
  // display the same calendar window as the main chart.
  const syncRanges = () => {
    const main = chartRef.current;
    const rsi  = rsiChartRef.current;
    const macd = macdChartRef.current;
    if (!main) return;
    const range = main.timeScale().getVisibleRange();
    if (!range) return;
    rsi?.timeScale().setVisibleRange(range);
    macd?.timeScale().setVisibleRange(range);
  };

  // ── Sync price scale widths so all three x-axes align ────────────────
  // Uses the MAX of all three charts' widths so the narrower sub-charts
  // always match the widest one — regardless of which chart has longer labels.
  // After applying new widths we re-sync ranges: widening the price scale
  // narrows the time axis canvas, which can shift the visible bar window.
  const syncPriceScaleWidths = () => {
    const main = chartRef.current;
    const rsi  = rsiChartRef.current;
    const macd = macdChartRef.current;
    if (!main) return;
    const mainW = main.priceScale("right").width();
    const rsiW  = rsi?.priceScale("right").width()  ?? 0;
    const macdW = macd?.priceScale("right").width() ?? 0;
    const maxW  = Math.max(mainW, rsiW, macdW);
    if (maxW > 0) {
      main.priceScale("right").applyOptions({ minimumWidth: maxW });
      rsi?.priceScale("right").applyOptions({ minimumWidth: maxW });
      macd?.priceScale("right").applyOptions({ minimumWidth: maxW });
      // Re-sync ranges after layout settles at the new width
      requestAnimationFrame(syncRanges);
    }
  };

  useEffect(() => {
    if (!chartRef.current || candles.length === 0) return;
    // setTimeout gives lightweight-charts a full event-loop turn to finalise
    // price-scale label layout before we read + sync widths.
    const id = setTimeout(syncPriceScaleWidths, 150);
    return () => clearTimeout(id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candles, indicators]);

  // ── Candle + Volume data ─────────────────────────────────────────────
  useEffect(() => {
    // When candles clears (new stock selected), reset so next load applies initial range.
    // Without this, switching stocks on the same interval never re-focuses the view.
    if (candles.length === 0) {
      dataLoadedRef.current = false;
      return;
    }
    if (!candleSeriesRef.current) return;
    const candleData: CandlestickData[] = candles.map(c => ({
      time: toChartTime(c.time), open: c.open, high: c.high, low: c.low, close: c.close,
    }));
    try {
      candleSeriesRef.current.setData(candleData);
      if (!dataLoadedRef.current) {
        dataLoadedRef.current = true;
        const initialBars    = INITIAL_BARS_MAP[intervalRef.current] ?? 100;
        const visibleN       = Math.min(initialBars, candles.length);
        const rightOffsetBars = Math.max(5, Math.round(visibleN * RIGHT_OFFSET_FRAC));
        rightOffsetRef.current = rightOffsetBars;   // persisted for sub-charts (created later)
        const startBar    = candles[candles.length - visibleN];
        const lastBar     = candles[candles.length - 1];
        // Average bar duration used for right-padding time
        const avgDur = candles.length > 1
          ? (lastBar.time - candles[0].time) / (candles.length - 1)
          : 60;
        const fromT = startBar.time as Time;
        const toT   = (lastBar.time + avgDur * rightOffsetBars) as Time;
        // Apply proportional right offset to all charts so the padding scales
        // with the number of visible bars rather than being a flat 20 bars.
        chartRef.current?.timeScale().applyOptions({ rightOffset: rightOffsetBars });
        rsiChartRef.current?.timeScale().applyOptions({ rightOffset: rightOffsetBars });
        macdChartRef.current?.timeScale().applyOptions({ rightOffset: rightOffsetBars });
        const chartSnap = chartRef.current;
        const applyRange = () => {
          try { chartSnap?.timeScale().setVisibleRange({ from: fromT, to: toT }); } catch {}
        };
        // Three-shot: synchronous, after microtasks, after syncPriceScaleWidths (150 ms)
        applyRange();
        setTimeout(applyRange, 0);
        setTimeout(applyRange, 200);
      }
      // Sync invisible close-price line used for pulsing dot priceToCoordinate
      if (mainDotLineRef.current) {
        const closeData: LineData[] = candles.map(c => ({ time: toChartTime(c.time), value: c.close }));
        try { mainDotLineRef.current.setData(closeData); } catch {}
      }
      // Live updates: let lightweight-charts auto-scroll if at right edge; otherwise preserve view
      // Store last bar for pulsing dot positioning
      const last = candles[candles.length - 1];
      lastMainBarRef.current = { time: last.time, close: last.close };
      // Double-rAF: first frame applies setVisibleLogicalRange, second frame LWC finalises
      // pixel coordinate mapping — only then are timeToCoordinate/priceToCoordinate accurate.
      requestAnimationFrame(() => requestAnimationFrame(() => updateDotsRef.current()));
    } catch (e) { console.error("Candle setData:", e); }

    if (volSeriesRef.current) {
      const volData = candles.map(c => ({
        time: toChartTime(c.time), value: c.volume,
        color: c.close >= c.open ? CHART_COLORS.volUp : CHART_COLORS.volDown,
      }));
      try { volSeriesRef.current.setData(volData); }
      catch (e) { console.error("Volume setData:", e); }
    }
  }, [candles]);

  // ── Indicator overlays (SMA, EMA, BB) ───────────────────────────────
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !indicators) return;

    [...smaSeriesRefs.current, ...emaSeriesRefs.current, ...bbSeriesRefs.current]
      .forEach(s => chart.removeSeries(s));
    smaSeriesRefs.current = [];
    emaSeriesRefs.current = [];
    bbSeriesRefs.current  = [];

    const ts = indicators.timestamps;
    const toLineData = (vals: (number | null)[]) =>
      vals.map((v, i) => v != null ? { time: toChartTime(ts[i]), value: v } : null)
          .filter((d): d is LineData => d !== null);

    const addLine = (
      vals: (number | null)[],
      color: string,
      title: string,
      lineStyle: LineStyle = LineStyle.Solid,
    ) => {
      const s = chart.addLineSeries({ color, lineWidth: 1, lineStyle, priceLineVisible: false, lastValueVisible: false, title });
      try { s.setData(toLineData(vals)); } catch (e) { console.error(`${title} setData:`, e); }
      return s;
    };

    let colorIdx = 0;
    Object.entries(indicators.sma).forEach(([p, v]) => {
      const s = addLine(v, MA_COLORS[colorIdx++ % MA_COLORS.length], `SMA${p}`);
      s.applyOptions({ visible: visibleRef.current.sma });
      smaSeriesRefs.current.push(s);
    });
    Object.entries(indicators.ema).forEach(([p, v]) => {
      const s = addLine(v, MA_COLORS[colorIdx++ % MA_COLORS.length], `EMA${p}`);
      s.applyOptions({ visible: visibleRef.current.ema });
      emaSeriesRefs.current.push(s);
    });

    if (indicators.bb) {
      const { upper, middle, lower } = indicators.bb;
      const bbColor = "rgba(255,255,255,0.25)";
      const bbMidColor = "rgba(255,255,255,0.45)";
      const uS = addLine(upper, bbColor, "BB Upper", LineStyle.Dashed);
      const mS = addLine(middle, bbMidColor, "BB Mid", LineStyle.Dashed);
      const lS = addLine(lower, bbColor, "BB Lower", LineStyle.Dashed);
      [uS, mS, lS].forEach(s => {
        s.applyOptions({ visible: visibleRef.current.bb, crosshairMarkerVisible: false });
        bbSeriesRefs.current.push(s);
      });
    }

    if (indicators.rsi && rsiSeriesRef.current) {
      const rsiData = toLineData(indicators.rsi);
      try { rsiSeriesRef.current.setData(rsiData); } catch (e) { console.error("RSI setData:", e); }
      // Apply the proportional right offset now that the RSI chart exists
      rsiChartRef.current?.timeScale().applyOptions({ rightOffset: rightOffsetRef.current });
      // Store last RSI value for pulsing dot
      const lastRsi = rsiData[rsiData.length - 1];
      if (lastRsi) lastRsiBarRef.current = { time: lastRsi.time as number, value: lastRsi.value };
      // Re-sync range after data load
      requestAnimationFrame(syncRanges);
      requestAnimationFrame(() => requestAnimationFrame(() => updateDotsRef.current()));
    }
  }, [indicators]);

  // ── MACD data ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!indicators?.macd || !macdChartRef.current) return;
    const { macd_line, signal_line, histogram } = indicators.macd;
    const ts = indicators.timestamps;

    const toLine = (vals: (number | null)[]): LineData[] =>
      vals.map((v, i) => v != null ? { time: toChartTime(ts[i]), value: v } : null)
          .filter((d): d is LineData => d !== null);

    try { macdLineRef.current?.setData(toLine(macd_line)); } catch {}
    try { macdSignalRef.current?.setData(toLine(signal_line)); } catch {}
    if (macdHistRef.current) {
      const histData = histogram
        .map((v, i) => v != null ? {
          time: toChartTime(ts[i]), value: v,
          color: v >= 0 ? CHART_COLORS.macdHistPos : CHART_COLORS.macdHistNeg,
        } : null)
        .filter((d): d is NonNullable<typeof d> => d !== null);
      try { macdHistRef.current.setData(histData); } catch {}
    }
    // Store last MACD line value for pulsing dot
    for (let i = macd_line.length - 1; i >= 0; i--) {
      if (macd_line[i] != null) {
        lastMacdBarRef.current = { time: ts[i], value: macd_line[i]! };
        break;
      }
    }
    // Apply the proportional right offset now that the MACD chart exists
    macdChartRef.current?.timeScale().applyOptions({ rightOffset: rightOffsetRef.current });
    // Re-sync range: setData() resets the sub-chart view to fitContent()
    requestAnimationFrame(syncRanges);
    requestAnimationFrame(() => requestAnimationFrame(() => updateDotsRef.current()));
  }, [indicators]);

  // ── Prediction overlay ───────────────────────────────────────────────
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    predSeriesRefs.current.forEach(s => chart.removeSeries(s));
    predSeriesRefs.current = [];
    if (!predictions?.predictions.length) return;

    const pts = predictions.predictions;
    const last = candles[candles.length - 1];
    const anchor = last ? { time: toChartTime(last.time), value: last.close } : null;

    const makeData = (getValue: (i: number) => number): LineData[] => {
      const data: LineData[] = [];
      if (anchor) data.push(anchor);
      pts.forEach((p, i) => data.push({ time: toChartTime(p.time), value: getValue(i) }));
      return data;
    };

    const bandSeries = (label: string) => chart.addLineSeries({
      color: CHART_COLORS.predictionBand, lineWidth: 1, lineStyle: LineStyle.Dotted,
      priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, title: label,
    });

    const uS = bandSeries(""); const lS = bandSeries("");
    const fS = chart.addLineSeries({
      color: CHART_COLORS.prediction, lineWidth: 2, lineStyle: LineStyle.Dashed,
      priceLineVisible: false, lastValueVisible: false, title: "",
    });

    try { uS.setData(makeData(i => pts[i].upper ?? pts[i].value)); } catch {}
    try { lS.setData(makeData(i => pts[i].lower ?? pts[i].value)); } catch {}
    try { fS.setData(makeData(i => pts[i].value)); } catch {}
    predSeriesRefs.current = [uS, lS, fS];
  }, [predictions, candles]);

  // ── Comparison overlays ──────────────────────────────────────────────
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    compareSeriesRefs.current.forEach(s => { try { chart.removeSeries(s); } catch {} });
    compareSeriesRefs.current = [];
    if (!compareData?.length) return;

    compareData.forEach(({ symbol: sym, color, candles: cmp }) => {
      if (!cmp.length) return;
      const s = chart.addLineSeries({
        color,
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: true,
        title: sym,
        crosshairMarkerRadius: 3,
      });
      const lineData: LineData[] = cmp.map(c => ({ time: toChartTime(c.time), value: c.close }));
      try { s.setData(lineData); } catch (e) { console.error(`Compare ${sym} setData:`, e); }
      compareSeriesRefs.current.push(s);
    });
  }, [compareData]);

  // ── Toolbar helpers ──────────────────────────────────────────────────
  const toggleIndicator = (key: IndicatorKey) =>
    setVisible(prev => ({ ...prev, [key]: !prev[key] }));

  const INDICATOR_LABELS: [IndicatorKey, string][] = [
    ["vol", t("vol")], ["sma", t("sma")], ["ema", t("ema")], ["bb", t("bb")], ["rsi", "RSI"], ["macd", "MACD"],
  ];

  return (
    <div>
      {/* Toolbar */}
      <div
        className="flex items-center gap-3 px-3 py-2 border-b border-border overflow-x-auto"
        style={{ scrollbarWidth: "none" }}
      >
        {/* OHLCV legend */}
        <div className="flex items-center gap-2 text-xs font-mono tabular-nums shrink-0">
          {legend ? (
            <>
              <span className="text-muted">O</span><span className="text-white">{legend.open.toFixed(3)}</span>
              <span className="text-muted">H</span><span className="text-gain">{legend.high.toFixed(3)}</span>
              <span className="text-muted">L</span><span className="text-loss">{legend.low.toFixed(3)}</span>
              <span className="text-muted">C</span>
              <span className={legend.close >= legend.open ? "text-gain" : "text-loss"}>
                {legend.close.toFixed(3)}
              </span>
            </>
          ) : (
            <span className="text-muted text-xs">—</span>
          )}
        </div>

        <div className="flex-1" />

        {/* Controls — always in a single scrollable row */}
        <div className="flex items-center gap-0.5 shrink-0">
          {/* Scale modes */}
          {(["normal", "log", "pct"] as ScaleMode[]).map(mode => (
            <button key={mode} onClick={() => setScaleMode(mode)}
              className={cn("text-xs px-2 py-0.5 rounded transition-colors",
                scaleMode === mode ? "bg-white/10 text-white" : "text-muted hover:text-white"
              )}>
              {mode === "normal" ? t("lin") : mode === "log" ? t("log") : "%"}
            </button>
          ))}
          <div className="w-px h-3 bg-border mx-1" />
          {/* Indicator toggles */}
          {INDICATOR_LABELS.map(([key, label]) => (
            <button key={key} onClick={() => toggleIndicator(key)}
              className={cn("text-xs px-2 py-0.5 rounded transition-colors",
                visible[key] ? "text-white" : "text-muted hover:text-white"
              )}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Main candle chart */}
      <div className="relative">
        <div ref={containerRef} className="w-full" />
        {/* Name + symbol·market stacked top-left */}
        <div className="absolute top-1.5 left-2 flex flex-col pointer-events-none select-none z-10">
          {name && (
            <span className="text-[11px] font-medium text-white/50 leading-tight truncate max-w-[200px]">
              {name}
            </span>
          )}
          <span className="text-[10px] font-mono text-white/20 leading-tight">
            {symbol ?? ""}{market ? ` · ${market}` : ""}
          </span>
        </div>
        {/* Comparison symbol labels */}
        {compareData && compareData.length > 0 && (
          <div className="absolute top-6 right-20 flex gap-1.5 pointer-events-none select-none">
            {compareData.map(c => (
              <span
                key={c.symbol}
                className="text-xs font-mono px-1.5 py-0.5 rounded"
                style={{ backgroundColor: `${c.color}22`, color: c.color }}
              >
                {c.symbol}
              </span>
            ))}
          </div>
        )}
        <PulsingMarker elRef={mainDotElRef} />
      </div>

      {/* RSI sub-chart */}
      <div className="relative w-full border-t border-border">
        <div ref={rsiContainerRef} className="w-full" />
        <span className="absolute top-1.5 left-2 text-[10px] font-mono text-white/20 pointer-events-none select-none z-10">RSI</span>
        <PulsingMarker elRef={rsiDotElRef} />
      </div>

      {/* MACD sub-chart */}
      <div className="relative w-full border-t border-border">
        <div ref={macdContainerRef} className="w-full" />
        <span className="absolute top-1.5 left-2 text-[10px] font-mono text-white/20 pointer-events-none select-none z-10">MACD</span>
        <PulsingMarker elRef={macdDotElRef} />
      </div>
    </div>
  );
}
