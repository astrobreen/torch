import uuid
from datetime import datetime

from pydantic import BaseModel, EmailStr, Field

from app.models.alert import AlertType


class AlertCreate(BaseModel):
    symbol: str = Field(min_length=1, max_length=20)
    market: str = Field(min_length=1, max_length=10)
    display_name: str | None = Field(default=None, max_length=100)
    alert_type: AlertType
    threshold: float = Field(gt=0)
    email: EmailStr


class AlertOut(BaseModel):
    id: uuid.UUID
    symbol: str
    market: str
    display_name: str | None
    alert_type: AlertType
    threshold: float
    email: str
    triggered: bool
    triggered_at: datetime | None
    created_at: datetime

    model_config = {"from_attributes": True}


__all__ = ["AlertCreate", "AlertOut", "AlertType"]
