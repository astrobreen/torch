import { useLang } from "../i18n";
import type { IndicatorResult } from "../types";

interface Props {
  indicators: IndicatorResult | null;
}

function lastValue(values: (number | null)[]): number | null {
  for (let i = values.length - 1; i >= 0; i--) {
    if (values[i] != null) return values[i];
  }
  return null;
}

function Row({ label, value, unit = "", colorClass = "text-white" }: {
  label: string; value: number | null | undefined; unit?: string; colorClass?: string;
}) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-xs text-muted">{label}</span>
      <span className={`text-sm font-mono tabular-nums ${colorClass}`}>
        {value != null ? `${value.toFixed(2)}${unit}` : "—"}
      </span>
    </div>
  );
}

export function IndicatorPanel({ indicators }: Props) {
  const { t } = useLang();
  if (!indicators) return null;

  const smaEntries = Object.entries(indicators.sma).map(([p, v]) => ({ label: `SMA ${p}`, value: lastValue(v) }));
  const emaEntries = Object.entries(indicators.ema).map(([p, v]) => ({ label: `EMA ${p}`, value: lastValue(v) }));
  const rsiVal     = indicators.rsi ? lastValue(indicators.rsi) : null;
  const macdVal    = indicators.macd ? lastValue(indicators.macd.macd_line) : null;
  const signalVal  = indicators.macd ? lastValue(indicators.macd.signal_line) : null;
  const histVal    = indicators.macd ? lastValue(indicators.macd.histogram) : null;
  const bbUpper    = indicators.bb ? lastValue(indicators.bb.upper) : null;
  const bbLower    = indicators.bb ? lastValue(indicators.bb.lower) : null;

  return (
    <div className="bg-card border border-border rounded-xl p-4">
      <p className="text-xs font-medium text-muted uppercase tracking-wider mb-3">{t("indicators")}</p>
      <div className="space-y-2">
        {[...smaEntries, ...emaEntries].map(({ label, value }) => (
          <Row key={label} label={label} value={value} />
        ))}

        {rsiVal != null && (
          <>
            <div className="border-t border-border mt-2 pt-2" />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted">RSI (14)</span>
              <span className={`text-sm font-mono tabular-nums font-medium ${
                rsiVal >= 70 ? "text-gain" : rsiVal <= 30 ? "text-loss" : "text-white"
              }`}>
                {rsiVal.toFixed(1)}
                {rsiVal >= 70 && <span className="text-xs ml-1 font-sans font-normal">{t("ob")}</span>}
                {rsiVal <= 30 && <span className="text-xs ml-1 font-sans font-normal">{t("os")}</span>}
              </span>
            </div>
          </>
        )}

        {macdVal != null && (
          <>
            <div className="border-t border-border mt-2 pt-2" />
            <Row label={t("macd")} value={macdVal} />
            <Row label={t("signal")} value={signalVal} />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted">{t("histogram")}</span>
              {(() => {
                const isFlat = histVal != null && Math.abs(histVal) < 0.005;
                const color = histVal == null || isFlat ? "white" : histVal >= 0 ? "#f85149" : "#3fb950";
                const display = histVal == null ? "—" : isFlat ? "0.00" : `${histVal >= 0 ? "+" : ""}${histVal.toFixed(2)}`;
                return <span className="text-sm font-mono tabular-nums" style={{ color }}>{display}</span>;
              })()}
            </div>
          </>
        )}

        {bbUpper != null && (
          <>
            <div className="border-t border-border mt-2 pt-2" />
            <Row label={t("bbUpper")} value={bbUpper} />
            <Row label={t("bbLower")} value={bbLower} />
          </>
        )}
      </div>
    </div>
  );
}
