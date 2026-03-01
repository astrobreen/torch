import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.alert import PriceAlert
from app.schemas.alert import AlertCreate, AlertOut

router = APIRouter(prefix="/alerts", tags=["alerts"])

DB = Annotated[AsyncSession, Depends(get_db)]


@router.get("/", response_model=list[AlertOut])
async def list_alerts(
    symbol: str | None = None,
    triggered: bool | None = None,
    db: DB = ...,
) -> list[PriceAlert]:
    q = select(PriceAlert).order_by(PriceAlert.created_at.desc())
    if symbol:
        q = q.where(PriceAlert.symbol == symbol)
    if triggered is not None:
        q = q.where(PriceAlert.triggered == triggered)
    result = await db.execute(q)
    return list(result.scalars().all())


@router.post("/", response_model=AlertOut, status_code=201)
async def create_alert(body: AlertCreate, db: DB = ...) -> PriceAlert:
    alert = PriceAlert(
        symbol=body.symbol,
        market=body.market,
        display_name=body.display_name,
        alert_type=body.alert_type,
        threshold=body.threshold,
        email=body.email,
    )
    db.add(alert)
    await db.commit()
    await db.refresh(alert)
    return alert


@router.delete("/{alert_id}", status_code=204)
async def delete_alert(alert_id: uuid.UUID, db: DB = ...) -> None:
    alert = await db.get(PriceAlert, alert_id)
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")
    await db.delete(alert)
    await db.commit()
