import { useState } from "react";
import { useLang } from "../i18n";
import type { BidAsk, Quote } from "../types";

interface Props {
  quote: Quote;
  bidAsk?: BidAsk | null;
  high52w?: number;
  low52w?: number;
}

function fmt(n: number | undefined, decimals = 2): string {
  if (n == null) return "—";
  return n.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function pct(n: number | undefined): string {
  if (n == null) return "—";
  return `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
}

export function PriceCard({ quote, bidAsk, high52w, low52w }: Props) {
  const { lang, t } = useLang();
  const [showDetails, setShowDetails] = useState(() =>
    typeof window !== "undefined" && window.innerWidth > 768
  );

  const changePct  = quote.is_stale ? null : (quote.change_pct ?? null);
  const isFlat     = changePct != null && Math.abs(changePct) < 0.005;
  const isGain     = !isFlat && (changePct ?? 0) > 0;
  const colorClass = (changePct == null || isFlat) ? "text-muted" : isGain ? "text-gain" : "text-loss";

  const fmtVol = (v?: number) => {
    if (v == null) return "—";
    return lang === "zh"
      ? (v / 1e4).toFixed(0) + "万"
      : (v / 1e6).toFixed(2) + "M";
  };
  const fmtAmt = (a?: number) => {
    if (a == null) return "—";
    return lang === "zh"
      ? (a / 1e8).toFixed(2) + "亿"
      : (a / 1e8).toFixed(2) + "B";
  };
  const fmtCap = (c?: number) => {
    if (c == null) return "—";
    return lang === "zh"
      ? (c / 1e8).toFixed(0) + "亿"
      : (c / 1e12).toFixed(2) + "T";
  };

  const askRows = [
    [bidAsk?.ask5, bidAsk?.ask5_vol],
    [bidAsk?.ask4, bidAsk?.ask4_vol],
    [bidAsk?.ask3, bidAsk?.ask3_vol],
    [bidAsk?.ask2, bidAsk?.ask2_vol],
    [bidAsk?.ask1, bidAsk?.ask1_vol],
  ] as [number | undefined, number | undefined][];

  const bidRows = [
    [bidAsk?.bid1, bidAsk?.bid1_vol],
    [bidAsk?.bid2, bidAsk?.bid2_vol],
    [bidAsk?.bid3, bidAsk?.bid3_vol],
    [bidAsk?.bid4, bidAsk?.bid4_vol],
    [bidAsk?.bid5, bidAsk?.bid5_vol],
  ] as [number | undefined, number | undefined][];

  const hasDetails = !!(bidAsk || quote.pe_ratio != null || quote.pb_ratio != null);

  return (
    <div className="bg-card border border-white/[0.07] rounded-2xl p-4 sm:p-5">
      {/* Primary row: name+symbol left · price+change right */}
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-white leading-tight truncate">
            {lang === "en"
              ? (quote.name_en ?? quote.name ?? quote.symbol)
              : (quote.name ?? quote.symbol)}
          </h2>
          <p className="text-xs text-muted mt-0.5 flex items-center gap-1.5">
            {`${quote.symbol} · ${quote.market}`}
            {quote.is_stale && (
              <span className="inline-flex items-center text-[10px] font-medium text-muted bg-border/80 px-1.5 py-px rounded-full tracking-wide">
                {t("closed")}
              </span>
            )}
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-2xl font-mono font-semibold tabular-nums text-white">
            {fmt(quote.price, 3)}
          </p>
          <div className={`flex items-center justify-end gap-1.5 ${colorClass}`}>
            {changePct != null && !isFlat && (
              <>
                <span className="text-sm font-mono tabular-nums">
                  {isGain ? "▲" : "▼"} {fmt(Math.abs(quote.change ?? 0), 3)}
                </span>
                <span className="text-sm font-mono tabular-nums">{pct(changePct)}</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* OHLC compact grid */}
      <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        {([
          [t("open"), quote.open],
          [t("high"), quote.high],
          [t("low"), quote.low],
          [t("prev"), quote.prev_close],
        ] as [string, number | undefined][]).map(([label, val]) => (
          <div key={label}>
            <p className="text-muted mb-0.5">{label}</p>
            <p className="font-mono tabular-nums text-white">{fmt(val)}</p>
          </div>
        ))}
      </div>

      {/* Volume / amount / market cap */}
      <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
        <div>
          <p className="text-muted mb-0.5">{t("volume")}</p>
          <p className="font-mono tabular-nums text-white">{fmtVol(quote.volume)}</p>
        </div>
        <div>
          <p className="text-muted mb-0.5">{t("turnover")}</p>
          <p className="font-mono tabular-nums text-white">{fmtAmt(quote.amount)}</p>
        </div>
        <div>
          <p className="text-muted mb-0.5">{t("mktCap")}</p>
          <p className="font-mono tabular-nums text-white">{fmtCap(quote.market_cap)}</p>
        </div>
      </div>

      {/* 52W range — always visible when available */}
      {high52w != null && low52w != null && high52w > low52w && quote.price != null && (
        <div className="mt-3">
          <div className="flex items-center gap-2 text-xs font-mono tabular-nums">
            <span className="text-muted shrink-0">{t("range52w")}</span>
            <span className="text-loss shrink-0">{fmt(low52w)}</span>
            <div className="flex-1 relative h-1.5 bg-border rounded-full overflow-hidden">
              <div
                className="absolute inset-y-0 left-0 bg-gradient-to-r from-white/40 to-white/90 rounded-full"
                style={{
                  width: `${Math.min(
                    Math.max(((quote.price - low52w) / (high52w - low52w)) * 100, 2),
                    100
                  )}%`,
                }}
              />
            </div>
            <span className="text-gain shrink-0">{fmt(high52w)}</span>
          </div>
        </div>
      )}

      {/* Details toggle */}
      {hasDetails && (
        <button
          onClick={() => setShowDetails(v => !v)}
          className="mt-3 text-xs text-muted hover:text-white transition-colors flex items-center gap-1"
        >
          Details {showDetails ? "↑" : "↓"}
        </button>
      )}

      {/* Collapsible: order book + PE/PB */}
      {showDetails && (
        <>
          {bidAsk && (
            <div className="mt-4 pt-4 border-t border-white/[0.06]">
              <p className="text-xs text-muted mb-2">{t("orderBook")}</p>
              <div className="space-y-px">
                {askRows.map(([p, v], i) => (
                  <div key={`ask-${i}`} className="grid grid-cols-[auto_1fr_auto] items-center gap-2 text-xs font-mono tabular-nums">
                    <span className="text-muted w-6 text-right">{t("ask")}{5 - i}</span>
                    <div className="relative h-4 bg-[#f85149]/5 rounded-sm overflow-hidden">
                      {v != null && bidAsk.ask1_vol && (
                        <div
                          className="absolute inset-y-0 left-0 bg-[#f85149]/15"
                          style={{ width: `${Math.min((v / (bidAsk.ask1_vol * 3)) * 100, 100)}%` }}
                        />
                      )}
                    </div>
                    <div className="flex gap-3">
                      <span className="text-loss w-16 text-right">{p != null ? p.toFixed(3) : "—"}</span>
                      <span className="text-muted w-10 text-right">{v != null ? v.toLocaleString() : "—"}</span>
                    </div>
                  </div>
                ))}
                <div className="h-px bg-border/60 my-1" />
                {bidRows.map(([p, v], i) => (
                  <div key={`bid-${i}`} className="grid grid-cols-[auto_1fr_auto] items-center gap-2 text-xs font-mono tabular-nums">
                    <span className="text-muted w-6 text-right">{t("bid")}{i + 1}</span>
                    <div className="relative h-4 bg-[#3fb950]/5 rounded-sm overflow-hidden">
                      {v != null && bidAsk.bid1_vol && (
                        <div
                          className="absolute inset-y-0 left-0 bg-[#3fb950]/15"
                          style={{ width: `${Math.min((v / (bidAsk.bid1_vol * 3)) * 100, 100)}%` }}
                        />
                      )}
                    </div>
                    <div className="flex gap-3">
                      <span className="text-gain w-16 text-right">{p != null ? p.toFixed(3) : "—"}</span>
                      <span className="text-muted w-10 text-right">{v != null ? v.toLocaleString() : "—"}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(quote.pe_ratio != null || quote.pb_ratio != null) && (
            <div className="mt-4 pt-4 border-t border-white/[0.06] grid grid-cols-2 gap-3">
              <div>
                <p className="text-xs text-muted mb-0.5">{t("pe")}</p>
                <p className="text-sm font-mono tabular-nums text-white">
                  {quote.pe_ratio != null ? quote.pe_ratio.toFixed(2) : "—"}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted mb-0.5">{t("pb")}</p>
                <p className="text-sm font-mono tabular-nums text-white">
                  {quote.pb_ratio != null ? quote.pb_ratio.toFixed(2) : "—"}
                </p>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
