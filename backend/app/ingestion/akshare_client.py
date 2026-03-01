"""
AKShare ingestion client.

AKShare wraps Eastmoney and Sina Finance data sources.
All AKShare functions are synchronous; we delegate to asyncio.to_thread() throughout.
"""

import asyncio
import logging
import threading
import time as _time
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import akshare as ak
import httpx
import pandas as pd

logger = logging.getLogger(__name__)

MARKET_TZ = ZoneInfo("Asia/Shanghai")

# Known major index codes
INDEX_CODES = {
    "000001",  # 上证综指 (SSE Composite)
    "399001",  # 深证成指 (SZSE Component)
    "000300",  # 沪深300 (CSI 300)
    "000905",  # 中证500
    "399006",  # 创业板指 (ChiNext)
    "000688",  # 科创50 (STAR50)
    "HSI",     # 恒生指数 (Hang Seng)
    "HSCEI",   # 恒生国企指数 (Hang Seng China Enterprises)
    "HSTECH",  # 恒生科技指数 (Hang Seng Tech)
}

# HK market index codes (fetched via stock_hk_index_spot_sina, not Sina hq A-share path)
HK_INDEX_CODES = {"HSI", "HSCEI", "HSTECH"}


def detect_market(symbol: str) -> str:
    """
    Infer market from symbol format.

    SSE:   6-digit starting with 6 or 5 (e.g. 600519, 510300)
    SZSE:  6-digit starting with 0, 1, 2, or 3 (e.g. 000001, 300001)
    HKEX:  5-digit numeric (e.g. 00700, 09988)
    INDEX: known index codes
    """
    if symbol in INDEX_CODES:
        return "INDEX"
    if len(symbol) == 5 and symbol.isdigit():
        return "HKEX"
    if len(symbol) == 6 and symbol.isdigit():
        first = symbol[0]
        if first in ("6", "5"):
            return "SSE"
        if first in ("0", "1", "2", "3"):
            return "SZSE"
    raise ValueError(f"Cannot detect market for symbol '{symbol}'")


def _safe_float(val: object) -> float | None:
    try:
        f = float(val)  # type: ignore[arg-type]
        return None if pd.isna(f) else f
    except (TypeError, ValueError):
        return None


# Full browser headers prevent bot-detection by Sina / Tencent CDN
_UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/124.0.0.0 Safari/537.36"
)
_SINA_HEADERS = {
    "Referer": "https://finance.sina.com.cn",
    "User-Agent": _UA,
    "Accept": "*/*",
    "Accept-Language": "zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7",
    "Accept-Encoding": "gzip, deflate",
    "Connection": "keep-alive",
}
_TENCENT_HEADERS = {
    "Referer": "https://finance.qq.com",
    "User-Agent": _UA,
    "Accept": "*/*",
    "Accept-Language": "zh-CN,zh;q=0.9",
    "Connection": "keep-alive",
}


class AKShareClient:
    # Snapshot TTL: reuse the full-market download for this many seconds
    # rather than re-fetching on every poll tick.
    _SNAPSHOT_TTL: float = 30.0

    def __init__(self) -> None:
        self._snap_lock = threading.Lock()
        self._a_snap: pd.DataFrame | None = None
        self._a_snap_ts: float = 0.0
        self._hk_snap: pd.DataFrame | None = None
        self._hk_snap_ts: float = 0.0
        self._idx_snap: pd.DataFrame | None = None
        self._idx_snap_ts: float = 0.0
        self._hk_idx_snap: pd.DataFrame | None = None
        self._hk_idx_snap_ts: float = 0.0
        # Lightweight name-only caches for search (long TTL — names rarely change)
        self._a_names: pd.DataFrame | None = None
        self._a_names_ts: float = 0.0
        self._hk_names: pd.DataFrame | None = None
        self._hk_names_ts: float = 0.0
        self._fund_names: pd.DataFrame | None = None
        self._fund_names_ts: float = 0.0
        # English name cache: symbol → official English company name (fetched from Yahoo Finance)
        self._en_names: dict[str, str] = {}
        # Persistent HTTP client for Sina hq — keeps TCP connections alive across polls
        # httpx.Client is thread-safe; safe to share across asyncio.to_thread calls.
        self._sina_http = httpx.Client(
            headers=_SINA_HEADERS,
            timeout=5.0,
            follow_redirects=True,
        )
        # Exponential-backoff state for Sina quote endpoint
        self._sina_fail_delay: float = 0.0   # current backoff duration in seconds
        self._sina_fail_until: float = 0.0   # monotonic time until which we skip Sina
        self._sina_last_ok: dict[str, dict] = {}  # last successful quote results

    def _get_a_snap(self) -> pd.DataFrame:
        now = _time.monotonic()
        with self._snap_lock:
            if self._a_snap is None or (now - self._a_snap_ts) > self._SNAPSHOT_TTL:
                self._a_snap = ak.stock_zh_a_spot_em()
                self._a_snap_ts = now
            return self._a_snap

    def _get_hk_snap(self) -> pd.DataFrame:
        now = _time.monotonic()
        with self._snap_lock:
            if self._hk_snap is None or (now - self._hk_snap_ts) > self._SNAPSHOT_TTL:
                self._hk_snap = ak.stock_hk_spot_em()
                self._hk_snap_ts = now
            return self._hk_snap

    def _get_idx_snap(self) -> pd.DataFrame:
        now = _time.monotonic()
        with self._snap_lock:
            if self._idx_snap is None or (now - self._idx_snap_ts) > self._SNAPSHOT_TTL:
                self._idx_snap = ak.stock_zh_index_spot_sina()
                self._idx_snap_ts = now
            return self._idx_snap

    def _get_hk_idx_snap(self) -> pd.DataFrame:
        now = _time.monotonic()
        with self._snap_lock:
            if self._hk_idx_snap is None or (now - self._hk_idx_snap_ts) > self._SNAPSHOT_TTL:
                self._hk_idx_snap = ak.stock_hk_index_spot_sina()
                self._hk_idx_snap_ts = now
            return self._hk_idx_snap

    def _get_a_names(self) -> pd.DataFrame:
        """Lightweight A-share code+name list for search. Cached for 1 hour."""
        now = _time.monotonic()
        with self._snap_lock:
            if self._a_names is None or (now - self._a_names_ts) > 3600:
                df = ak.stock_info_a_code_name()
                # Normalise columns to 代码/名称 for consistent downstream use
                df = df.rename(columns={"code": "代码", "name": "名称"})
                self._a_names = df
                self._a_names_ts = now
            return self._a_names

    def _get_hk_names(self) -> pd.DataFrame:
        """Lightweight HK code+name list for search. Cached for 1 hour."""
        now = _time.monotonic()
        with self._snap_lock:
            if self._hk_names is None or (now - self._hk_names_ts) > 3600:
                df = ak.stock_hk_spot_em()
                self._hk_names = df[["代码", "名称"]].copy()
                self._hk_names_ts = now
            return self._hk_names

    def _get_fund_names(self) -> pd.DataFrame:
        """Lightweight fund/ETF code+name list for search. Cached for 1 hour."""
        now = _time.monotonic()
        with self._snap_lock:
            if self._fund_names is None or (now - self._fund_names_ts) > 3600:
                df = ak.fund_name_em()
                # Normalize column names; keep only 6-digit codes (SSE/SZSE ETFs & funds)
                df = df.rename(columns={"基金代码": "代码", "基金简称": "名称"})
                df = df[df["代码"].str.len() == 6][["代码", "名称"]].reset_index(drop=True)
                self._fund_names = df
                self._fund_names_ts = now
            return self._fund_names

    # ------------------------------------------------------------------ #
    # Real-time quotes                                                     #
    # ------------------------------------------------------------------ #

    async def get_realtime_quotes(
        self, symbols: list[str], hint_market: str | None = None
    ) -> dict[str, dict]:
        if not symbols:
            return {}
        return await asyncio.to_thread(self._fetch_quotes_sync, symbols)

    def _fetch_quotes_sync(self, symbols: list[str]) -> dict[str, dict]:
        """
        Route per-symbol real-time quotes:
        - INDEX codes  → AKShare index snapshot (avoids raw Sina API blocks)
        - HK stocks    → Eastmoney HK snapshot
        - A-shares     → Sina Finance hq API (single HTTP call, <1 s)
        """

        results: dict[str, dict] = {}
        hk_idx_syms = [s for s in symbols if s in HK_INDEX_CODES]
        hk_syms     = [s for s in symbols if self._is_hk(s)]
        # Route A-shares and A-share index codes through the Sina hq API
        sina_syms   = [s for s in symbols if not self._is_hk(s) and s not in HK_INDEX_CODES]

        # --- Sina per-symbol quote (A-shares + indices) ---
        if sina_syms:
            sina_codes: list[str] = []
            code_map: dict[str, str] = {}
            for sym in sina_syms:
                if sym in INDEX_CODES:
                    prefix = "sz" if sym.startswith("3") else "sh"
                elif sym[0] in ("0", "1", "2", "3"):
                    prefix = "sz"
                else:
                    prefix = "sh"
                code = f"{prefix}{sym}"
                sina_codes.append(code)
                code_map[code] = sym

            now_mono = _time.monotonic()
            if now_mono < self._sina_fail_until:
                # In backoff window — serve last-good data if available, else
                # fall back to the Eastmoney snapshot for uncached symbols.
                missing: list[str] = []
                for sym in sina_syms:
                    if sym in self._sina_last_ok:
                        results[sym] = self._sina_last_ok[sym]
                    else:
                        missing.append(sym)
                if missing:
                    results.update(self._fetch_quotes_tencent(missing))
            else:
                try:
                    resp = self._sina_http.get(
                        f"http://hq.sinajs.cn/list={','.join(sina_codes)}",
                    )
                    resp.encoding = "gbk"
                    ts = datetime.now(MARKET_TZ).isoformat()

                    for line in resp.text.splitlines():
                        if not line.startswith("var hq_str_"):
                            continue
                        left, _, right = line.partition("=")
                        sina_code = left.removeprefix("var hq_str_").strip()
                        raw = right.strip().strip(";").strip('"')
                        if not raw:
                            continue
                        fields = raw.split(",")
                        if len(fields) < 10:
                            continue
                        sym = code_map.get(sina_code, "")
                        if not sym:
                            continue
                        try:
                            market = detect_market(sym)
                        except ValueError:
                            continue

                        price = _safe_float(fields[3])
                        prev_close = _safe_float(fields[2])

                        # Sina returns 0.0 for price outside trading hours.
                        # Fall back to prev_close so the watchlist shows last price.
                        is_stale = False
                        if (price is None or price == 0.0) and prev_close:
                            price = prev_close
                            change = 0.0
                            change_pct = 0.0
                            is_stale = True
                        elif price is not None and prev_close:
                            change = price - prev_close
                            change_pct = change / prev_close * 100
                        else:
                            change = change_pct = None

                        results[sym] = {
                            "symbol": sym,
                            "market": market,
                            "name": fields[0],
                            "name_en": self._en_names.get(sym),
                            "price": price,
                            "change": change,
                            "change_pct": change_pct,
                            "volume": _safe_float(fields[8]),
                            "amount": _safe_float(fields[9]),
                            "high": _safe_float(fields[4]),
                            "low": _safe_float(fields[5]),
                            "open": _safe_float(fields[1]),
                            "prev_close": prev_close,
                            "amplitude": None,
                            "turnover_rate": None,
                            "pe_ratio": None,
                            "pb_ratio": None,
                            "timestamp": ts,
                            "is_stale": is_stale,
                        }
                    # Success — reset backoff and update last-good cache
                    self._sina_fail_delay = 0.0
                    self._sina_last_ok.update({s: results[s] for s in sina_syms if s in results})
                except Exception as exc:
                    logger.error("Sina quote fetch failed: %s", exc)
                    # Exponential backoff: 5 → 10 → 20 → 40 → 60 s (cap)
                    self._sina_fail_delay = min(
                        max(self._sina_fail_delay * 2, 5.0), 60.0
                    )
                    self._sina_fail_until = _time.monotonic() + self._sina_fail_delay
                    logger.warning(
                        "Sina backing off for %.0fs after error", self._sina_fail_delay
                    )
                    # Serve stale cache where available; fill gaps via Tencent
                    tc_missing: list[str] = []
                    for sym in sina_syms:
                        if sym in self._sina_last_ok:
                            results[sym] = self._sina_last_ok[sym]
                        else:
                            tc_missing.append(sym)
                    if tc_missing:
                        results.update(self._fetch_quotes_tencent(tc_missing))

        # --- HK stocks: snapshot fallback ---
        if hk_syms:
            results.update(self._fetch_hk_quotes(hk_syms))

        # --- HK indices (HSI, HSCEI, HSTECH) ---
        if hk_idx_syms:
            results.update(self._fetch_hk_index_quotes(hk_idx_syms))

        return results

    def _fetch_quotes_tencent(self, symbols: list[str]) -> dict[str, dict]:
        """
        Real-time quote fallback via Tencent Finance (qt.gtimg.cn).
        Works reliably from outside China. Used when Sina hq is in backoff.

        Field layout (split by "~"):
          [1]  name         [2]  code
          [3]  price        [4]  prev_close    [5]  open
          [6]  volume (手)  [27] change        [28] change_pct (%)
          [29] turnover (万元)  [30] turnover_rate
          [31] high         [32] low
        """
        tc_codes: list[str] = []
        code_map: dict[str, str] = {}
        for sym in symbols:
            if sym in INDEX_CODES:
                prefix = "sz" if sym.startswith("3") else "sh"
            elif sym[0] in ("0", "1", "2", "3"):
                prefix = "sz"
            else:
                prefix = "sh"
            tc_code = f"{prefix}{sym}"
            tc_codes.append(tc_code)
            code_map[tc_code] = sym

        try:
            resp = httpx.get(
                f"https://qt.gtimg.cn/q={','.join(tc_codes)}",
                headers=_TENCENT_HEADERS,
                timeout=5.0,
            )
            resp.encoding = "gbk"
            ts = datetime.now(MARKET_TZ).isoformat()
            out: dict[str, dict] = {}

            for line in resp.text.splitlines():
                line = line.strip()
                if not line or '="' not in line:
                    continue
                key_part = line.split('="', 1)[0].removeprefix("v_")
                content = line.split('="', 1)[1]
                for suffix in ('";', '"'):
                    if content.endswith(suffix):
                        content = content[: -len(suffix)]

                fields = content.split("~")
                if len(fields) < 33:
                    continue

                sym = code_map.get(key_part)
                if not sym:
                    continue
                try:
                    market = detect_market(sym)
                except ValueError:
                    continue

                price = _safe_float(fields[3])
                prev_close = _safe_float(fields[4])

                is_stale = False
                if (price is None or price == 0.0) and prev_close:
                    price = prev_close
                    change: float | None = 0.0
                    change_pct: float | None = 0.0
                    is_stale = True
                elif price is not None and prev_close:
                    change = price - prev_close
                    change_pct = change / prev_close * 100
                else:
                    change = change_pct = None

                # Volume: Tencent reports in 手 (lots of 100 shares)
                vol_lots = _safe_float(fields[6])
                volume = vol_lots * 100 if vol_lots is not None else None

                # Turnover: field [29] in 万元 → yuan
                turnover_wan = _safe_float(fields[29])
                amount = turnover_wan * 10_000 if turnover_wan is not None else None

                out[sym] = {
                    "symbol": sym,
                    "market": market,
                    "name": fields[1] if len(fields) > 1 else sym,
                    "name_en": self._en_names.get(sym),
                    "price": price,
                    "change": change,
                    "change_pct": change_pct,
                    "volume": volume,
                    "amount": amount,
                    "high": _safe_float(fields[31]),
                    "low": _safe_float(fields[32]),
                    "open": _safe_float(fields[5]),
                    "prev_close": prev_close,
                    "amplitude": None,
                    "turnover_rate": _safe_float(fields[30]),
                    "pe_ratio": None,
                    "pb_ratio": None,
                    "timestamp": ts,
                    "is_stale": is_stale,
                }

            logger.debug(
                "Tencent quote fallback: %d/%d symbols resolved", len(out), len(symbols)
            )
            return out
        except Exception as exc:
            logger.error("Tencent quote fallback failed: %s", exc)
            return {}

    def _fetch_a_quotes(self, symbols: list[str]) -> dict[str, dict]:
        """Used only by search (snapshot reuse) — not the hot quote path."""
        try:
            df = self._get_a_snap()
            subset = df[df["代码"].isin(symbols)]
            ts = datetime.now(MARKET_TZ).isoformat()
            out: dict[str, dict] = {}
            for _, row in subset.iterrows():
                sym = str(row["代码"])
                out[sym] = {
                    "symbol": sym,
                    "market": detect_market(sym),
                    "name": str(row.get("名称", "")),
                    "price": _safe_float(row.get("最新价")),
                    "change": _safe_float(row.get("涨跌额")),
                    "change_pct": _safe_float(row.get("涨跌幅")),
                    "volume": _safe_float(row.get("成交量")),
                    "amount": _safe_float(row.get("成交额")),
                    "high": _safe_float(row.get("最高")),
                    "low": _safe_float(row.get("最低")),
                    "open": _safe_float(row.get("今开")),
                    "prev_close": _safe_float(row.get("昨收")),
                    "amplitude": _safe_float(row.get("振幅")),
                    "turnover_rate": _safe_float(row.get("换手率")),
                    "pe_ratio": _safe_float(row.get("市盈率-动态")),
                    "pb_ratio": _safe_float(row.get("市净率")),
                    "timestamp": ts,
                    "is_stale": False,
                }
            return out
        except Exception as exc:
            logger.error("A-share quote fetch failed: %s", exc)
            return {}

    def _fetch_hk_quotes(self, symbols: list[str]) -> dict[str, dict]:
        try:
            df = self._get_hk_snap()
            subset = df[df["代码"].isin(symbols)]
            ts = datetime.now(MARKET_TZ).isoformat()
            out: dict[str, dict] = {}
            for _, row in subset.iterrows():
                sym = str(row["代码"])
                out[sym] = {
                    "symbol": sym,
                    "market": "HKEX",
                    "name": str(row.get("名称", "")),
                    "price": _safe_float(row.get("最新价")),
                    "change": _safe_float(row.get("涨跌额")),
                    "change_pct": _safe_float(row.get("涨跌幅")),
                    "volume": _safe_float(row.get("成交量")),
                    "amount": _safe_float(row.get("成交额")),
                    "high": _safe_float(row.get("最高")),
                    "low": _safe_float(row.get("最低")),
                    "open": _safe_float(row.get("今开")),
                    "prev_close": _safe_float(row.get("昨收")),
                    "amplitude": None,
                    "turnover_rate": None,
                    "pe_ratio": None,
                    "pb_ratio": None,
                    "timestamp": ts,
                    "is_stale": False,
                }
            return out
        except Exception as exc:
            logger.error("HK quote fetch failed: %s", exc)
            return {}

    def _fetch_hk_index_quotes(self, symbols: list[str]) -> dict[str, dict]:
        """Fetch HK market index quotes (HSI, HSCEI, HSTECH) via Sina HK index snapshot."""
        _EN_NAMES = {"HSI": "Hang Seng", "HSCEI": "Hang Seng CEI", "HSTECH": "Hang Seng Tech"}
        try:
            df = self._get_hk_idx_snap()
            # 代码 column contains the code directly (e.g. "HSI", "HSCEI", "HSTECH")
            subset = df[df["代码"].isin(symbols)]
            ts = datetime.now(MARKET_TZ).isoformat()
            out: dict[str, dict] = {}
            for _, row in subset.iterrows():
                sym = str(row["代码"])
                if sym not in symbols:
                    continue
                price = _safe_float(row.get("最新价"))
                prev_close = _safe_float(row.get("昨收"))
                change = _safe_float(row.get("涨跌额"))
                change_pct = _safe_float(row.get("涨跌幅"))
                is_stale = price is None or price == 0.0
                if is_stale and prev_close:
                    price = prev_close
                    change = 0.0
                    change_pct = 0.0
                out[sym] = {
                    "symbol": sym,
                    "market": "INDEX",
                    "name": str(row.get("名称", "")),
                    "name_en": _EN_NAMES.get(sym),
                    "price": price,
                    "change": change,
                    "change_pct": change_pct,
                    "volume": None,
                    "amount": None,
                    "high": _safe_float(row.get("最高")),
                    "low": _safe_float(row.get("最低")),
                    "open": _safe_float(row.get("今开")),
                    "prev_close": prev_close,
                    "amplitude": None,
                    "turnover_rate": None,
                    "pe_ratio": None,
                    "pb_ratio": None,
                    "timestamp": ts,
                    "is_stale": is_stale,
                }
            return out
        except Exception as exc:
            logger.error("HK index quote fetch failed: %s", exc)
            return {}

    def _fetch_index_quotes(self, symbols: list[str]) -> dict[str, dict]:
        try:
            # Sina covers both SSE (sh) and SZSE (sz) indices; strip prefix to match our codes
            df = self._get_idx_snap().copy()
            df["_code"] = df["代码"].str.replace(r"^(sh|sz)", "", regex=True)
            subset = df[df["_code"].isin(symbols)]
            ts = datetime.now(MARKET_TZ).isoformat()
            out: dict[str, dict] = {}
            for _, row in subset.iterrows():
                sym = str(row["_code"])
                out[sym] = {
                    "symbol": sym,
                    "market": "INDEX",
                    "name": str(row.get("名称", "")),
                    "price": _safe_float(row.get("最新价")),
                    "change": _safe_float(row.get("涨跌额")),
                    "change_pct": _safe_float(row.get("涨跌幅")),
                    "volume": _safe_float(row.get("成交量")),
                    "amount": _safe_float(row.get("成交额")),
                    "high": _safe_float(row.get("最高")),
                    "low": _safe_float(row.get("最低")),
                    "open": _safe_float(row.get("今开")),
                    "prev_close": _safe_float(row.get("昨收")),
                    "amplitude": None,
                    "turnover_rate": None,
                    "pe_ratio": None,
                    "pb_ratio": None,
                    "timestamp": ts,
                    "is_stale": False,
                }
            return out
        except Exception as exc:
            logger.error("Index quote fetch failed: %s", exc)
            return {}

    # ------------------------------------------------------------------ #
    # Bid / Ask                                                            #
    # ------------------------------------------------------------------ #

    async def get_bid_ask(self, symbol: str, market: str) -> dict | None:
        if market not in ("SSE", "SZSE"):
            return None
        return await asyncio.to_thread(self._fetch_bid_ask_sync, symbol, market)

    def _fetch_bid_ask_sync(self, symbol: str, market: str = "SSE") -> dict | None:
        """
        Fetch 5-level bid/ask depth from Sina Finance real-time quote.
        Sina hq.sinajs.cn is the same reliable source used by the WebSocket price feed.
        Quote field layout (comma-separated inside the quoted string):
          0:name 1:open 2:prev_close 3:price 4:high 5:low 6:bid1 7:ask1
          8:vol 9:amount
          10:bid1_vol 11:bid1  12:bid2_vol 13:bid2  14:bid3_vol 15:bid3
          16:bid4_vol 17:bid4  18:bid5_vol 19:bid5
          20:ask1_vol 21:ask1  22:ask2_vol 23:ask2  24:ask3_vol 25:ask3
          26:ask4_vol 27:ask4  28:ask5_vol 29:ask5
          30:date 31:time
        """
        import httpx as _httpx, re as _re
        try:
            sina_sym = self._sina_symbol(symbol, market)
            url = f"http://hq.sinajs.cn/list={sina_sym}"
            headers = _SINA_HEADERS
            with _httpx.Client(timeout=8, follow_redirects=True) as client:
                r = client.get(url, headers=headers)
            m = _re.search(r'"([^"]+)"', r.text)
            if not m:
                return None
            fields = m.group(1).split(",")
            if len(fields) < 30:
                return None
            data: dict = {
                "symbol":    symbol,
                "timestamp": datetime.now(MARKET_TZ).isoformat(),
                "bid1_vol": _safe_float(fields[10]), "bid1": _safe_float(fields[11]),
                "bid2_vol": _safe_float(fields[12]), "bid2": _safe_float(fields[13]),
                "bid3_vol": _safe_float(fields[14]), "bid3": _safe_float(fields[15]),
                "bid4_vol": _safe_float(fields[16]), "bid4": _safe_float(fields[17]),
                "bid5_vol": _safe_float(fields[18]), "bid5": _safe_float(fields[19]),
                "ask1_vol": _safe_float(fields[20]), "ask1": _safe_float(fields[21]),
                "ask2_vol": _safe_float(fields[22]), "ask2": _safe_float(fields[23]),
                "ask3_vol": _safe_float(fields[24]), "ask3": _safe_float(fields[25]),
                "ask4_vol": _safe_float(fields[26]), "ask4": _safe_float(fields[27]),
                "ask5_vol": _safe_float(fields[28]), "ask5": _safe_float(fields[29]),
            }
            return data
        except Exception as exc:
            logger.error("Bid/ask fetch failed for %s: %s", symbol, exc)
            return None

    # ------------------------------------------------------------------ #
    # Historical OHLCV                                                     #
    # ------------------------------------------------------------------ #

    async def get_historical_ohlcv(
        self,
        symbol: str,
        market: str,
        timeframe: str,
        days: int,
    ) -> list[dict]:
        return await asyncio.to_thread(
            self._fetch_ohlcv_sync, symbol, market, timeframe, days
        )

    _INTRADAY_PERIODS = {"1s": "1s", "1m": "1", "5m": "5", "15m": "15", "30m": "30", "1h": "60"}

    def _fetch_ohlcv_sync(
        self, symbol: str, market: str, timeframe: str, days: int
    ) -> list[dict]:
        end = date.today()
        # Add small buffer for weekends/holidays
        start = end - timedelta(days=days + 30)

        try:
            if timeframe in self._INTRADAY_PERIODS:
                return self._fetch_intraday_ohlcv(
                    symbol, market, self._INTRADAY_PERIODS[timeframe], days
                )
            elif timeframe == "1w":
                return self._fetch_weekly_ohlcv(symbol, market, start, end)
            else:
                return self._fetch_daily_ohlcv(symbol, market, start, end)
        except Exception as exc:
            logger.error(
                "OHLCV fetch failed for %s [%s/%s]: %s", symbol, market, timeframe, exc
            )
            return []

    # Trading minutes per day per scale (for datalen calculation)
    _SINA_BARS_PER_DAY: dict[str, int] = {
        "1": 240, "5": 48, "15": 16, "30": 8, "60": 4,
    }

    # Tencent Finance minute-bar period codes
    _TENCENT_PERIOD_MAP: dict[str, str] = {
        "1": "m1", "5": "m5", "15": "m15", "30": "m30", "60": "m60",
    }

    def _fetch_intraday_ohlcv(
        self, symbol: str, market: str, period: str, days: int
    ) -> list[dict]:
        """Fetch intraday bars: Eastmoney → Sina getKLineData → Tencent mkline."""
        # 1s: tick resample only works for individual A-share stocks
        if period == "1s":
            if market in ("SSE", "SZSE"):
                return self._fetch_1s_from_ticks(symbol, market)
            return []  # No tick data available for indices or HK

        # HK indices and HKEX stocks: no intraday source available
        if market == "HKEX" or symbol in HK_INDEX_CODES:
            end = date.today()
            start = end - timedelta(days=max(days, 7))
            return self._fetch_daily_ohlcv(symbol, market, start, end)

        end_dt = datetime.now(MARKET_TZ)
        start_dt = end_dt - timedelta(days=days + 7)
        start_s = start_dt.strftime("%Y-%m-%d %H:%M:%S")
        end_s   = end_dt.strftime("%Y-%m-%d %H:%M:%S")

        # Primary: Eastmoney (index-specific function for INDEX market)
        try:
            if market == "INDEX":
                df = ak.index_zh_a_hist_min_em(
                    symbol=symbol,
                    period=period,
                    start_date=start_s,
                    end_date=end_s,
                )
            else:
                df = ak.stock_zh_a_hist_min_em(
                    symbol=symbol,
                    period=period,
                    adjust="qfq",
                    start_date=start_s,
                    end_date=end_s,
                )
            result = self._df_to_candles(
                df, "时间", "开盘", "最高", "最低", "收盘", "成交量", is_datetime=True
            )
            if result:
                return result
        except Exception as exc:
            logger.debug("Eastmoney intraday OHLCV failed for %s [period=%s]: %s", symbol, period, exc)

        # Fallback 1: Sina Finance getKLineData (supports scale 5/15/30/60, NOT scale 1)
        if period != "1":
            result = self._fetch_intraday_ohlcv_sina(symbol, market, period, days)
            if result:
                return result

        # Fallback 2: Sina JSONP minute API — works for ALL periods incl. 1m, stocks + indexes
        result = self._fetch_intraday_ohlcv_sina_minute(symbol, market, period, days)
        if result:
            return result

        # Fallback 3: Tencent Finance mkline
        result = self._fetch_intraday_ohlcv_tencent(symbol, market, period, days)
        if result:
            return result

        # Fallback 4 (1m only, A-share stocks): resample today's tick data
        if period == "1" and market in ("SSE", "SZSE"):
            return self._fetch_1m_from_ticks(symbol, market)

        return []

    def _fetch_intraday_ohlcv_tencent(
        self, symbol: str, market: str, period: str, days: int
    ) -> list[dict]:
        """
        Fetch intraday OHLCV via Tencent Finance mkline API.
        Supports 1m/5m/15m/30m/60m; works from outside China.
        Row format: [time_str, open, close, high, low, volume, amount, ...]
        """
        import httpx, json as _json

        tc_period = self._TENCENT_PERIOD_MAP.get(period, "m5")
        bars_per_day = self._SINA_BARS_PER_DAY.get(period, 48)
        count = min(int(days * bars_per_day * 1.3) + 60, 1000)
        sina_sym = self._sina_symbol(symbol, market)

        try:
            resp = httpx.get(
                "https://web.ifzq.gtimg.cn/appstock/app/kline/mkline",
                params={"param": f"{sina_sym},{tc_period},,{count},qfq"},
                headers=_TENCENT_HEADERS,
                timeout=10.0,
            )
            data = _json.loads(resp.text)
            if data.get("code") != 0:
                logger.debug("Tencent mkline non-zero code for %s: %s", symbol, data.get("code"))
                return []
            stock_data = data.get("data", {}).get(sina_sym, {})
            bars_raw = stock_data.get(tc_period, [])
            if not isinstance(bars_raw, list):
                return []

            start_ts = int(pd.Timestamp(
                datetime.now(MARKET_TZ) - timedelta(days=days + 2)
            ).timestamp())
            candles: list[dict] = []
            seen_ts: set[int] = set()
            for row in bars_raw:
                try:
                    ts = int(pd.Timestamp(str(row[0])).tz_localize("Asia/Shanghai").timestamp())
                    if ts < start_ts or ts in seen_ts:
                        continue
                    seen_ts.add(ts)
                    candles.append({
                        "time":   ts,
                        "open":   float(row[1]),
                        "close":  float(row[2]),
                        "high":   float(row[3]),
                        "low":    float(row[4]),
                        "volume": float(row[5]) if len(row) > 5 else 0.0,
                    })
                except (IndexError, ValueError, TypeError):
                    continue
            candles.sort(key=lambda x: x["time"])
            logger.debug(
                "Tencent mkline: %s period=%s → %d bars", symbol, tc_period, len(candles)
            )
            return candles
        except Exception as exc:
            logger.error("Tencent mkline failed for %s [%s]: %s", symbol, period, exc)
            return []

    def _ticks_to_candles(self, tick_df: "pd.DataFrame", freq: str) -> list[dict]:
        """Resample a tick DataFrame (indexed by tz-aware Timestamp, cols 成交价/手数) to OHLCV."""
        tick_df = tick_df[tick_df["成交价"] > 0].dropna(subset=["成交价"])
        if tick_df.empty:
            return []
        price  = tick_df["成交价"].resample(freq).ohlc().dropna()
        volume = tick_df["手数"].resample(freq).sum()
        merged = price.join(volume, how="left").dropna(subset=["open"])
        return [
            {
                "time":   int(idx.timestamp()),
                "open":   float(row["open"]),
                "high":   float(row["high"]),
                "low":    float(row["low"]),
                "close":  float(row["close"]),
                "volume": float(row["手数"]),
            }
            for idx, row in merged.iterrows()
        ]

    def _get_tick_df(self, symbol: str, market: str = "SSE") -> "pd.DataFrame":
        """
        Fetch today's tick data. Tries Eastmoney first, Tencent as fallback.
        Returns DataFrame indexed by tz-aware Timestamp with 成交价/手数 columns.
        """
        # Primary: Eastmoney intraday ticks
        try:
            df = ak.stock_intraday_em(symbol=symbol)
            if not df.empty:
                today_str = datetime.now(MARKET_TZ).strftime("%Y-%m-%d")
                df["_ts"] = pd.to_datetime(
                    today_str + " " + df["时间"].astype(str),
                    format="%Y-%m-%d %H:%M:%S",
                ).dt.tz_localize("Asia/Shanghai")
                df["成交价"] = pd.to_numeric(df["成交价"], errors="coerce")
                df["手数"]   = pd.to_numeric(df["手数"],   errors="coerce").fillna(0)
                result = df[["_ts", "成交价", "手数"]].set_index("_ts")
                if not result.empty:
                    return result
        except Exception as exc:
            logger.debug("Eastmoney ticks failed for %s: %s", symbol, exc)

        # Fallback: Tencent tick data
        return self._fetch_tencent_ticks_df(symbol, market)

    def _fetch_1m_from_ticks(self, symbol: str, market: str = "SSE") -> list[dict]:
        """Build 1-minute OHLCV bars from today's tick data (Eastmoney → Tencent)."""
        tick_df = self._get_tick_df(symbol, market)
        candles = self._ticks_to_candles(tick_df, "1min")
        logger.debug("1m tick resample: %s → %d bars", symbol, len(candles))
        return candles

    def _fetch_1s_from_ticks(self, symbol: str, market: str = "SSE") -> list[dict]:
        """Build 1-second OHLCV bars from today's tick data (Eastmoney → Tencent)."""
        tick_df = self._get_tick_df(symbol, market)
        candles = self._ticks_to_candles(tick_df, "1s")
        logger.debug("1s tick resample: %s → %d bars", symbol, len(candles))
        return candles

    def _fetch_intraday_ohlcv_sina_minute(
        self, symbol: str, market: str, period: str, days: int
    ) -> list[dict]:
        """
        Fetch intraday OHLCV directly from Sina JSONP minute API.
        Bypasses ak.stock_zh_a_minute which internally calls stock_zh_a_daily
        (a MiniRacer/V8 function) even when adjust="" — causing a FATAL V8 crash
        on macOS ARM64 every invocation.
        Same endpoint and parsing logic, no JavaScript engine involved.
        Works for ALL minute periods (1, 5, 15, 30, 60) including indexes.
        """
        import httpx as _httpx, json as _json
        try:
            sina_sym = self._sina_symbol(symbol, market)
            url = "https://quotes.sina.cn/cn/api/jsonp_v2.php/=/CN_MarketDataService.getKLineData"
            params = {"symbol": sina_sym, "scale": period, "ma": "no", "datalen": "1970"}
            headers = _SINA_HEADERS
            r = _httpx.get(url, params=params, headers=headers, timeout=10)
            # Response: =([ {...}, ... ]);
            raw = r.text.strip()
            if "=(" not in raw:
                return []
            data_json = _json.loads(raw.split("=(")[1].rstrip(");").rstrip(")"))
            if not isinstance(data_json, list) or not data_json:
                return []
            cutoff_ts = int(
                (datetime.now(MARKET_TZ) - timedelta(days=days + 3)).timestamp()
            )
            candles: list[dict] = []
            for row in data_json:
                try:
                    o = float(row["open"]); h = float(row["high"])
                    l = float(row["low"]);  c = float(row["close"])
                    if o <= 0 or h <= 0 or l <= 0 or c <= 0:
                        continue
                    ts = int(
                        pd.Timestamp(str(row["day"])).tz_localize("Asia/Shanghai").timestamp()
                    )
                    if ts < cutoff_ts:
                        continue
                    candles.append({
                        "time": ts, "open": o, "high": h, "low": l, "close": c,
                        "volume": float(row.get("volume") or 0),
                    })
                except (KeyError, ValueError, TypeError):
                    continue
            candles.sort(key=lambda x: x["time"])
            logger.debug(
                "Sina JSONP minute: %s period=%s → %d bars", symbol, period, len(candles)
            )
            return candles
        except Exception as exc:
            logger.debug(
                "Sina JSONP minute failed for %s [period=%s]: %s", symbol, period, exc
            )
            return []

    def _fetch_tencent_ticks_df(self, symbol: str, market: str) -> "pd.DataFrame":
        """
        Fetch today's tick data from Tencent Finance.
        Returns DataFrame with 成交价 and 手数 columns indexed by tz-aware Timestamps.
        Format: v_detail_data_sz002158=[1,"idx/HH:MM:SS/price/chg/lots/amt/dir|..."]
        """
        import httpx as _httpx, re as _re
        try:
            sina_sym = self._sina_symbol(symbol, market)
            url = "http://stock.gtimg.cn/data/index.php"
            params = {"appn": "detail", "action": "data", "c": sina_sym, "p": "1"}
            with _httpx.Client(timeout=10, follow_redirects=True) as client:
                r = client.get(url, params=params)
            match = _re.search(r'\[1,"([^"]+)"', r.text)
            if not match:
                return pd.DataFrame()
            today_str = datetime.now(MARKET_TZ).strftime("%Y-%m-%d")
            records = []
            for item in match.group(1).split("|"):
                parts = item.split("/")
                if len(parts) < 5:
                    continue
                try:
                    price = float(parts[2])
                    volume = float(parts[4])
                    if price <= 0:
                        continue
                    ts = pd.Timestamp(
                        f"{today_str} {parts[1]}"
                    ).tz_localize("Asia/Shanghai")
                    records.append({"_ts": ts, "成交价": price, "手数": volume})
                except (ValueError, IndexError):
                    continue
            if not records:
                return pd.DataFrame()
            df = pd.DataFrame(records).set_index("_ts")
            logger.debug("Tencent ticks: %s → %d ticks", symbol, len(df))
            return df
        except Exception as exc:
            logger.debug("Tencent tick fetch failed for %s: %s", symbol, exc)
            return pd.DataFrame()

    def _fetch_intraday_ohlcv_sina(
        self, symbol: str, market: str, scale: str, days: int
    ) -> list[dict]:
        """
        Fetch intraday OHLCV via Sina Finance getKLineData.
        scale: "1"=1m, "5"=5m, "15"=15m, "30"=30m, "60"=1h
        Works reliably from outside China.
        """
        import httpx, json as _json

        sina_sym = self._sina_symbol(symbol, market)
        bars_per_day = self._SINA_BARS_PER_DAY.get(scale, 48)
        # Request enough bars to cover the requested days plus a buffer
        datalen = min(int(days * bars_per_day * 1.4) + 100, 1500)
        try:
            resp = httpx.get(
                "http://money.finance.sina.com.cn/quotes_service/api/json_v2.php"
                "/CN_MarketData.getKLineData",
                params={"symbol": sina_sym, "scale": scale, "datalen": datalen, "ma": "no"},
                headers=_SINA_HEADERS,
                timeout=10.0,
            )
            data = _json.loads(resp.text)
            if not isinstance(data, list):
                return []
            start_ts = int(pd.Timestamp(
                datetime.now(MARKET_TZ) - timedelta(days=days + 2)
            ).timestamp())
            candles: list[dict] = []
            for row in data:
                try:
                    ts = int(pd.Timestamp(row["day"]).tz_localize("Asia/Shanghai").timestamp())
                    if ts < start_ts:
                        continue
                    candles.append({
                        "time":   ts,
                        "open":   float(row["open"]),
                        "high":   float(row["high"]),
                        "low":    float(row["low"]),
                        "close":  float(row["close"]),
                        "volume": float(row["volume"]),
                    })
                except (KeyError, ValueError, TypeError):
                    continue
            candles.sort(key=lambda x: x["time"])
            logger.debug(
                "Sina intraday OHLCV: %s scale=%s → %d bars", symbol, scale, len(candles)
            )
            return candles
        except Exception as exc:
            logger.error("Sina intraday OHLCV failed for %s [scale=%s]: %s", symbol, scale, exc)
        return []

    def _sina_symbol(self, symbol: str, market: str) -> str:
        """Convert symbol to Sina Finance prefix format (sh/sz/hk)."""
        if market == "HKEX":
            return f"hk{symbol.zfill(5)}"
        if market == "INDEX":
            return f"sz{symbol}" if symbol.startswith("3") else f"sh{symbol}"
        return f"sz{symbol}" if symbol[0] in ("0", "1", "2", "3") else f"sh{symbol}"

    def _fetch_daily_ohlcv_sina(self, symbol: str, market: str, days: int) -> list[dict]:
        """
        Fetch daily OHLCV via Sina Finance JSON API.
        Works reliably from outside China. Returns unadjusted prices.
        """
        import httpx, json as _json

        sina_sym = self._sina_symbol(symbol, market)
        # Sina returns the most-recent datalen bars; cap at 1500 (API limit)
        datalen = min(max(days + 60, 100), 1500)
        try:
            resp = httpx.get(
                "http://money.finance.sina.com.cn/quotes_service/api/json_v2.php"
                "/CN_MarketData.getKLineData",
                params={"symbol": sina_sym, "scale": "240", "datalen": datalen, "ma": "no"},
                headers=_SINA_HEADERS,
                timeout=10.0,
            )
            data = _json.loads(resp.text)
            if not isinstance(data, list):
                return []
            candles: list[dict] = []
            start_ts = int(pd.Timestamp(date.today() - timedelta(days=days + 30)).timestamp())
            for row in data:
                try:
                    ts = int(pd.Timestamp(row["day"]).timestamp())
                    if ts < start_ts:
                        continue
                    candles.append({
                        "time": ts,
                        "open":   float(row["open"]),
                        "high":   float(row["high"]),
                        "low":    float(row["low"]),
                        "close":  float(row["close"]),
                        "volume": float(row["volume"]),
                    })
                except (KeyError, ValueError, TypeError):
                    continue
            candles.sort(key=lambda x: x["time"])
            return candles
        except Exception as exc:
            logger.error("Sina daily OHLCV failed for %s: %s", symbol, exc)
            return []

    def _fetch_daily_ohlcv(
        self, symbol: str, market: str, start: date, end: date
    ) -> list[dict]:
        start_s = start.strftime("%Y%m%d")
        end_s = end.strftime("%Y%m%d")
        days = (end - start).days

        if market == "HKEX":
            try:
                df = ak.stock_hk_hist(
                    symbol=symbol, period="daily",
                    start_date=start_s, end_date=end_s, adjust="qfq",
                )
                result = self._df_to_candles(df, "日期", "开盘", "最高", "最低", "收盘", "成交量", is_datetime=False)
                if result:
                    return result
            except Exception:
                pass
            return self._fetch_daily_ohlcv_sina(symbol, market, days)

        elif market == "INDEX":
            try:
                em_sym = f"sz{symbol}" if symbol.startswith("3") else f"sh{symbol}"
                df = ak.stock_zh_index_daily_em(symbol=em_sym)
                date_col = "date"
                try:
                    df[date_col] = pd.to_datetime(df[date_col])
                    df = df[df[date_col] >= pd.Timestamp(start)]
                except Exception:
                    pass
                result = self._df_to_candles(df, date_col, "open", "high", "low", "close", "volume", is_datetime=False)
                if result:
                    return result
            except Exception:
                pass
            return self._fetch_daily_ohlcv_sina(symbol, market, days)

        else:
            try:
                df = ak.stock_zh_a_hist(
                    symbol=symbol, period="daily",
                    start_date=start_s, end_date=end_s, adjust="qfq",
                )
                result = self._df_to_candles(df, "日期", "开盘", "最高", "最低", "收盘", "成交量", is_datetime=False)
                if result:
                    return result
            except Exception:
                pass
            return self._fetch_daily_ohlcv_sina(symbol, market, days)

    def _fetch_weekly_ohlcv(
        self, symbol: str, market: str, start: date, end: date
    ) -> list[dict]:
        start_s = start.strftime("%Y%m%d")
        end_s = end.strftime("%Y%m%d")

        if market == "HKEX":
            # HK weekly not reliably available; resample from daily
            daily = self._fetch_daily_ohlcv(symbol, market, start, end)
            if not daily:
                return []
            df = pd.DataFrame(daily)
            df["date"] = pd.to_datetime(df["time"], unit="s")
            df = df.set_index("date")
            weekly = df.resample("W-FRI").agg(
                {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}
            ).dropna().reset_index()
            return self._df_to_candles(weekly, "date", "open", "high", "low", "close", "volume", is_datetime=True)
        else:
            # INDEX and A-shares: try Eastmoney native weekly, fall back to Sina daily resampled
            daily: list[dict] = []
            if market == "INDEX":
                try:
                    em_sym = f"sz{symbol}" if symbol.startswith("3") else f"sh{symbol}"
                    df = ak.stock_zh_index_daily_em(symbol=em_sym)
                    df["date"] = pd.to_datetime(df["date"])
                    df = df[df["date"] >= pd.Timestamp(start)].set_index("date")
                    weekly = df.resample("W-FRI").agg(
                        {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}
                    ).dropna().reset_index()
                    result = self._df_to_candles(weekly, "date", "open", "high", "low", "close", "volume", is_datetime=True)
                    if result:
                        return result
                except Exception:
                    pass
            else:
                try:
                    df = ak.stock_zh_a_hist(
                        symbol=symbol, period="weekly",
                        start_date=start_s, end_date=end_s, adjust="qfq",
                    )
                    result = self._df_to_candles(df, "日期", "开盘", "最高", "最低", "收盘", "成交量", is_datetime=False)
                    if result:
                        return result
                except Exception:
                    pass

            # Fallback: fetch daily from Sina and resample to weekly
            days = (end - start).days
            daily = self._fetch_daily_ohlcv_sina(symbol, market, days)
            if not daily:
                return []
            df2 = pd.DataFrame(daily)
            df2["date"] = pd.to_datetime(df2["time"], unit="s")
            df2 = df2.set_index("date")
            weekly2 = df2.resample("W-FRI").agg(
                {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}
            ).dropna().reset_index()
            return self._df_to_candles(weekly2, "date", "open", "high", "low", "close", "volume", is_datetime=True)

    def _fetch_minute_ohlcv(self, symbol: str, market: str) -> list[dict]:
        if market in ("SSE", "SZSE"):
            df = ak.stock_zh_a_hist_min_em(
                symbol=symbol, period="1", adjust="qfq", start_date="", end_date=""
            )
            date_col, o, h, l, c, v = "时间", "开盘", "最高", "最低", "收盘", "成交量"
        else:
            # HK minute data not reliably available via akshare free tier; fall back to daily
            return self._fetch_daily_ohlcv(symbol, market, date.today() - timedelta(days=7), date.today())

        return self._df_to_candles(df, date_col, o, h, l, c, v, is_datetime=True)

    def _df_to_candles(
        self,
        df: pd.DataFrame,
        date_col: str,
        o: str,
        h: str,
        l: str,
        c: str,
        v: str,
        is_datetime: bool,
    ) -> list[dict]:
        if df is None or df.empty:
            return []
        candles: list[dict] = []
        seen_ts: set[int] = set()
        for _, row in df.iterrows():
            try:
                if is_datetime:
                    ts = int(pd.Timestamp(row[date_col]).timestamp())
                else:
                    ts = int(pd.Timestamp(str(row[date_col])).timestamp())
                if ts in seen_ts:
                    continue
                seen_ts.add(ts)
                candles.append(
                    {
                        "time": ts,
                        "open": float(row[o]),
                        "high": float(row[h]),
                        "low": float(row[l]),
                        "close": float(row[c]),
                        "volume": float(row[v]),
                    }
                )
            except (KeyError, ValueError, TypeError):
                continue
        candles.sort(key=lambda x: x["time"])
        return candles

    def _fetch_fundamentals_tencent(self, symbol: str, market: str) -> dict:
        """
        Fetch PE, PB, market_cap via Tencent Finance real-time quote API.
        Works reliably from outside China.

        Tencent Finance API field layout (split by "~"):
          [38] = PE ratio (市盈率, dynamic/TTM)
          [44] = Total market cap in 亿元 (convert × 1e8 to get yuan)
          [46] = PB ratio (市净率)
        """
        import httpx

        if market not in ("SSE", "SZSE"):
            return {}

        prefix = "sh" if (len(symbol) == 6 and symbol[0] in ("5", "6")) else "sz"
        tc_sym = f"{prefix}{symbol}"

        try:
            resp = httpx.get(
                f"https://qt.gtimg.cn/q={tc_sym}",
                headers=_TENCENT_HEADERS,
                timeout=5.0,
            )
            resp.encoding = "gbk"
            text = resp.text.strip()

            # Format: v_sh600519="1~贵州茅台~600519~...";
            if '="' not in text:
                return {}
            content = text.split('="', 1)[1]
            # Strip trailing ;
            for suffix in ('";', '"'):
                if content.endswith(suffix):
                    content = content[: -len(suffix)]

            fields = content.split("~")
            result: dict = {}

            # PE ratio: field 38 (市盈率动态)
            if len(fields) > 38:
                pe = _safe_float(fields[38])
                if pe is not None and -999 < pe < 2000:
                    result["pe_ratio"] = pe

            # Total market cap: field 44 (总市值 in 亿元)
            if len(fields) > 44:
                mkt_yi = _safe_float(fields[44])
                if mkt_yi is not None and mkt_yi > 0:
                    result["market_cap"] = mkt_yi * 1e8  # convert 亿元 → yuan

            # PB ratio: field 46 (市净率)
            if len(fields) > 46:
                pb = _safe_float(fields[46])
                if pb is not None and 0 < pb < 500:
                    result["pb_ratio"] = pb

            logger.debug(
                "Tencent fundamentals for %s: pe=%s mkt_cap=%s pb=%s",
                symbol,
                result.get("pe_ratio"),
                result.get("market_cap"),
                result.get("pb_ratio"),
            )
            return result

        except Exception as exc:
            logger.debug("Tencent fundamentals fetch failed for %s: %s", symbol, exc)
            return {}

    def get_fundamentals_sync(self, symbol: str) -> dict:
        """
        Fetch PE, PB, market_cap for a single A-share.

        Priority:
          1. Eastmoney individual info (fast, blocked outside China)
          2. Tencent Finance real-time API (works outside China)
          3. Eastmoney A-share snapshot (only if already cached in memory)
        """
        result: dict = {}

        # Primary: Eastmoney individual stock info
        try:
            df = ak.stock_individual_info_em(symbol=symbol)
            data: dict[str, object] = dict(zip(df["item"], df["value"]))
            result["market_cap"] = _safe_float(data.get("总市值") or data.get("市值"))
        except Exception as exc:
            logger.debug("market_cap fetch (EM) failed for %s: %s", symbol, exc)
            # Fallback: Tencent Finance (works outside China)
            try:
                mkt = detect_market(symbol)
                tc = self._fetch_fundamentals_tencent(symbol, mkt)
                result.update(tc)
            except Exception as tc_exc:
                logger.debug("Tencent fundamentals failed for %s: %s", symbol, tc_exc)

        # PE / PB from snapshot — only if already in memory (no new download)
        now = _time.monotonic()
        with self._snap_lock:
            snap = (
                self._a_snap
                if self._a_snap is not None and (now - self._a_snap_ts) <= self._SNAPSHOT_TTL
                else None
            )

        if snap is not None:
            rows = snap[snap["代码"] == symbol]
            if not rows.empty:
                r = rows.iloc[0]
                if result.get("pe_ratio") is None:
                    result["pe_ratio"] = _safe_float(r.get("市盈率-动态"))
                if result.get("pb_ratio") is None:
                    result["pb_ratio"] = _safe_float(r.get("市净率"))
                mkt = _safe_float(r.get("总市值"))
                if mkt is not None:
                    result["market_cap"] = mkt

        return result

    # ------------------------------------------------------------------ #
    # English name lookup (OpenFIGI — Bloomberg's free mapping API)      #
    # ------------------------------------------------------------------ #

    @staticmethod
    def _normalise_en_name(name: str) -> str:
        """
        Normalise an OpenFIGI English name to clean title-case display form.
        OpenFIGI returns ALL-CAPS names with share-class suffixes like "-A".
        """
        import re
        n = name.strip()
        # Strip share-class suffixes: Chinese A-shares end in "-A"; HK H/B shares
        # end in "-CLASS B", "-CLASS H", etc.
        n = re.sub(r"\s*-[ABCDHabcdh]\s*$", "", n).strip()
        n = re.sub(r"\s*-CLASS\s+[A-Za-z]\b.*$", "", n, flags=re.IGNORECASE).strip()

        # Convert ALL-CAPS to readable form.
        # A word stays uppercase if it's a known acronym OR is all-consonants
        # (A/E/I/O/U are vowels; Y is treated as consonant here).
        # This catches industry abbreviations like CSP, BYD, ZTE, FD, BK, etc.
        # without needing them in the explicit whitelist.
        # Hyphenated tokens (e.g. "HUATAI-PB") are split and each sub-part is
        # tested independently so "PB" stays uppercase while "Huatai" title-cases.
        _KNOWN_UPPER = frozenset({
            "ETF", "REIT", "ICBC", "BOC", "CCB", "CMB", "ABC",
            "CSI", "SSE", "SZSE", "CITIC", "CNPC", "CNOOC", "COSCO", "PICC",
            "AIA", "AIG", "AI", "IT", "EV", "GDR", "ADR",
            "HK", "UK", "US", "PRC",
            # Bloomberg/OpenFIGI standard abbreviations for Chinese company names
            "IND", "COMM", "INTL", "NATL", "AGRI", "ENVT", "PETRO",
        })
        _VOWELS = frozenset("AEIOU")

        def _cap_part(p: str) -> str:
            """Title-case or uppercase a single hyphen-free token part."""
            core = re.sub(r"[^A-Za-z]", "", p).upper()
            is_acronym = (
                core in _KNOWN_UPPER
                or (2 <= len(core) <= 5 and not any(c in _VOWELS for c in core))
            )
            return p if is_acronym else p.capitalize()

        if n == n.upper():
            words = []
            for w in n.split():
                if "-" in w:
                    # Process each hyphen-separated sub-part independently
                    words.append("-".join(_cap_part(p) for p in w.split("-")))
                else:
                    words.append(_cap_part(w))
            n = " ".join(words)

        # Strip legal / structural suffixes — run up to 3 passes so compound
        # forms like "Holdings Ltd" are stripped in two steps.
        # Also handles OpenFIGI-truncated forms like "Co L" / "Co Lt" / "And Hold".
        # All patterns use \b word boundaries so they only match at word edges —
        # e.g. "[\s,]*\bAnd\s*$" won't match the "and" inside "Land".
        patterns = [
            r"[\s,]*\b(Holdings|Group)\s+Co\.?\s*,?\s*Ltd\.?\s*$",
            r"[\s,]*\bCo\.?\s*,?\s*Ltd\.?\s*$",
            r"[\s,]*\bCo\.?\s+Lt?d?\.?\s*$",        # truncated: "Co L", "Co Lt"
            r"[\s,]*\bGroup\s+Holdings?\s+Limited\s*$",
            r"[\s,]*\bGroup\s+Holdings?\s*$",
            r"[\s,]*\bAnd\s+Holdings?\s*$",          # "And Holdings" / "And Holding"
            r"[\s,]*\bAnd\s+Hold\s*$",               # truncated "And Holdings" → "And Hold"
            r"[\s,]*\bHoldings\s+Limited\s*$",
            r"[\s,]*\bHoldings\s*$",
            r"[\s,]*\bHold\s*$",                     # truncated "Holdings"
            r"[\s,]*\bLimited\s*$",
            r"[\s,]*\bLtd\.?\s*$",
            r"[\s,]*\bPLC\.?\s*$",                   # Public Limited Company (UK/HK)
            r"[\s,]*\b(Inc\.?|LLC|Corp\.?|Corporation)\s*$",
            r"[\s,]*\bGroup\s+Co\.?\s*$",
            r"[\s,]*\bCo\.?\s*$",
            r"[\s,]*\bGroup\s*$",
            r"[\s,]*\bAnd\s*$",                      # trailing "And" after Holdings stripped
        ]
        for _ in range(3):
            changed = False
            for pat in patterns:
                new_n = re.sub(pat, "", n, flags=re.IGNORECASE).strip().rstrip(",").strip()
                if new_n and new_n != n:
                    n = new_n
                    changed = True
                    break
            if not changed:
                break

        # Detect OpenFIGI mid-word truncation: OpenFIGI caps name length and
        # sometimes cuts a word mid-syllable (e.g. "MICROELECTR" from
        # "MICROELECTRONICS").  Heuristic: last word ≥ 5 chars whose last 3
        # chars are all consonants is almost certainly truncated → strip it.
        # Only apply when ≥ 2 words remain so we don't collapse to empty string.
        # Exception: skip if the last char is 's' — plural English words (e.g.
        # "Developments", "Investments") end in consonant clusters like "-nts"
        # and are never mid-word truncations.
        _CONSONANTS = frozenset("BCDFGHJKLMNPQRSTVWXYZ")
        words_last = n.split()
        if len(words_last) >= 2:
            last_up = words_last[-1].upper()
            if (
                len(last_up) >= 5
                and last_up[-1] != "S"           # skip plurals like "Developments"
                and all(c in _CONSONANTS for c in last_up[-3:])
            ):
                n = " ".join(words_last[:-1])

        # Lowercase prepositions / conjunctions that are not the first or last word
        # (proper English title case: "of", "and", "in", "the" etc. stay lowercase).
        # "a" and "an" are deliberately excluded: in Chinese company names they
        # are often proper noun components (e.g. "Ping An") not articles.
        _LOWER_WORDS = frozenset({
            "the", "and",
            "in", "on", "at", "to", "for", "of", "with", "by", "from",
        })
        parts = n.split()
        if len(parts) > 2:
            for i in range(1, len(parts) - 1):
                if parts[i].lower() in _LOWER_WORDS:
                    parts[i] = parts[i].lower()
            n = " ".join(parts)

        return re.sub(r"\s{2,}", " ", n)

    def _get_name_en_sync(self, symbol: str, market: str) -> str | None:
        """
        Fetch the official English security name from OpenFIGI
        (Bloomberg's free, no-auth identifier-mapping service).
        Results are cached in-process — company names rarely change.
        Swallows all errors and returns None on failure.
        """
        if symbol in self._en_names:
            return self._en_names[symbol]

        # Map internal market → OpenFIGI exchange code + ticker format
        if market in ("SSE", "SZSE"):
            exch_code = "CH"
            ticker = symbol
        elif market == "HKEX":
            exch_code = "HK"
            # OpenFIGI expects the numeric part without padding zeros
            # e.g. "00700" → "700", "09988" → "9988"
            ticker = symbol.lstrip("0") or "0"
        else:
            return None

        try:
            resp = self._sina_http.post(
                "https://api.openfigi.com/v3/mapping",
                json=[{"idType": "TICKER", "idValue": ticker, "exchCode": exch_code}],
                headers={"Content-Type": "application/json"},
                timeout=5.0,
            )
            result = resp.json()
            entry = result[0] if result else {}
            raw = (entry.get("data") or [{}])[0].get("name", "") if "data" in entry else ""
            if raw:
                name = self._normalise_en_name(raw)
                self._en_names[symbol] = name
            return self._en_names.get(symbol)
        except Exception as exc:
            logger.debug("OpenFIGI name fetch failed for %s/%s: %s", symbol, market, exc)
            return None

    async def get_name_en(
        self,
        symbol: str,
        market: str,
        cache=None,  # optional CacheService — avoids circular import
    ) -> str | None:
        """
        Return the English name for a security.
        Lookup order:
          1. In-process dict (fastest, reset on restart)
          2. Redis (persistent, survives restart)
          3. OpenFIGI network call (slowest, result stored in both caches)
        """
        if symbol in self._en_names:
            return self._en_names[symbol]

        # Check Redis persistent cache before hitting OpenFIGI
        if cache is not None:
            try:
                cached = await cache.get_name_en(symbol)
                if cached:
                    self._en_names[symbol] = cached
                    return cached
            except Exception:
                pass

        name = await asyncio.to_thread(self._get_name_en_sync, symbol, market)

        # Persist to Redis so subsequent restarts don't need to call OpenFIGI again
        if name and cache is not None:
            try:
                await cache.set_name_en(symbol, name)
            except Exception:
                pass

        return name

    # ------------------------------------------------------------------ #
    # Search                                                               #
    # ------------------------------------------------------------------ #

    async def search_stocks(
        self, query: str, market: str | None = None
    ) -> list[dict]:
        return await asyncio.to_thread(self._search_sync, query, market)

    def _search_sync(self, query: str, market: str | None) -> list[dict]:
        results: list[dict] = []

        if market in (None, "SSE", "SZSE"):
            try:
                df = self._get_a_names()
                mask = df["代码"].str.contains(query, na=False) | df[
                    "名称"
                ].str.contains(query, case=False, na=False)
                for _, row in df[mask].head(20).iterrows():
                    sym = str(row["代码"])
                    try:
                        mkt = detect_market(sym)
                    except ValueError:
                        continue  # skip non-standard symbols (e.g. 920976)
                    results.append(
                        {
                            "symbol": sym,
                            "name": str(row["名称"]),
                            "market": mkt,
                            "exchange": "SSE" if mkt == "SSE" else "SZSE",
                        }
                    )
            except Exception as exc:
                logger.error("A-share search failed: %s", exc)

            # Also search funds & ETFs (159xxx, 510xxx, 501xxx, etc.)
            try:
                df_fund = self._get_fund_names()
                mask = df_fund["代码"].str.contains(query, na=False) | df_fund[
                    "名称"
                ].str.contains(query, case=False, na=False)
                for _, row in df_fund[mask].head(10).iterrows():
                    sym = str(row["代码"])
                    try:
                        mkt = detect_market(sym)
                    except ValueError:
                        continue
                    results.append(
                        {
                            "symbol": sym,
                            "name": str(row["名称"]),
                            "market": mkt,
                            "exchange": "SSE" if mkt == "SSE" else "SZSE",
                        }
                    )
            except Exception as exc:
                logger.error("Fund/ETF search failed: %s", exc)

        if market in (None, "HKEX") and len(results) < 20:
            try:
                df = self._get_hk_names()
                mask = df["代码"].str.contains(query, na=False) | df[
                    "名称"
                ].str.contains(query, na=False)
                for _, row in df[mask].head(10).iterrows():
                    results.append(
                        {
                            "symbol": str(row["代码"]),
                            "name": str(row["名称"]),
                            "market": "HKEX",
                            "exchange": "HKEX",
                        }
                    )
            except Exception as exc:
                logger.error("HK search failed: %s", exc)

        # Deduplicate
        seen: set[str] = set()
        unique: list[dict] = []
        for r in results:
            k = r["symbol"]
            if k not in seen:
                seen.add(k)
                unique.append(r)

        return unique[:30]

    # ------------------------------------------------------------------ #
    # Market status                                                        #
    # ------------------------------------------------------------------ #

    def market_status(self) -> dict:
        now_cn = datetime.now(MARKET_TZ)
        wd_cn  = now_cn.weekday()  # 0=Mon, 6=Sun
        t_cn   = now_cn.time()

        a_open = wd_cn < 5 and (
            time(9, 30) <= t_cn <= time(11, 30) or time(13, 0) <= t_cn <= time(15, 0)
        )
        hk_open = wd_cn < 5 and (
            time(9, 30) <= t_cn <= time(12, 0) or time(13, 0) <= t_cn <= time(16, 0)
        )

        try:
            us_tz   = ZoneInfo("America/New_York")
            now_us  = datetime.now(us_tz)
            wd_us   = now_us.weekday()
            t_us    = now_us.time()
            nyse_open = wd_us < 5 and time(9, 30) <= t_us <= time(16, 0)
        except Exception:
            nyse_open = False

        return {
            "sse": a_open,
            "szse": a_open,
            "hkex": hk_open,
            "nyse": nyse_open,
            "server_time": now_cn.isoformat(),
        }

    # ------------------------------------------------------------------ #
    # News                                                                 #
    # ------------------------------------------------------------------ #

    async def get_news(self, symbol: str, market: str, limit: int = 20) -> list[dict]:
        """Return recent news headlines for a stock symbol (A-shares only)."""
        def _fetch() -> list[dict]:
            try:
                df = ak.stock_news_em(symbol=symbol)
                if df is None or df.empty:
                    return []
                results: list[dict] = []
                for _, row in df.head(limit).iterrows():
                    title = str(row.get("新闻标题", "")).strip()
                    if not title:
                        continue
                    url_val = str(row.get("新闻链接", "")).strip()
                    results.append({
                        "title": title,
                        "published_at": str(row.get("发布时间", "")),
                        "source": str(row.get("文章来源", "")),
                        "url": url_val if url_val.startswith("http") else None,
                    })
                return results
            except Exception as exc:
                logger.error("News fetch failed for %s: %s", symbol, exc)
                return []

        if market not in ("SSE", "SZSE"):
            return []
        return await asyncio.to_thread(_fetch)

    # ------------------------------------------------------------------ #
    # Helpers                                                              #
    # ------------------------------------------------------------------ #

    @staticmethod
    def _is_a_share(symbol: str) -> bool:
        return (
            len(symbol) == 6
            and symbol.isdigit()
            and symbol[0] in ("0", "1", "2", "3", "5", "6")
            and symbol not in INDEX_CODES
        )

    @staticmethod
    def _is_hk(symbol: str) -> bool:
        return len(symbol) == 5 and symbol.isdigit()
