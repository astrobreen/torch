import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.watchlist import Watchlist, WatchlistItem
from app.schemas.watchlist import (
    WatchlistCreate,
    WatchlistItemCreate,
    WatchlistItemOut,
    WatchlistOut,
)

router = APIRouter(prefix="/watchlists", tags=["watchlists"])

DB = Annotated[AsyncSession, Depends(get_db)]


@router.get("/", response_model=list[WatchlistOut])
async def list_watchlists(
    user_id: str = "default",
    db: DB = ...,
) -> list[Watchlist]:
    result = await db.execute(
        select(Watchlist).where(Watchlist.user_id == user_id).order_by(Watchlist.created_at)
    )
    return list(result.scalars().all())


@router.post("/", response_model=WatchlistOut, status_code=201)
async def create_watchlist(body: WatchlistCreate, db: DB = ...) -> Watchlist:
    wl = Watchlist(name=body.name, user_id=body.user_id)
    db.add(wl)
    await db.commit()
    await db.refresh(wl)
    return wl


@router.get("/{watchlist_id}", response_model=WatchlistOut)
async def get_watchlist(watchlist_id: uuid.UUID, db: DB = ...) -> Watchlist:
    wl = await db.get(Watchlist, watchlist_id)
    if not wl:
        raise HTTPException(status_code=404, detail="Watchlist not found")
    return wl


@router.delete("/{watchlist_id}", status_code=204)
async def delete_watchlist(watchlist_id: uuid.UUID, db: DB = ...) -> None:
    wl = await db.get(Watchlist, watchlist_id)
    if not wl:
        raise HTTPException(status_code=404, detail="Watchlist not found")
    await db.delete(wl)
    await db.commit()


@router.post("/{watchlist_id}/items", response_model=WatchlistItemOut, status_code=201)
async def add_item(
    watchlist_id: uuid.UUID,
    body: WatchlistItemCreate,
    db: DB = ...,
) -> WatchlistItem:
    wl = await db.get(Watchlist, watchlist_id)
    if not wl:
        raise HTTPException(status_code=404, detail="Watchlist not found")

    result = await db.execute(
        select(WatchlistItem).where(
            WatchlistItem.watchlist_id == watchlist_id,
            WatchlistItem.symbol == body.symbol,
        )
    )
    if result.scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Symbol already in watchlist")

    item = WatchlistItem(
        watchlist_id=watchlist_id,
        symbol=body.symbol,
        market=body.market,
        display_name=body.display_name,
    )
    db.add(item)
    await db.commit()
    await db.refresh(item)
    return item


@router.delete("/{watchlist_id}/items/{symbol}", status_code=204)
async def remove_item(
    watchlist_id: uuid.UUID,
    symbol: str,
    db: DB = ...,
) -> None:
    result = await db.execute(
        select(WatchlistItem).where(
            WatchlistItem.watchlist_id == watchlist_id,
            WatchlistItem.symbol == symbol,
        )
    )
    item = result.scalar_one_or_none()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    await db.delete(item)
    await db.commit()
