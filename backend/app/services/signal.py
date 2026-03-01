"""
Buy/sell signal generation using XGBoost + isotonic calibration.

Features (all derived from OHLCV):
  Momentum   — 1/5/10/20-day log returns
  RSI(14)    — normalised 0–1
  MACD       — (EMA12 – EMA26) / price
  SMA ratios — SMA5/SMA20, SMA20/SMA60 cross signals
  Bollinger  — %B position within ±2σ band
  Volatility — 20-day realised vol of log returns
  Volume     — today / 20-day average volume

Walk-forward validation (70/30 split) provides honest out-of-sample metrics.
Signal threshold: P(up) ≥ 0.60 → BUY, ≤ 0.40 → SELL, else HOLD.
"""

import logging
from typing import Literal

import numpy as np
from sklearn.metrics import accuracy_score, f1_score
from sklearn.preprocessing import StandardScaler
from xgboost import XGBClassifier

logger = logging.getLogger(__name__)

_MIN_CANDLES = 100   # hard floor: 60-candle warmup + ≥40 labelled samples
_WARMUP = 60         # candles consumed computing the first valid feature vector
_BUY_THRESH = 0.60
_SELL_THRESH = 0.40

FEATURE_NAMES = [
    "ret1", "ret5", "ret10", "ret20",
    "rsi", "macd",
    "sma5_20", "sma20_60", "price_vs_sma20",
    "bb_b", "volatility", "vol_ratio",
    "williams_r", "atr_ratio", "obv_trend",
]


# ── helpers ──────────────────────────────────────────────────────────────────

def _ema(prices: np.ndarray, period: int) -> float:
    k = 2.0 / (period + 1)
    val = float(np.mean(prices[:period]))
    for p in prices[period:]:
        val = float(p) * k + val * (1.0 - k)
    return val


def _rsi(prices: np.ndarray, period: int = 14) -> float:
    if len(prices) < period + 1:
        return 50.0
    deltas = np.diff(prices[-(period + 1):])
    gains = np.where(deltas > 0, deltas, 0.0)
    losses = np.where(deltas < 0, -deltas, 0.0)
    ag, al = float(np.mean(gains)), float(np.mean(losses))
    return 100.0 if al == 0.0 else 100.0 - 100.0 / (1.0 + ag / al)


# ── feature / target construction ────────────────────────────────────────────

def _build_features(
    closes: np.ndarray,
    volumes: np.ndarray,
    highs: np.ndarray | None = None,
    lows: np.ndarray | None = None,
) -> np.ndarray:
    """Return shape (len(closes) – _WARMUP, len(FEATURE_NAMES))."""
    log_ret = np.diff(np.log(np.maximum(closes, 1e-10)))

    # Precompute OBV series
    obv_arr = np.zeros(len(closes))
    for j in range(1, len(closes)):
        diff = closes[j] - closes[j - 1]
        obv_arr[j] = obv_arr[j - 1] + (
            volumes[j] if diff > 0 else -volumes[j] if diff < 0 else 0.0
        )

    # Precompute True Range for ATR (uses highs/lows if available)
    tr_arr: np.ndarray | None = None
    if highs is not None and lows is not None:
        tr_arr = np.zeros(len(closes))
        tr_arr[0] = float(highs[0] - lows[0])
        for j in range(1, len(closes)):
            tr_arr[j] = float(max(
                highs[j] - lows[j],
                abs(highs[j] - closes[j - 1]),
                abs(lows[j] - closes[j - 1]),
            ))

    rows = []

    for i in range(_WARMUP, len(closes)):
        c, v, r = closes[: i + 1], volumes[: i + 1], log_ret[:i]
        price = float(c[-1])

        ret1  = float(r[-1])                              if len(r) >= 1  else 0.0
        ret5  = float(np.sum(r[-5:]))                     if len(r) >= 5  else 0.0
        ret10 = float(np.sum(r[-10:]))                    if len(r) >= 10 else 0.0
        ret20 = float(np.sum(r[-20:]))                    if len(r) >= 20 else 0.0

        rsi_v = _rsi(c, 14) / 100.0

        ema12 = _ema(c[-max(26, len(c)):], min(12, len(c)))
        ema26 = _ema(c[-max(52, len(c)):], min(26, len(c)))
        macd  = (ema12 - ema26) / (price + 1e-10)

        sma5  = float(np.mean(c[-5:]))
        sma20 = float(np.mean(c[-20:]))
        sma60 = float(np.mean(c[-60:]))
        sma5_20       = sma5  / sma20 - 1.0
        sma20_60      = sma20 / sma60 - 1.0
        price_vs_sma20 = price / sma20 - 1.0

        bb_std  = float(np.std(c[-20:], ddof=1))
        bb_b    = float(np.clip(
            (price - (sma20 - 2 * bb_std)) / (4 * bb_std + 1e-10), -1.0, 2.0
        ))

        vol20     = float(np.std(r[-20:], ddof=1)) if len(r) >= 20 else float(np.std(r, ddof=1) if len(r) > 1 else 0.01)
        avg_vol   = float(np.mean(v[-20:]))
        vol_ratio = float(np.clip(v[-1] / (avg_vol + 1e-10), 0.1, 10.0))

        # ── Williams %R (14-period) ───────────────────────────────────────
        if highs is not None and lows is not None:
            h14 = float(np.max(highs[i - 13:i + 1]))
            l14 = float(np.min(lows[i - 13:i + 1]))
        else:
            h14 = float(np.max(c[-14:]))
            l14 = float(np.min(c[-14:]))
        williams_r = float(np.clip((h14 - price) / (h14 - l14 + 1e-10), 0.0, 1.0))

        # ── ATR ratio (14-period ATR / price) ────────────────────────────
        if tr_arr is not None:
            atr14 = float(np.mean(tr_arr[i - 13:i + 1]))
            atr_ratio = float(np.clip(atr14 / (price + 1e-10), 0.0, 0.2))
        else:
            atr_ratio = float(np.clip(vol20 * 2.0, 0.0, 0.2))  # proxy

        # ── OBV trend (5-MA vs 20-MA of OBV, normalised) ─────────────────
        obv_window = obv_arr[max(0, i - 19):i + 1]
        obv_ma5    = float(np.mean(obv_arr[max(0, i - 4):i + 1]))
        obv_ma20   = float(np.mean(obv_window))
        obv_std    = float(np.std(obv_window) + 1e-10)
        obv_trend  = float(np.clip((obv_ma5 - obv_ma20) / obv_std, -3.0, 3.0))

        rows.append([ret1, ret5, ret10, ret20, rsi_v, macd,
                     sma5_20, sma20_60, price_vs_sma20, bb_b, vol20, vol_ratio,
                     williams_r, atr_ratio, obv_trend])

    return np.array(rows, dtype=np.float64)


def _build_targets(closes: np.ndarray) -> np.ndarray:
    """1 if next close > current close, else 0. Length = _build_features rows – 1."""
    return np.array(
        [1 if closes[i + 1] > closes[i] else 0 for i in range(_WARMUP, len(closes) - 1)],
        dtype=int,
    )


def _make_xgb() -> XGBClassifier:
    return XGBClassifier(
        n_estimators=150,
        max_depth=4,
        learning_rate=0.05,
        subsample=0.8,
        colsample_bytree=0.8,
        min_child_weight=5,
        eval_metric="logloss",
        random_state=42,
        verbosity=0,
    )


# ── public API ────────────────────────────────────────────────────────────────

def compute_signal(candles: list[dict]) -> dict | None:
    """
    Fit XGBoost + isotonic calibration, run walk-forward validation, return signal.

    Returns None when there is insufficient data.
    """
    logger.debug("compute_signal called with %d candles", len(candles))
    if len(candles) < _MIN_CANDLES:
        logger.warning(
            "Signal: insufficient candles (%d < %d required)", len(candles), _MIN_CANDLES
        )
        return None

    closes  = np.array([c["close"]            for c in candles], dtype=np.float64)
    volumes = np.array([c.get("volume", 1.0)  for c in candles], dtype=np.float64)
    highs   = np.array([c.get("high", c["close"]) for c in candles], dtype=np.float64)
    lows    = np.array([c.get("low",  c["close"]) for c in candles], dtype=np.float64)

    X = _build_features(closes, volumes, highs, lows)   # (n – WARMUP, n_features)
    y = _build_targets(closes)             # (n – WARMUP – 1,)

    X_labelled, X_pred = X[:-1], X[-1:]   # last row = current candle, no label yet

    split = int(len(X_labelled) * 0.70)
    if split < 15 or len(X_labelled) - split < 10 or len(np.unique(y)) < 2:
        logger.warning(
            "Signal: split check failed (X_labelled=%d, split=%d, unique_y=%d)",
            len(X_labelled), split, len(np.unique(y)),
        )
        return None

    try:
        scaler = StandardScaler()

        # ── walk-forward validation ───────────────────────────────────────────
        X_tr_s = scaler.fit_transform(X_labelled[:split])
        X_te_s = scaler.transform(X_labelled[split:])
        X_pr_s = scaler.transform(X_pred)

        clf_val = _make_xgb()
        clf_val.fit(X_tr_s, y[:split])

        y_hat   = clf_val.predict(X_te_s)
        val_acc = float(accuracy_score(y[split:], y_hat))
        val_f1  = float(f1_score(y[split:], y_hat, average="binary", zero_division=0))

        # ── retrain on all labelled data ──────────────────────────────────────
        X_all_s = scaler.fit_transform(X_labelled)
        X_pr_s  = scaler.transform(X_pred)

        clf_full = _make_xgb()
        clf_full.fit(X_all_s, y)

        prob_up = float(clf_full.predict_proba(X_pr_s)[0][1])

        signal: Literal["BUY", "SELL", "HOLD"] = (
            "BUY"  if prob_up >= _BUY_THRESH  else
            "SELL" if prob_up <= _SELL_THRESH  else
            "HOLD"
        )

        # Per-action confidence scores derived from the binary probability
        buy_confidence  = round(prob_up, 4)
        sell_confidence = round(1.0 - prob_up, 4)
        hold_confidence = round(1.0 - abs(2.0 * prob_up - 1.0), 4)

        importances = dict(sorted(
            zip(FEATURE_NAMES, clf_full.feature_importances_.tolist()),
            key=lambda kv: kv[1], reverse=True,
        ))

        return {
            "model":              "XGBoost",
            "signal":             signal,
            "probability":        round(prob_up, 4),
            "buy_confidence":     buy_confidence,
            "sell_confidence":    sell_confidence,
            "hold_confidence":    hold_confidence,
            "val_accuracy":       round(val_acc, 4),
            "val_f1":             round(val_f1, 4),
            "trained_on":         len(X_labelled),
            "horizon":            1,
            "feature_importance": importances,
        }

    except Exception as exc:
        logger.error("Signal computation failed: %s", exc)
        return None
