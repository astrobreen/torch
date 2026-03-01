import type {
  AlertCreate,
  AlertOut,
  BidAsk,
  IndicatorResult,
  NewsItem,
  OHLCV,
  PredictionResult,
  Quote,
  SearchResult,
  SignalResult,
  Watchlist,
  WatchlistItem,
  MarketStatus,
} from "../types";

const BASE = "/api/v1";

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail ?? res.statusText);
  }
  return res.json() as Promise<T>;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail ?? res.statusText);
  }
  return res.json() as Promise<T>;
}

async function del(path: string): Promise<void> {
  const res = await fetch(`${BASE}${path}`, { method: "DELETE" });
  if (!res.ok && res.status !== 204) {
    throw new Error(res.statusText);
  }
}

// Stocks
export const searchStocks = (q: string, market?: string) =>
  get<SearchResult[]>(
    `/stocks/search?q=${encodeURIComponent(q)}${market ? `&market=${market}` : ""}`
  );

export const getQuote = (symbol: string, market: string) =>
  get<Quote>(`/stocks/${symbol}/quote?market=${market}`);

export const getBidAsk = (symbol: string, market: string) =>
  get<BidAsk>(`/stocks/${symbol}/bidask?market=${market}`);

// timeframe param is the backend-compatible value (1m, 5m, 15m, 30m, 1h, 1d, 1w)
export const getOHLCV = (
  symbol: string,
  market: string,
  timeframe: string,
  days = 90
) =>
  get<OHLCV[]>(
    `/stocks/${symbol}/ohlcv?market=${market}&timeframe=${timeframe}&days=${days}`
  );

export const getIndicators = (
  symbol: string,
  market: string,
  timeframe = "1d",
  days = 180
) =>
  get<IndicatorResult>(
    `/stocks/${symbol}/indicators?market=${market}&timeframe=${timeframe}&days=${days}`
  );

export const getSignal = (
  symbol: string,
  market: string,
  timeframe = "1d",
  days = 365
) =>
  get<SignalResult>(
    `/stocks/${symbol}/signal?market=${market}&timeframe=${timeframe}&days=${days}`
  );

export const getPredictions = (
  symbol: string,
  market: string,
  timeframe = "1d",
  days = 180,
  horizon = 10
) =>
  get<PredictionResult>(
    `/stocks/${symbol}/predictions?market=${market}&timeframe=${timeframe}&days=${days}&horizon=${horizon}`
  );

export const getMarketStatus = () => get<MarketStatus>("/stocks/market-status");

export const getNews = (symbol: string, market: string, limit = 20, lang = "zh") =>
  get<NewsItem[]>(`/stocks/${symbol}/news?market=${market}&limit=${limit}&lang=${lang}`);

// Watchlists
export const getWatchlists = (userId = "default") =>
  get<Watchlist[]>(`/watchlists/?user_id=${userId}`);

export const createWatchlist = (name: string, userId = "default") =>
  post<Watchlist>("/watchlists/", { name, user_id: userId });

export const deleteWatchlist = (id: string) => del(`/watchlists/${id}`);

export const addToWatchlist = (
  watchlistId: string,
  symbol: string,
  market: string,
  displayName?: string
) =>
  post<WatchlistItem>(`/watchlists/${watchlistId}/items`, {
    symbol,
    market,
    display_name: displayName,
  });

export const removeFromWatchlist = (watchlistId: string, symbol: string) =>
  del(`/watchlists/${watchlistId}/items/${symbol}`);

// Alerts
export const getAlerts = (symbol?: string) =>
  get<AlertOut[]>(`/alerts/${symbol ? `?symbol=${encodeURIComponent(symbol)}` : ""}`);

export const createAlert = (body: AlertCreate) =>
  post<AlertOut>("/alerts/", body);

export const deleteAlert = (id: string) => del(`/alerts/${id}`);
