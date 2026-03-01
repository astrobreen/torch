export interface Quote {
  symbol: string;
  market: string;
  name?: string;
  name_en?: string;
  price?: number;
  change?: number;
  change_pct?: number;
  volume?: number;
  amount?: number;
  high?: number;
  low?: number;
  open?: number;
  prev_close?: number;
  amplitude?: number;
  turnover_rate?: number;
  pe_ratio?: number;
  pb_ratio?: number;
  market_cap?: number;
  timestamp?: string;
  is_stale?: boolean;
}

export interface OHLCV {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface BidAsk {
  symbol: string;
  bid1?: number;
  bid1_vol?: number;
  bid2?: number;
  bid2_vol?: number;
  bid3?: number;
  bid3_vol?: number;
  bid4?: number;
  bid4_vol?: number;
  bid5?: number;
  bid5_vol?: number;
  ask1?: number;
  ask1_vol?: number;
  ask2?: number;
  ask2_vol?: number;
  ask3?: number;
  ask3_vol?: number;
  ask4?: number;
  ask4_vol?: number;
  ask5?: number;
  ask5_vol?: number;
  timestamp?: string;
}

export interface MACDResult {
  macd_line: (number | null)[];
  signal_line: (number | null)[];
  histogram: (number | null)[];
}

export interface BBResult {
  upper: (number | null)[];
  middle: (number | null)[];
  lower: (number | null)[];
}

export interface IndicatorResult {
  symbol: string;
  timeframe: string;
  sma: Record<string, (number | null)[]>;
  ema: Record<string, (number | null)[]>;
  rsi?: (number | null)[];
  macd?: MACDResult;
  bb?: BBResult;
  timestamps: number[];
}

export interface SearchResult {
  symbol: string;
  name: string;
  name_en?: string;
  market: string;
  exchange?: string;
}

export interface WatchlistItem {
  id: string;
  symbol: string;
  market: string;
  display_name?: string;
  added_at: string;
}

export interface Watchlist {
  id: string;
  name: string;
  user_id: string;
  created_at: string;
  updated_at: string;
  items: WatchlistItem[];
}

export interface MarketStatus {
  sse: boolean;
  szse: boolean;
  hkex: boolean;
  nyse: boolean;
  server_time: string;
}

export interface WsMessage {
  type: "quote" | "market_status" | "error";
  symbol?: string;
  data?: Quote | MarketStatus;
  message?: string;
}

export interface SignalResult {
  symbol: string;
  timeframe: string;
  model: string;
  signal: "BUY" | "SELL" | "HOLD";
  probability: number;
  buy_confidence: number;
  sell_confidence: number;
  hold_confidence: number;
  val_accuracy: number;
  val_f1: number;
  trained_on: number;
  horizon: number;
  feature_importance: Record<string, number>;
}

export interface PredictionPoint {
  time: number;
  value: number;
  lower?: number;
  upper?: number;
}

export interface PredictionResult {
  symbol: string;
  timeframe: string;
  model: string;
  horizon: number;
  predictions: PredictionPoint[];
}

export interface AlertOut {
  id: string;
  symbol: string;
  market: string;
  display_name?: string;
  alert_type: "above" | "below";
  threshold: number;
  email: string;
  triggered: boolean;
  triggered_at?: string;
  created_at: string;
}

export interface AlertCreate {
  symbol: string;
  market: string;
  display_name?: string;
  alert_type: "above" | "below";
  threshold: number;
  email: string;
}

/**
 * User-facing interval selector.
 * Intraday (1m–1h) specify bar size; others specify a time range with auto bar size.
 */
export type Interval = "1s" | "1m" | "5m" | "15m" | "30m" | "1h" | "1D" | "1W" | "1M" | "1Y" | "ALL";

/** Backend-compatible timeframe values */
export type ApiTimeframe = "1m" | "5m" | "15m" | "30m" | "1h" | "1d" | "1w";

export interface NewsItem {
  title: string;
  published_at: string;
  source: string;
  url?: string;
}

export interface CompareEntry {
  symbol: string;
  color: string;
  candles: OHLCV[];
}
