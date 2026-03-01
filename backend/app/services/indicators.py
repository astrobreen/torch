import numpy as np


def _prices_array(candles: list[dict]) -> np.ndarray:
    return np.array([c["close"] for c in candles], dtype=np.float64)


def _timestamps(candles: list[dict]) -> list[int]:
    return [c["time"] for c in candles]


def sma(prices: np.ndarray, period: int) -> list[float | None]:
    result: list[float | None] = [None] * (period - 1)
    for i in range(period - 1, len(prices)):
        result.append(float(np.mean(prices[i - period + 1 : i + 1])))
    return result


def ema(prices: np.ndarray, period: int) -> list[float | None]:
    if len(prices) < period:
        return [None] * len(prices)
    k = 2.0 / (period + 1)
    result: list[float | None] = [None] * (period - 1)
    ema_val = float(np.mean(prices[:period]))
    result.append(ema_val)
    for price in prices[period:]:
        ema_val = float(price) * k + ema_val * (1 - k)
        result.append(ema_val)
    return result


def rsi(prices: np.ndarray, period: int = 14) -> list[float | None]:
    if len(prices) < period + 1:
        return [None] * len(prices)
    result: list[float | None] = [None] * period
    deltas = np.diff(prices)
    gains = np.where(deltas > 0, deltas, 0.0)
    losses = np.where(deltas < 0, -deltas, 0.0)

    avg_gain = float(np.mean(gains[:period]))
    avg_loss = float(np.mean(losses[:period]))

    def _rsi_from(ag: float, al: float) -> float:
        if al == 0:
            return 100.0
        rs = ag / al
        return 100.0 - 100.0 / (1.0 + rs)

    result.append(_rsi_from(avg_gain, avg_loss))

    for i in range(period, len(deltas)):
        avg_gain = (avg_gain * (period - 1) + gains[i]) / period
        avg_loss = (avg_loss * (period - 1) + losses[i]) / period
        result.append(_rsi_from(avg_gain, avg_loss))

    return result


def macd(
    prices: np.ndarray,
    fast: int = 12,
    slow: int = 26,
    signal_period: int = 9,
) -> dict:
    n = len(prices)
    fast_ema = ema(prices, fast)
    slow_ema = ema(prices, slow)

    # MACD line = EMA(fast) - EMA(slow)
    macd_line: list[float | None] = [
        (f - s) if f is not None and s is not None else None
        for f, s in zip(fast_ema, slow_ema)
    ]

    # Signal = EMA(signal_period) of the MACD line
    first_valid = next((i for i, v in enumerate(macd_line) if v is not None), None)
    signal_line: list[float | None] = [None] * n
    if first_valid is not None:
        valid_macd = [v for v in macd_line if v is not None]
        if len(valid_macd) >= signal_period:
            signal_vals = ema(np.array(valid_macd, dtype=np.float64), signal_period)
            valid_idx = 0
            for i in range(n):
                if macd_line[i] is not None:
                    signal_line[i] = signal_vals[valid_idx]
                    valid_idx += 1

    # Histogram = MACD - Signal
    histogram: list[float | None] = [
        (m - s) if m is not None and s is not None else None
        for m, s in zip(macd_line, signal_line)
    ]

    return {"macd_line": macd_line, "signal_line": signal_line, "histogram": histogram}


def bollinger_bands(prices: np.ndarray, period: int = 20, std_dev: float = 2.0) -> dict:
    n = len(prices)
    upper: list[float | None] = []
    middle: list[float | None] = []
    lower: list[float | None] = []

    for i in range(n):
        if i < period - 1:
            upper.append(None)
            middle.append(None)
            lower.append(None)
        else:
            window = prices[i - period + 1 : i + 1]
            m = float(np.mean(window))
            s = float(np.std(window, ddof=0))
            middle.append(m)
            upper.append(m + std_dev * s)
            lower.append(m - std_dev * s)

    return {"upper": upper, "middle": middle, "lower": lower}


def compute_indicators(
    candles: list[dict],
    sma_periods: list[int] | None = None,
    ema_periods: list[int] | None = None,
    rsi_period: int | None = 14,
) -> dict:
    sma_periods = sma_periods or [20, 60]
    ema_periods = ema_periods or [12, 26]
    prices = _prices_array(candles)
    timestamps = _timestamps(candles)

    result: dict = {
        "timestamps": timestamps,
        "sma": {},
        "ema": {},
        "rsi": None,
        "macd": None,
        "bb": None,
    }

    for p in sma_periods:
        if len(prices) >= p:
            result["sma"][str(p)] = sma(prices, p)

    for p in ema_periods:
        if len(prices) >= p:
            result["ema"][str(p)] = ema(prices, p)

    if rsi_period and len(prices) >= rsi_period + 1:
        result["rsi"] = rsi(prices, rsi_period)

    # MACD needs at least slow + signal - 1 candles
    if len(prices) >= 34:
        result["macd"] = macd(prices)

    # Bollinger Bands (default 20-period)
    if len(prices) >= 20:
        result["bb"] = bollinger_bands(prices)

    return result
