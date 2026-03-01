from fastapi import APIRouter

from app.api.v1 import alerts, stocks, watchlist

router = APIRouter()
router.include_router(stocks.router)
router.include_router(watchlist.router)
router.include_router(alerts.router)
