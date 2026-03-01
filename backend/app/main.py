import json
import logging
import uuid
from contextlib import asynccontextmanager
from collections.abc import AsyncGenerator

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1 import stocks as stocks_module
from app.api.v1.router import router as api_router
from app.config import get_settings
from app.ingestion.akshare_client import AKShareClient
from app.ingestion.scheduler import CacheWarmer, PricePoller
from app.services.cache import cache_service
from app.websocket.manager import manager

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)-8s %(name)s — %(message)s",
)
logger = logging.getLogger(__name__)
settings = get_settings()

_client = AKShareClient()
_poller: PricePoller | None = None
_warmer: CacheWarmer | None = None


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    global _poller, _warmer
    # Connect Redis
    await cache_service.connect()
    logger.info("Redis ready")

    # Inject dependencies into stock routes
    stocks_module.init_deps(cache=cache_service, client=_client)

    # Start background price poller
    _poller = PricePoller(cache=cache_service, client=_client)
    await _poller.start()

    # Pre-warm signal/prediction caches for watchlist items
    _warmer = CacheWarmer(cache=cache_service, client=_client)
    await _warmer.start()

    yield

    # Shutdown
    if _poller:
        await _poller.stop()
    await cache_service.disconnect()
    logger.info("Shutdown complete")


app = FastAPI(
    title=settings.app_name,
    version="0.1.0",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(api_router, prefix=settings.api_v1_prefix)


@app.get("/api/health")
async def health() -> dict:
    redis_ok = await cache_service.ping()
    return {
        "status": "ok" if redis_ok else "degraded",
        "redis": redis_ok,
        "market": _client.market_status(),
    }


@app.websocket("/ws/{session_id}")
async def websocket_endpoint(websocket: WebSocket, session_id: str) -> None:
    try:
        uuid.UUID(session_id)
    except ValueError:
        await websocket.close(code=4000)
        return

    await manager.connect(session_id, websocket)
    try:
        while True:
            raw = await websocket.receive_text()
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                await manager.send_error(session_id, "Invalid JSON")
                continue

            action = msg.get("action")
            symbols: list[str] = msg.get("symbols", [])

            if not isinstance(symbols, list):
                await manager.send_error(session_id, "symbols must be a list")
                continue

            if action == "subscribe":
                manager.subscribe(session_id, symbols)
                # Immediately push cached prices so client doesn't wait for first poll
                for sym in symbols:
                    cached = await cache_service.get_price(sym)
                    if cached:
                        await manager.broadcast_quote(sym, cached)
            elif action == "unsubscribe":
                manager.unsubscribe(session_id, symbols)
            else:
                await manager.send_error(session_id, f"Unknown action '{action}'")

    except WebSocketDisconnect:
        manager.disconnect(session_id)
