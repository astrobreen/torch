from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # App
    app_name: str = "炬火"
    debug: bool = False
    api_v1_prefix: str = "/api/v1"

    # Database
    database_url: str = "postgresql+asyncpg://juhuo:juhuo@localhost:5432/juhuo"

    # Redis
    redis_url: str = "redis://localhost:6379/0"

    # CORS
    allowed_origins: list[str] = [
        "http://localhost:5173",
        "http://localhost:3000",
    ]

    # Polling / cache
    price_poll_interval: int = 3  # seconds; 1 s is too aggressive for Sina's rate limits
    price_cache_ttl: int = 5
    ohlcv_cache_ttl: int = 3600
    search_cache_ttl: int = 300

    # Market timezone
    market_tz: str = "Asia/Shanghai"

    # Email alerts
    smtp_host: str = "smtp.gmail.com"
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    alert_from_email: str = ""

    # Future auth
    secret_key: str = "change-me-in-production-32-chars-min"

    @field_validator("price_poll_interval")
    @classmethod
    def poll_interval_minimum(cls, v: int) -> int:
        if v < 1:
            raise ValueError("price_poll_interval must be >= 1 second")
        return v


@lru_cache
def get_settings() -> Settings:
    return Settings()
