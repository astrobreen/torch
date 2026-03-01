import asyncio
import logging
from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query

from app.ingestion.akshare_client import AKShareClient
from app.schemas.stock import BidAsk, IndicatorResult, MarketStatus, NewsItem, OHLCV, PredictionResult, Quote, SearchResult, SignalResult
from app.services.cache import CacheService
from app.services.indicators import compute_indicators
from app.services.market_data import MarketDataService

logger = logging.getLogger(__name__)


async def _translate_one(client: httpx.AsyncClient, text: str) -> str:
    """Translate a single Chinese string to English. Returns original on failure."""
    url = "https://translate.googleapis.com/translate_a/single"
    params = {"client": "gtx", "sl": "zh-CN", "tl": "en", "dt": "t", "q": text}
    try:
        r = await client.get(url, params=params, timeout=8.0)
        data = r.json()
        result = "".join(seg[0] for seg in data[0] if seg and seg[0])
        return result.strip() if result.strip() else text
    except Exception as exc:
        logger.debug("Translation failed for %r: %s", text[:40], exc)
        return text


async def _translate_zh_en(texts: list[str]) -> list[str]:
    """
    Translate a list of Chinese strings to English using the Google Translate
    public (no-auth) endpoint.  Translates each item individually (concurrent)
    so separator mangling can never cause a mismatch.  Falls back per-item.
    """
    if not texts:
        return texts
    async with httpx.AsyncClient() as client:
        results = await asyncio.gather(*[_translate_one(client, t) for t in texts])
    return list(results)

router = APIRouter(prefix="/stocks", tags=["stocks"])


def _svc(
    cache: Annotated[CacheService, Depends(lambda: _get_cache())],
    client: Annotated[AKShareClient, Depends(lambda: _get_client())],
) -> MarketDataService:
    return MarketDataService(cache=cache, client=client)


# These are populated at startup via dependency override in main.py
_cache_instance: CacheService | None = None
_client_instance: AKShareClient | None = None


def _get_cache() -> CacheService:
    if _cache_instance is None:
        raise RuntimeError("Cache not initialised")
    return _cache_instance


def _get_client() -> AKShareClient:
    if _client_instance is None:
        raise RuntimeError("AKShare client not initialised")
    return _client_instance


def init_deps(cache: CacheService, client: AKShareClient) -> None:
    global _cache_instance, _client_instance
    _cache_instance = cache
    _client_instance = client


@router.get("/search", response_model=list[SearchResult])
async def search_stocks(
    q: str = Query(min_length=1, max_length=50),
    market: str | None = Query(default=None),
    svc: MarketDataService = Depends(_svc),
) -> list[dict]:
    return await svc.search(q, market)


@router.get("/market-status", response_model=MarketStatus)
async def market_status(
    svc: MarketDataService = Depends(_svc),
) -> dict:
    return await svc.get_market_status()


@router.get("/{symbol}/quote", response_model=Quote)
async def get_quote(
    symbol: str,
    market: str | None = Query(default=None),
    svc: MarketDataService = Depends(_svc),
) -> dict:
    data = await svc.get_quote(symbol, market or "")
    if data is None:
        raise HTTPException(status_code=404, detail=f"Symbol '{symbol}' not found")
    return data


@router.get("/{symbol}/bidask", response_model=BidAsk)
async def get_bid_ask(
    symbol: str,
    market: str = Query(default="SSE"),
    svc: MarketDataService = Depends(_svc),
) -> dict:
    data = await svc.get_bid_ask(symbol, market)
    if data is None:
        raise HTTPException(
            status_code=404,
            detail=f"Bid/ask data not available for '{symbol}' on {market}",
        )
    return data


@router.get("/{symbol}/ohlcv", response_model=list[OHLCV])
async def get_ohlcv(
    symbol: str,
    market: str = Query(default="SSE"),
    timeframe: str = Query(default="1d", pattern="^(1s|1m|5m|15m|30m|1h|1d|1w)$"),
    days: int = Query(default=90, ge=1, le=9999),
    svc: MarketDataService = Depends(_svc),
) -> list[dict]:
    data = await svc.get_ohlcv(symbol, market, timeframe, days)
    if not data:
        raise HTTPException(
            status_code=404, detail=f"OHLCV data not found for '{symbol}'"
        )
    return data


@router.get("/{symbol}/signal", response_model=SignalResult)
async def get_signal(
    symbol: str,
    market: str = Query(default="SSE"),
    timeframe: str = Query(default="1d", pattern="^(1s|1m|5m|15m|30m|1h|1d|1w)$"),
    days: int = Query(default=365, ge=100, le=1825),
    svc: MarketDataService = Depends(_svc),
) -> dict:
    result = await svc.get_signal(symbol, market, timeframe, days)
    if result is None:
        raise HTTPException(
            status_code=422,
            detail=f"Not enough data for signal on '{symbol}' (need ≥ 100 candles)",
        )
    return {"symbol": symbol, "timeframe": timeframe, **result}


@router.get("/{symbol}/predictions", response_model=PredictionResult)
async def get_predictions(
    symbol: str,
    market: str = Query(default="SSE"),
    timeframe: str = Query(default="1d", pattern="^(1s|1m|5m|15m|30m|1h|1d|1w)$"),
    days: int = Query(default=180, ge=30, le=1825),
    horizon: int = Query(default=10, ge=1, le=30),
    svc: MarketDataService = Depends(_svc),
) -> dict:
    result = await svc.get_predictions(symbol, market, timeframe, days, horizon)
    if result is None:
        raise HTTPException(
            status_code=422,
            detail=f"Not enough data to predict '{symbol}' (need ≥ 20 candles)",
        )
    return {"symbol": symbol, "timeframe": timeframe, **result}


@router.get("/{symbol}/news", response_model=list[NewsItem])
async def get_news(
    symbol: str,
    market: str = Query(default="SSE"),
    limit: int = Query(default=20, ge=1, le=50),
    lang: str = Query(default="zh", pattern="^(zh|en)$"),
    svc: MarketDataService = Depends(_svc),
) -> list[dict]:
    items = await svc.client.get_news(symbol, market, limit)
    if lang == "en" and items:
        titles, sources = await asyncio.gather(
            _translate_zh_en([item["title"] for item in items]),
            _translate_zh_en([item["source"] for item in items]),
        )
        items = [
            {**item, "title": title, "source": source}
            for item, title, source in zip(items, titles, sources)
        ]
    return items


@router.get("/{symbol}/indicators", response_model=IndicatorResult)
async def get_indicators(
    symbol: str,
    market: str = Query(default="SSE"),
    timeframe: str = Query(default="1d", pattern="^(1s|1m|5m|15m|30m|1h|1d|1w)$"),
    days: int = Query(default=180, ge=1, le=1825),
    sma: str = Query(default="20,60", description="Comma-separated SMA periods"),
    ema_val: str = Query(default="12,26", alias="ema", description="Comma-separated EMA periods"),
    rsi_period: int = Query(default=14, ge=5, le=50),
    svc: MarketDataService = Depends(_svc),
) -> dict:
    candles = await svc.get_ohlcv(symbol, market, timeframe, days)
    if not candles:
        raise HTTPException(
            status_code=404, detail=f"No data for '{symbol}'"
        )

    def _parse_periods(s: str) -> list[int]:
        return [int(x.strip()) for x in s.split(",") if x.strip().isdigit()]

    result = compute_indicators(
        candles,
        sma_periods=_parse_periods(sma),
        ema_periods=_parse_periods(ema_val),
        rsi_period=rsi_period,
    )
    return {
        "symbol": symbol,
        "timeframe": timeframe,
        **result,
    }
