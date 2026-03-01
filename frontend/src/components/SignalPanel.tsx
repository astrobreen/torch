import { useLang } from "../i18n";
import type { SignalResult } from "../types";

interface Props {
  signal: SignalResult | null;
}

const SIGNAL_STYLE = {
  BUY:  { text: "text-gain", bg: "bg-gain/10",  border: "border-gain/20"  },
  HOLD: { text: "text-muted", bg: "bg-muted/10", border: "border-muted/20" },
  SELL: { text: "text-loss",  bg: "bg-loss/10",  border: "border-loss/20"  },
} as const;

export function SignalPanel({ signal }: Props) {
  const { lang, t } = useLang();

  if (!signal) {
    return (
      <div className="bg-card border border-border rounded-xl p-4">
        <p className="text-xs font-medium text-muted uppercase tracking-wider mb-3">{t("mlSignal")}</p>
        <p className="text-xs text-muted">{lang === "zh" ? "数据不足，无法生成信号" : "Insufficient data to generate signal"}</p>
      </div>
    );
  }

  const style = SIGNAL_STYLE[signal.signal as keyof typeof SIGNAL_STYLE] ?? SIGNAL_STYLE.HOLD;
  const pUp = signal.probability;            // 0–1 probability price rises
  const pPct = Math.round(pUp * 100);
  const isZh = lang === "zh";

  // Plain-English explanation of the signal
  const explanation = isZh
    ? `模型预测下一交易周期价格${pUp >= 0.5 ? "上涨" : "下跌"}的概率为 ${pPct}%`
    : `Model estimates a ${pPct}% chance the price ${pUp >= 0.5 ? "rises" : "falls"} next period`;

  // Rename raw feature names to readable labels
  const featureLabels: Record<string, string> = {
    ret1:          isZh ? "日收益" : "1D Return",
    ret5:          isZh ? "5日收益" : "5D Return",
    ret10:         isZh ? "10日收益" : "10D Return",
    ret20:         isZh ? "20日收益" : "20D Return",
    rsi:           "RSI",
    macd:          "MACD",
    sma5_20:       isZh ? "5/20均线" : "SMA 5/20",
    sma20_60:      isZh ? "20/60均线" : "SMA 20/60",
    price_vs_sma20: isZh ? "价格/20均" : "Price/SMA20",
    bb_b:          isZh ? "布林位置" : "BB %B",
    volatility:    isZh ? "波动率" : "Volatility",
    vol_ratio:     isZh ? "成交量比" : "Vol Ratio",
    williams_r:    isZh ? "威廉指标" : "Williams %R",
    atr_ratio:     isZh ? "ATR比率" : "ATR Ratio",
    obv_trend:     isZh ? "OBV趋势" : "OBV Trend",
  };
  const topFeatures = Object.entries(signal.feature_importance).slice(0, 5);

  return (
    <div className="bg-card border border-border rounded-xl p-4">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <p className="text-xs font-medium text-muted uppercase tracking-wider">{t("mlSignal")}</p>
        <span className="text-xs text-muted">{signal.model}</span>
      </div>

      {/* Signal badge */}
      <div className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border mb-3 ${style.bg} ${style.border}`}>
        <span className={`text-base font-semibold ${style.text}`}>{signal.signal}</span>
      </div>

      {/* Plain-English explanation */}
      <p className="text-xs text-muted leading-relaxed mb-4">{explanation}</p>

      {/* Single probability bar: Bearish ←——→ Bullish */}
      <div className="mb-4">
        <div className="flex justify-between text-xs text-muted mb-1">
          <span>{isZh ? "看跌" : "Bearish"}</span>
          <span className="font-mono tabular-nums text-white">{pPct}%</span>
          <span>{isZh ? "看涨" : "Bullish"}</span>
        </div>
        <div className="relative h-2 bg-border rounded-full overflow-hidden">
          {/* Background: red left half, green right half */}
          <div className="absolute inset-y-0 left-0 w-1/2 bg-loss/20 rounded-l-full" />
          <div className="absolute inset-y-0 right-0 w-1/2 bg-gain/20 rounded-r-full" />
          {/* Filled portion */}
          <div
            className={`absolute inset-y-0 left-0 rounded-full transition-all ${pUp >= 0.5 ? "bg-gain" : "bg-loss"}`}
            style={{ width: `${pPct}%` }}
          />
          {/* Midpoint marker */}
          <div className="absolute inset-y-0 left-1/2 w-px bg-border/80" />
        </div>
      </div>

      {/* Model accuracy */}
      <div className="grid grid-cols-2 gap-2 text-xs pb-3 border-b border-border">
        <div>
          <p className="text-muted mb-0.5">{isZh ? "模型准确率" : "Accuracy"}</p>
          <p className="font-mono tabular-nums text-white">{(signal.val_accuracy * 100).toFixed(1)}%</p>
        </div>
        <div>
          <p className="text-muted mb-0.5">{isZh ? "均衡得分" : "Balance"}</p>
          <p className="font-mono tabular-nums text-white">{(signal.val_f1 * 100).toFixed(1)}%</p>
        </div>
      </div>

      {/* Top drivers */}
      {topFeatures.length > 0 && (
        <div className="mt-3">
          <p className="text-xs text-muted mb-2">{isZh ? "主要驱动因素" : "Key drivers"}</p>
          <div className="space-y-1.5">
            {topFeatures.map(([name, imp]) => (
              <div key={name} className="flex items-center gap-2">
                <span className="text-muted text-xs w-24 shrink-0 truncate">
                  {featureLabels[name] ?? name}
                </span>
                <div className="flex-1 h-0.5 bg-border rounded-full overflow-hidden">
                  <div className="h-full bg-white/50 rounded-full" style={{ width: `${(imp * 100).toFixed(1)}%` }} />
                </div>
                <span className="text-muted text-xs font-mono tabular-nums w-9 text-right">
                  {(imp * 100).toFixed(0)}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
