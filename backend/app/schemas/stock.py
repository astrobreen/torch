from pydantic import BaseModel, Field


class Quote(BaseModel):
    symbol: str
    market: str
    name: str | None = None
    name_en: str | None = None
    price: float | None = None
    change: float | None = None
    change_pct: float | None = None
    volume: float | None = None
    amount: float | None = None
    high: float | None = None
    low: float | None = None
    open: float | None = None
    prev_close: float | None = None
    amplitude: float | None = None
    turnover_rate: float | None = None
    pe_ratio: float | None = None
    pb_ratio: float | None = None
    market_cap: float | None = None
    timestamp: str | None = None
    is_stale: bool = False


class BidAsk(BaseModel):
    symbol: str
    bid1: float | None = None
    bid1_vol: float | None = None
    bid2: float | None = None
    bid2_vol: float | None = None
    bid3: float | None = None
    bid3_vol: float | None = None
    bid4: float | None = None
    bid4_vol: float | None = None
    bid5: float | None = None
    bid5_vol: float | None = None
    ask1: float | None = None
    ask1_vol: float | None = None
    ask2: float | None = None
    ask2_vol: float | None = None
    ask3: float | None = None
    ask3_vol: float | None = None
    ask4: float | None = None
    ask4_vol: float | None = None
    ask5: float | None = None
    ask5_vol: float | None = None
    timestamp: str | None = None


class OHLCV(BaseModel):
    time: int = Field(description="Unix timestamp seconds")
    open: float
    high: float
    low: float
    close: float
    volume: float


class MACDResult(BaseModel):
    macd_line: list[float | None]
    signal_line: list[float | None]
    histogram: list[float | None]


class BBResult(BaseModel):
    upper: list[float | None]
    middle: list[float | None]
    lower: list[float | None]


class IndicatorResult(BaseModel):
    symbol: str
    timeframe: str
    sma: dict[str, list[float | None]] = Field(default_factory=dict)
    ema: dict[str, list[float | None]] = Field(default_factory=dict)
    rsi: list[float | None] | None = None
    macd: MACDResult | None = None
    bb: BBResult | None = None
    timestamps: list[int] = Field(default_factory=list)


class SearchResult(BaseModel):
    symbol: str
    name: str
    name_en: str | None = None
    market: str
    exchange: str | None = None


class PredictionPoint(BaseModel):
    time: int = Field(description="Unix timestamp seconds")
    value: float
    lower: float | None = None
    upper: float | None = None


class PredictionResult(BaseModel):
    symbol: str
    timeframe: str
    model: str
    horizon: int
    predictions: list[PredictionPoint]


class SignalResult(BaseModel):
    symbol: str
    timeframe: str
    model: str
    signal: str  # "BUY" | "SELL" | "HOLD"
    probability: float
    buy_confidence: float = 0.0
    sell_confidence: float = 0.0
    hold_confidence: float = 0.0
    val_accuracy: float
    val_f1: float
    trained_on: int
    horizon: int
    feature_importance: dict[str, float] = Field(default_factory=dict)


class MarketStatus(BaseModel):
    sse: bool
    szse: bool
    hkex: bool
    nyse: bool = False
    server_time: str


class NewsItem(BaseModel):
    title: str
    published_at: str
    source: str
    url: str | None = None
