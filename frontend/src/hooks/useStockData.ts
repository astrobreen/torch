import { useEffect, useRef, useState } from "react";
import { getBidAsk, getIndicators, getOHLCV, getPredictions, getQuote, getSignal } from "../services/api";
import type { BidAsk, IndicatorResult, Interval, OHLCV, PredictionResult, Quote, SignalResult, WsMessage } from "../types";
import { useWebSocket } from "./useWebSocket";

interface StockData {
  quote: Quote | null;
  bidAsk: BidAsk | null;
  candles: OHLCV[];
  indicators: IndicatorResult | null;
  predictions: PredictionResult | null;
  signal: SignalResult | null;
  loading: boolean;
  error: string | null;
}

/** Maps Interval → { timeframe sent to backend, days to fetch } */
export const INTERVAL_CONFIG: Record<Interval, { timeframe: string; days: number }> = {
  "1s":  { timeframe: "1s",  days: 1    },
  "1m":  { timeframe: "1m",  days: 5    },
  "5m":  { timeframe: "5m",  days: 15   },
  "15m": { timeframe: "15m", days: 30   },
  "30m": { timeframe: "30m", days: 60   },
  "1h":  { timeframe: "1h",  days: 90   },
  "1D":  { timeframe: "5m",  days: 3    },
  "1W":  { timeframe: "1h",  days: 7    },
  "1M":  { timeframe: "1d",  days: 30   },
  "1Y":  { timeframe: "1d",  days: 365  },
  "ALL": { timeframe: "1w",  days: 7300 },
};

/** Intraday intervals — used to determine timeVisible in Chart */
export const INTRADAY_INTERVALS: Set<Interval> = new Set(["1s", "1m", "5m", "15m", "30m", "1h", "1D", "1W"]);

export function useStockData(
  symbol: string | null,
  market: string | null,
  interval: Interval
): StockData {
  const [quote, setQuote] = useState<Quote | null>(null);
  const [bidAsk, setBidAsk] = useState<BidAsk | null>(null);
  const [candles, setCandles] = useState<OHLCV[]>([]);
  const [indicators, setIndicators] = useState<IndicatorResult | null>(null);
  const [predictions, setPredictions] = useState<PredictionResult | null>(null);
  const [signal, setSignal] = useState<SignalResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { subscribe, unsubscribe, onMessage } = useWebSocket();
  const prevSymbol  = useRef<string | null>(null);
  const intervalRef = useRef<Interval>(interval);
  intervalRef.current = interval;

  useEffect(() => {
    if (prevSymbol.current) unsubscribe([prevSymbol.current]);
    if (symbol) {
      subscribe([symbol]);
      prevSymbol.current = symbol;
    }
    return () => { if (symbol) unsubscribe([symbol]); };
  }, [symbol, subscribe, unsubscribe]);

  useEffect(() => {
    const unsub = onMessage((msg: WsMessage) => {
      if (msg.type === "quote" && msg.symbol === symbol && msg.data) {
        const q = msg.data as Quote;
        // Merge price update into existing quote (preserves fundamentals from initial load)
        setQuote(prev => prev ? { ...prev, ...q } : q);
        // Update chart candles: for 1s interval create a new bar each second; otherwise update last bar
        if (q.price != null) {
          setCandles(prev => {
            if (prev.length === 0) return prev;
            const last = prev[prev.length - 1];
            const qTs = q.timestamp ? Math.floor(new Date(q.timestamp).getTime() / 1000) : null;
            if (intervalRef.current === "1s" && qTs != null && qTs > last.time) {
              // New second boundary → append fresh bar
              return [...prev, { time: qTs, open: q.price!, high: q.price!, low: q.price!, close: q.price!, volume: 0 }];
            }
            // Same time or no timestamp → update last bar in place
            return [...prev.slice(0, -1), {
              ...last,
              close: q.price!,
              high: Math.max(last.high, q.price!),
              low: Math.min(last.low, q.price!),
            }];
          });
        }
      }
    });
    return unsub;
  }, [symbol, onMessage]);

  useEffect(() => {
    if (!symbol || !market) {
      setQuote(null);
      setCandles([]);
      setIndicators(null);
      setPredictions(null);
      setSignal(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setCandles([]);
    setIndicators(null);
    setPredictions(null);
    setSignal(null);

    const { timeframe, days } = INTERVAL_CONFIG[interval];
    // Ensure enough bars for RSI(14) and MACD(26,12,9) warmup regardless of interval
    const indDays = Math.max(20, Math.min(days, 1825));

    // Predictions use the chart's own timeframe so their timestamps land
    // immediately to the right of the last bar on every interval.
    const sigTimeframe = timeframe;
    const sigDays = Math.max(days, 30); // at least 30 days for ETS warmup

    // Signal always uses daily data for best accuracy
    const sigSignalDays = Math.max(Math.min(days, 1825), 365);

    // Phase 1 (fast): fetch quote + candles + bid/ask in parallel so the chart
    // renders as soon as these resolve, without waiting for slow ML endpoints.
    Promise.all([
      getQuote(symbol, market),
      getOHLCV(symbol, market, timeframe, days).catch(() => [] as OHLCV[]),
      market === "SSE" || market === "SZSE"
        ? getBidAsk(symbol, market).catch(() => null)
        : Promise.resolve(null),
    ])
      .then(([q, c, ba]) => {
        if (cancelled) return;
        setQuote(q);
        setCandles(c);
        setBidAsk(ba);
        setLoading(false);

        // Phase 2 (slow): indicators + predictions + ML signal run in background.
        // These do not block the chart from rendering.
        Promise.all([
          getIndicators(symbol, market, timeframe, indDays).catch(() => null),
          getPredictions(symbol, market, sigTimeframe, Math.min(sigDays, 1825)).catch(() => null),
          getSignal(symbol, market, "1d", sigSignalDays).catch(() => null),
        ]).then(([ind, pred, sig]) => {
          if (cancelled) return;
          setIndicators(ind);
          setPredictions(pred);
          setSignal(sig);
        });
      })
      .catch((e: Error) => {
        if (!cancelled) {
          setError(e.message);
          setLoading(false);
        }
      });

    return () => { cancelled = true; };
  }, [symbol, market, interval]);

  return { quote, bidAsk, candles, indicators, predictions, signal, loading, error };
}
