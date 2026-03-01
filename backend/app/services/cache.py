import json
import logging

import redis.asyncio as aioredis

from app.config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()


class CacheService:
    def __init__(self) -> None:
        self._redis: aioredis.Redis | None = None

    async def connect(self) -> None:
        self._redis = aioredis.from_url(
            settings.redis_url,
            encoding="utf-8",
            decode_responses=True,
            socket_connect_timeout=5,
        )
        await self._redis.ping()
        logger.info("Redis connected")

    async def disconnect(self) -> None:
        if self._redis:
            await self._redis.aclose()

    def _r(self) -> aioredis.Redis:
        if self._redis is None:
            raise RuntimeError("Redis not connected")
        return self._redis

    async def set_price(self, symbol: str, data: dict, ttl: int | None = None) -> None:
        await self._r().setex(
            f"price:{symbol}",
            ttl or settings.price_cache_ttl,
            json.dumps(data),
        )

    async def get_price(self, symbol: str) -> dict | None:
        raw = await self._r().get(f"price:{symbol}")
        return json.loads(raw) if raw else None

    async def set_ohlcv(
        self, symbol: str, key: str, data: list[dict], ttl: int | None = None
    ) -> None:
        await self._r().setex(
            f"ohlcv:{symbol}:{key}",
            ttl or settings.ohlcv_cache_ttl,
            json.dumps(data),
        )

    async def get_ohlcv(self, symbol: str, key: str) -> list[dict] | None:
        raw = await self._r().get(f"ohlcv:{symbol}:{key}")
        return json.loads(raw) if raw else None

    async def set_search(self, query: str, data: list[dict], ttl: int | None = None) -> None:
        await self._r().setex(
            f"search:{query.lower()}",
            ttl or settings.search_cache_ttl,
            json.dumps(data),
        )

    async def get_search(self, query: str) -> list[dict] | None:
        raw = await self._r().get(f"search:{query.lower()}")
        return json.loads(raw) if raw else None

    async def set_bid_ask(self, symbol: str, data: dict, ttl: int = 10) -> None:
        await self._r().setex(f"bidask:{symbol}", ttl, json.dumps(data))

    async def get_bid_ask(self, symbol: str) -> dict | None:
        raw = await self._r().get(f"bidask:{symbol}")
        return json.loads(raw) if raw else None

    async def set_signal(self, symbol: str, key: str, data: dict, ttl: int = 3600) -> None:
        await self._r().setex(f"signal:{symbol}:{key}", ttl, json.dumps(data))

    async def get_signal(self, symbol: str, key: str) -> dict | None:
        raw = await self._r().get(f"signal:{symbol}:{key}")
        return json.loads(raw) if raw else None

    async def set_prediction(
        self, symbol: str, key: str, data: dict, ttl: int = 3600
    ) -> None:
        await self._r().setex(
            f"prediction:{symbol}:{key}",
            ttl,
            json.dumps(data),
        )

    async def get_prediction(self, symbol: str, key: str) -> dict | None:
        raw = await self._r().get(f"prediction:{symbol}:{key}")
        return json.loads(raw) if raw else None

    async def set_fundamentals(self, symbol: str, data: dict, ttl: int = 3600) -> None:
        await self._r().setex(f"fundamentals:{symbol}", ttl, json.dumps(data))

    async def get_fundamentals(self, symbol: str) -> dict | None:
        raw = await self._r().get(f"fundamentals:{symbol}")
        return json.loads(raw) if raw else None

    async def set_name_en(self, symbol: str, name: str, ttl: int = 2_592_000) -> None:
        """Cache English name for 30 days (names rarely change)."""
        await self._r().setex(f"name_en:{symbol}", ttl, name)

    async def get_name_en(self, symbol: str) -> str | None:
        return await self._r().get(f"name_en:{symbol}")

    async def ping(self) -> bool:
        try:
            await self._r().ping()
            return True
        except Exception:
            return False


cache_service = CacheService()
