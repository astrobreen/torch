import math

import numpy as np
import pytest

from app.services.indicators import compute_indicators, ema, rsi, sma


def _candles(closes: list[float]) -> list[dict]:
    return [
        {"time": i * 86400, "open": c, "high": c, "low": c, "close": c, "volume": 1000.0}
        for i, c in enumerate(closes)
    ]


class TestSMA:
    def test_length_preserved(self):
        prices = np.array([float(i) for i in range(1, 21)])
        result = sma(prices, 5)
        assert len(result) == 20

    def test_leading_nones(self):
        prices = np.array([float(i) for i in range(1, 11)])
        result = sma(prices, 5)
        assert result[:4] == [None] * 4
        assert result[4] is not None

    def test_correct_value(self):
        prices = np.array([1.0, 2.0, 3.0, 4.0, 5.0])
        result = sma(prices, 3)
        assert result[2] == pytest.approx(2.0)
        assert result[4] == pytest.approx(4.0)


class TestEMA:
    def test_length_preserved(self):
        prices = np.array([float(i) for i in range(1, 21)])
        result = ema(prices, 5)
        assert len(result) == 20

    def test_leading_nones(self):
        prices = np.array([float(i) for i in range(1, 11)])
        result = ema(prices, 5)
        assert result[:4] == [None] * 4
        assert result[4] is not None

    def test_first_ema_is_sma(self):
        prices = np.array([1.0, 2.0, 3.0, 4.0, 5.0])
        result = ema(prices, 5)
        assert result[4] == pytest.approx(3.0)  # mean of [1,2,3,4,5]


class TestRSI:
    def test_length_preserved(self):
        prices = np.array([float(i) for i in range(1, 30)])
        result = rsi(prices, 14)
        assert len(result) == 29

    def test_uptrend_high_rsi(self):
        prices = np.array([float(i) for i in range(1, 30)])
        result = rsi(prices, 14)
        valid = [v for v in result if v is not None]
        assert all(v > 70 for v in valid)

    def test_rsi_bounds(self):
        import random
        random.seed(42)
        prices = np.array([random.uniform(100, 200) for _ in range(60)])
        result = rsi(prices, 14)
        for v in result:
            if v is not None:
                assert 0 <= v <= 100


class TestComputeIndicators:
    def test_full_result(self):
        candles = _candles([float(i) for i in range(1, 61)])
        result = compute_indicators(candles, sma_periods=[20], ema_periods=[12], rsi_period=14)
        assert "timestamps" in result
        assert "20" in result["sma"]
        assert "12" in result["ema"]
        assert result["rsi"] is not None
        assert len(result["timestamps"]) == 60
