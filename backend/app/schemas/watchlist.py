import uuid
from datetime import datetime

from pydantic import BaseModel, Field


class WatchlistCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    user_id: str = Field(default="default", max_length=100)


class WatchlistItemCreate(BaseModel):
    symbol: str = Field(min_length=1, max_length=20)
    market: str = Field(min_length=1, max_length=10)
    display_name: str | None = Field(default=None, max_length=100)


class WatchlistItemOut(BaseModel):
    id: uuid.UUID
    symbol: str
    market: str
    display_name: str | None
    added_at: datetime

    model_config = {"from_attributes": True}


class WatchlistOut(BaseModel):
    id: uuid.UUID
    name: str
    user_id: str
    created_at: datetime
    updated_at: datetime
    items: list[WatchlistItemOut] = Field(default_factory=list)

    model_config = {"from_attributes": True}
