import asyncio
import logging

from app.ingestion.akshare_client import AKShareClient
from app.services.cache import CacheService
from app.services.prediction import compute_predictions
from app.services.signal import compute_signal

logger = logging.getLogger(__name__)


class MarketDataService:
    def __init__(self, cache: CacheService, client: AKShareClient) -> None:
        self.cache = cache
        self.client = client

    async def _merge_fundamentals(self, symbol: str, quote: dict) -> dict:
        """Merge PE/PB/market_cap into quote from a long-TTL fundamentals cache."""
        fund = await self.cache.get_fundamentals(symbol)
        if fund is None:
            fund = await asyncio.to_thread(self.client.get_fundamentals_sync, symbol)
            if fund:
                await self.cache.set_fundamentals(symbol, fund)
        if fund:
            for key, val in fund.items():
                if quote.get(key) is None and val is not None:
                    quote[key] = val
        return quote

    async def _enrich_name_en(self, quote: dict, market: str) -> dict:
        """Fetch and attach official English name if not already present."""
        if market == "INDEX":
            return quote
        if quote.get("name_en"):
            return quote
        name_en = await self.client.get_name_en(quote["symbol"], market, cache=self.cache)
        if name_en:
            quote["name_en"] = name_en
        return quote

    async def get_quote(self, symbol: str, market: str) -> dict | None:
        cached = await self.cache.get_price(symbol)
        if cached:
            # Poller caches price data without fundamentals; merge them separately
            if market in ("SSE", "SZSE"):
                cached = await self._merge_fundamentals(symbol, cached)
            cached = await self._enrich_name_en(cached, market)
            return cached
        quotes = await self.client.get_realtime_quotes([symbol], market)
        if symbol not in quotes:
            return None
        quote = quotes[symbol]
        if market in ("SSE", "SZSE"):
            quote = await self._merge_fundamentals(symbol, quote)
        quote = await self._enrich_name_en(quote, market)
        await self.cache.set_price(symbol, quote)
        return quote

    async def get_ohlcv(
        self,
        symbol: str,
        market: str,
        timeframe: str,
        days: int,
    ) -> list[dict]:
        cache_key = f"{timeframe}_{days}"
        cached = await self.cache.get_ohlcv(symbol, cache_key)
        if cached:
            return cached
        data = await self.client.get_historical_ohlcv(symbol, market, timeframe, days)
        if data:
            ttl = 5 if timeframe == "1s" else 60 if timeframe == "1m" else 3600
            await self.cache.set_ohlcv(symbol, cache_key, data, ttl=ttl)
        return data or []

    async def get_bid_ask(self, symbol: str, market: str) -> dict | None:
        cached = await self.cache.get_bid_ask(symbol)
        if cached:
            return cached
        data = await self.client.get_bid_ask(symbol, market)
        if data:
            await self.cache.set_bid_ask(symbol, data)
        return data

    async def search(
        self, query: str, market: str | None = None
    ) -> list[dict]:
        cache_key = f"{query}_{market or 'all'}"
        cached = await self.cache.get_search(cache_key)
        if cached:
            return cached
        results = await self.client.search_stocks(query, market)
        # Enrich all results with English names in parallel (swallows failures)
        async def _add_en(r: dict) -> dict:
            if r.get("market") == "INDEX" or r.get("name_en"):
                return r
            try:
                name_en = await self.client.get_name_en(r["symbol"], r["market"])
                if name_en:
                    r["name_en"] = name_en
            except Exception:
                pass
            return r
        results = list(await asyncio.gather(*(_add_en(r) for r in results)))
        await self.cache.set_search(cache_key, results)
        return results

    async def get_predictions(
        self,
        symbol: str,
        market: str,
        timeframe: str,
        days: int,
        horizon: int,
    ) -> dict | None:
        cache_key = f"{timeframe}_{days}_{horizon}"
        cached = await self.cache.get_prediction(symbol, cache_key)
        if cached:
            return cached
        candles = await self.get_ohlcv(symbol, market, timeframe, days)
        result = await asyncio.to_thread(compute_predictions, candles, timeframe, horizon)
        if result:
            ttl = 300 if timeframe == "1m" else 3600
            await self.cache.set_prediction(symbol, cache_key, result, ttl=ttl)
        return result

    async def get_signal(
        self, symbol: str, market: str, timeframe: str, days: int
    ) -> dict | None:
        cache_key = f"{timeframe}_{days}"
        cached = await self.cache.get_signal(symbol, cache_key)
        if cached:
            return cached
        candles = await self.get_ohlcv(symbol, market, timeframe, days)
        logger.debug("Signal OHLCV for %s [%s/%s]: %d candles", symbol, market, timeframe, len(candles))
        result = await asyncio.to_thread(compute_signal, candles)
        if result:
            ttl = 300 if timeframe == "1m" else 3600
            await self.cache.set_signal(symbol, cache_key, result, ttl=ttl)
        return result

    async def get_market_status(self) -> dict:
        return self.client.market_status()
