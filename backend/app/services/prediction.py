"""
ETS (Holt's Double Exponential Smoothing) forecasting service.

Model: ETS(A,A,N) — additive error, additive trend, no seasonality.
Confidence intervals widen with horizon using residual std * sqrt(h).
"""

import logging
from datetime import datetime, timedelta, timezone

import numpy as np
from statsmodels.tsa.holtwinters import ExponentialSmoothing

logger = logging.getLogger(__name__)

_MIN_CANDLES = 20
_CI_Z = 1.645  # 90% confidence interval


def _trading_timestamps(last_ts: int, horizon: int) -> list[int]:
    """Next N weekday timestamps after last_ts (daily cadence, UTC midnight)."""
    dt = datetime.fromtimestamp(last_ts, tz=timezone.utc)
    result: list[int] = []
    offset = 0
    while len(result) < horizon:
        offset += 1
        candidate = dt + timedelta(days=offset)
        if candidate.weekday() < 5:  # Mon–Fri
            result.append(int(candidate.timestamp()))
    return result


_INTRADAY_SECS: dict[str, int] = {
    "1s":  1,
    "1m":  60,
    "5m":  5 * 60,
    "15m": 15 * 60,
    "30m": 30 * 60,
    "1h":  60 * 60,
}


def _intraday_timestamps(last_ts: int, horizon: int, step: int) -> list[int]:
    return [last_ts + step * (i + 1) for i in range(horizon)]


def _weekly_timestamps(last_ts: int, horizon: int) -> list[int]:
    """Next N weekly timestamps after last_ts (7-day cadence)."""
    dt = datetime.fromtimestamp(last_ts, tz=timezone.utc)
    return [int((dt + timedelta(weeks=i + 1)).timestamp()) for i in range(horizon)]


def compute_predictions(
    candles: list[dict],
    timeframe: str,
    horizon: int = 10,
) -> dict | None:
    """
    Fit an ETS model on closing prices and forecast `horizon` steps ahead.

    Returns a dict ready to merge into the API response, or None if there is
    insufficient data or the model fails.
    """
    if len(candles) < _MIN_CANDLES:
        return None

    closes = [float(c["close"]) for c in candles]
    last_ts = int(candles[-1]["time"])

    try:
        model = ExponentialSmoothing(
            closes,
            trend="add",
            seasonal=None,
            initialization_method="estimated",
        )
        fit = model.fit(optimized=True)
        forecast = fit.forecast(horizon)

        resid_std = float(np.std(fit.resid, ddof=1))
        h = np.arange(1, horizon + 1)
        lower = (forecast - _CI_Z * resid_std * np.sqrt(h)).tolist()
        upper = (forecast + _CI_Z * resid_std * np.sqrt(h)).tolist()
        forecast_list = forecast.tolist()

        if timeframe in _INTRADAY_SECS:
            timestamps = _intraday_timestamps(last_ts, horizon, _INTRADAY_SECS[timeframe])
        elif timeframe == "1w":
            timestamps = _weekly_timestamps(last_ts, horizon)
        else:
            timestamps = _trading_timestamps(last_ts, horizon)

        predictions = [
            {
                "time": ts,
                "value": round(forecast_list[i], 4),
                "lower": round(lower[i], 4),
                "upper": round(upper[i], 4),
            }
            for i, ts in enumerate(timestamps)
        ]

        return {
            "model": "ETS(A,A,N)",
            "horizon": horizon,
            "predictions": predictions,
        }

    except Exception as exc:
        logger.error("Prediction computation failed: %s", exc)
        return None
