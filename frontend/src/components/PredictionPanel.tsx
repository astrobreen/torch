import { useLang } from "../i18n";
import type { PredictionResult } from "../types";

interface Props {
  predictions: PredictionResult | null;
}

export function PredictionPanel({ predictions }: Props) {
  const { t } = useLang();
  if (!predictions || predictions.predictions.length === 0) return null;

  const first = predictions.predictions[0];
  const last  = predictions.predictions[predictions.predictions.length - 1];
  const direction = last.value >= first.value ? "up" : "down";
  const changePct = (((last.value - first.value) / first.value) * 100).toFixed(2);
  const ciWidth   = last.upper != null && last.lower != null
    ? (last.upper - last.lower).toFixed(3)
    : null;

  return (
    <div className="bg-card border border-border rounded-xl p-4">
      <div className="flex items-center justify-between mb-3">
        <p className="text-xs font-medium text-muted uppercase tracking-wider">{t("forecast")}</p>
        <span className="text-xs text-muted">{predictions.model}</span>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted">{t("nextCandle")}</span>
          <span className="text-sm font-mono tabular-nums text-[#e3b341]">{first.value.toFixed(3)}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted">{predictions.horizon} {t("candlesAhead")}</span>
          <span className="text-sm font-mono tabular-nums text-[#e3b341]">{last.value.toFixed(3)}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted">{t("projectedMove")}</span>
          <span className={`text-sm font-mono tabular-nums font-medium ${direction === "up" ? "text-gain" : "text-loss"}`}>
            {direction === "up" ? "+" : ""}{changePct}%
          </span>
        </div>
        {ciWidth && (
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted">{t("ciWidth")}</span>
            <span className="text-sm font-mono tabular-nums text-white">±{(parseFloat(ciWidth) / 2).toFixed(3)}</span>
          </div>
        )}
      </div>
    </div>
  );
}
