import { useEffect, useState } from "react";
import { createAlert, deleteAlert, getAlerts } from "../services/api";
import { useLang } from "../i18n";
import type { AlertOut } from "../types";

interface Props {
  symbol: string;
  market: string;
  displayName?: string;
  currentPrice?: number;
}

export function AlertPanel({ symbol, market, displayName, currentPrice }: Props) {
  const { t } = useLang();
  const [alerts, setAlerts]     = useState<AlertOut[]>([]);
  const [creating, setCreating] = useState(false);
  const [threshold, setThreshold] = useState(currentPrice?.toFixed(2) ?? "");
  const [alertType, setAlertType] = useState<"above" | "below">("above");
  const [email, setEmail]       = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError]       = useState<string | null>(null);

  useEffect(() => {
    getAlerts(symbol).then(setAlerts).catch(console.error);
  }, [symbol]);

  useEffect(() => {
    if (currentPrice != null && !creating) {
      setThreshold(currentPrice.toFixed(2));
    }
  }, [currentPrice, creating]);

  const handleCreate = async () => {
    const price = parseFloat(threshold);
    if (isNaN(price) || price <= 0) { setError(t("invalidPrice")); return; }
    if (!email.includes("@")) { setError(t("invalidEmail")); return; }
    setSubmitting(true);
    setError(null);
    try {
      const alert = await createAlert({
        symbol, market, display_name: displayName, alert_type: alertType, threshold: price, email,
      });
      setAlerts(prev => [alert, ...prev]);
      setCreating(false);
      setThreshold(currentPrice?.toFixed(2) ?? "");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to create alert");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    await deleteAlert(id).catch(console.error);
    setAlerts(prev => prev.filter(a => a.id !== id));
  };

  return (
    <div className="bg-card border border-border rounded-xl p-4">
      <div className="flex items-center justify-between mb-3">
        <p className="text-xs font-medium text-muted uppercase tracking-wider">{t("alerts")}</p>
        {!creating && (
          <button
            onClick={() => { setCreating(true); setError(null); }}
            className="text-xs text-muted hover:text-white transition-colors"
          >
            {t("newAlert")}
          </button>
        )}
      </div>

      {/* Create form */}
      {creating && (
        <div className="mb-4 space-y-2">
          <div className="flex gap-1.5">
            <select
              value={alertType}
              onChange={e => setAlertType(e.target.value as "above" | "below")}
              className="bg-surface border border-border rounded-md px-2 py-1.5 text-xs text-white focus:outline-none focus:border-white/30"
            >
              <option value="above">{t("above")}</option>
              <option value="below">{t("below")}</option>
            </select>
            <input
              type="number"
              value={threshold}
              onChange={e => setThreshold(e.target.value)}
              placeholder={t("pricePlaceholder")}
              className="flex-1 bg-surface border border-border rounded-md px-2.5 py-1.5 text-xs text-white
                         placeholder-muted focus:outline-none focus:border-white/30 font-mono"
            />
          </div>
          <input
            type="email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            placeholder={t("emailPlaceholder")}
            className="w-full bg-surface border border-border rounded-md px-2.5 py-1.5 text-xs text-white
                       placeholder-muted focus:outline-none focus:border-white/30"
          />
          {error && <p className="text-xs text-[#f85149]">{error}</p>}
          <div className="flex gap-1.5">
            <button
              onClick={handleCreate}
              disabled={submitting}
              className="flex-1 text-xs py-1.5 bg-white/15 text-white rounded-md font-medium disabled:opacity-50"
            >
              {submitting ? "…" : t("setAlert")}
            </button>
            <button
              onClick={() => { setCreating(false); setError(null); }}
              className="text-xs px-3 py-1.5 text-muted hover:text-white border border-border rounded-md"
            >
              {t("cancel")}
            </button>
          </div>
        </div>
      )}

      {/* Alert list */}
      {alerts.length === 0 && !creating && (
        <p className="text-xs text-muted text-center py-3">{t("noAlerts")}</p>
      )}
      <div className="space-y-1.5">
        {alerts.map(alert => (
          <div
            key={alert.id}
            className={`flex items-center justify-between text-xs px-2.5 py-2 rounded-md border ${
              alert.triggered
                ? "border-white/20 bg-white/5"
                : "border-border"
            }`}
          >
            <div className="flex items-center gap-2">
              <span className={alert.alert_type === "above" ? "text-gain" : "text-loss"}>
                {alert.alert_type === "above" ? "↑" : "↓"}
              </span>
              <span className="font-mono tabular-nums text-white">{alert.threshold.toFixed(2)}</span>
              {alert.triggered && <span className="text-white text-xs">{t("triggered")}</span>}
            </div>
            <button
              onClick={() => handleDelete(alert.id)}
              className="text-muted hover:text-[#f85149] transition-colors leading-none"
              title="Remove"
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
