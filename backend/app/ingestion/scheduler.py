import asyncio
import logging

from app.ingestion.akshare_client import AKShareClient
from app.services.cache import CacheService
from app.services.market_data import MarketDataService
from app.websocket.manager import manager

logger = logging.getLogger(__name__)


class CacheWarmer:
    """
    Runs once at startup: pre-warms signal + prediction caches for all watchlist
    items so the first click feels instant rather than training a model on-demand.
    """

    # Max concurrent AKShare calls — avoid hammering the data source
    _CONCURRENCY = 2

    def __init__(self, cache: CacheService, client: AKShareClient) -> None:
        self.svc = MarketDataService(cache=cache, client=client)
        self._task: asyncio.Task | None = None

    async def start(self) -> None:
        self._task = asyncio.create_task(self._run(), name="cache-warmer")
        logger.info("CacheWarmer scheduled")

    async def _run(self) -> None:
        from sqlalchemy import select

        from app.database import AsyncSessionLocal
        from app.models.watchlist import Watchlist

        # Brief delay to let DB/Alembic settle after startup
        await asyncio.sleep(3)

        try:
            async with AsyncSessionLocal() as session:
                result = await session.execute(select(Watchlist))
                watchlists = result.scalars().all()
                items: set[tuple[str, str]] = {
                    (item.symbol, item.market)
                    for wl in watchlists
                    for item in wl.items
                }

            if not items:
                logger.info("CacheWarmer: no watchlist items — skipping")
                return

            logger.info("CacheWarmer: warming %d symbol(s)", len(items))
            sem = asyncio.Semaphore(self._CONCURRENCY)

            async def warm(symbol: str, market: str) -> None:
                async with sem:
                    try:
                        await self.svc.get_signal(symbol, market, "1d", 365)
                        await self.svc.get_predictions(symbol, market, "1d", 365, 10)
                        await self.svc.client.get_name_en(symbol, market, cache=self.svc.cache)
                        logger.info("CacheWarmer: warmed %s/%s", symbol, market)
                    except Exception as exc:
                        logger.warning(
                            "CacheWarmer: failed %s/%s — %s", symbol, market, exc
                        )

            await asyncio.gather(*(warm(sym, mkt) for sym, mkt in items))
            logger.info("CacheWarmer: complete")

        except Exception as exc:
            logger.error("CacheWarmer error: %s", exc)


class PricePoller:
    """
    Background task that polls AKShare on a fixed interval and pushes
    price updates to all subscribed WebSocket clients via the connection manager.
    """

    def __init__(self, cache: CacheService, client: AKShareClient) -> None:
        self.cache = cache
        self.client = client
        self._task: asyncio.Task | None = None
        self._running = False

    async def start(self) -> None:
        self._running = True
        self._task = asyncio.create_task(self._loop(), name="price-poller")
        logger.info("PricePoller started")

    async def stop(self) -> None:
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        logger.info("PricePoller stopped")

    async def _loop(self) -> None:
        from app.config import get_settings

        settings = get_settings()
        base_interval = settings.price_poll_interval

        while self._running:
            try:
                await self._tick()
            except Exception as exc:
                logger.error("PricePoller tick error: %s", exc)
            # When all markets are closed, poll far less frequently —
            # prices don't change and hammering Sina risks getting banned.
            status = self.client.market_status()
            any_open = status.get("sse") or status.get("hkex")
            sleep_time = base_interval if any_open else min(base_interval * 10, 30)
            await asyncio.sleep(sleep_time)

    async def _tick(self) -> None:
        symbols = list(manager.subscribed_symbols())
        if not symbols:
            return

        quotes = await self.client.get_realtime_quotes(symbols)
        for sym, quote in quotes.items():
            await self.cache.set_price(sym, quote)
            await manager.broadcast_quote(sym, quote)

        status = self.client.market_status()
        await manager.broadcast_all({"type": "market_status", "data": status})
