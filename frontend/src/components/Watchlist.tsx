import { useEffect, useRef, useState } from "react";
import {
  addToWatchlist,
  createWatchlist,
  deleteWatchlist,
  getWatchlists,
  removeFromWatchlist,
} from "../services/api";
import { useLang } from "../i18n";
import type { Quote, SearchResult, Watchlist as WatchlistType, WsMessage } from "../types";
import { useWebSocket } from "../hooks/useWebSocket";

interface Props {
  onSelectStock: (symbol: string, market: string, name?: string) => void;
  selectedSymbol?: string;
  onActiveChange?: (id: string | null) => void;
  className?: string;
}

export function Watchlist({ onSelectStock, selectedSymbol, onActiveChange, className }: Props) {
  const { lang, t } = useLang();
  const [watchlists, setWatchlists] = useState<WatchlistType[]>([]);
  const [activeId, setActiveId]     = useState<string | null>(null);
  const [quotes, setQuotes]         = useState<Record<string, Quote>>({});
  const [newName, setNewName]       = useState("");
  const [creating, setCreating]     = useState(false);
  const [focusedIdx, setFocusedIdx] = useState(-1);
  const listRef = useRef<HTMLDivElement>(null);
  const { subscribe, onMessage } = useWebSocket();

  const activeWl = watchlists.find((w) => w.id === activeId);

  const changeActiveId = (id: string | null) => {
    setActiveId(id);
    onActiveChange?.(id);
  };

  const sortedItems = [...(activeWl?.items ?? [])].sort((a, b) => {
    const aPct = quotes[a.symbol]?.change_pct ?? -Infinity;
    const bPct = quotes[b.symbol]?.change_pct ?? -Infinity;
    return bPct - aPct;
  });

  useEffect(() => {
    getWatchlists().then((wls) => {
      setWatchlists(wls);
      if (wls.length > 0) changeActiveId(wls[0].id);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const symbols = watchlists.flatMap((w) => w.items.map((i) => i.symbol));
    if (symbols.length > 0) subscribe(symbols);
  }, [watchlists, subscribe]);

  useEffect(() => {
    const unsub = onMessage((msg: WsMessage) => {
      if (msg.type === "quote" && msg.symbol && msg.data) {
        setQuotes((prev) => ({ ...prev, [msg.symbol!]: msg.data as Quote }));
      }
    });
    return unsub;
  }, [onMessage]);

  useEffect(() => { setFocusedIdx(-1); }, [activeId]);

  const handleCreate = async () => {
    if (!newName.trim()) return;
    const wl = await createWatchlist(newName.trim());
    setWatchlists((prev) => [...prev, wl]);
    changeActiveId(wl.id);
    setNewName("");
    setCreating(false);
  };

  const handleDelete = async (id: string) => {
    await deleteWatchlist(id);
    setWatchlists((prev) => prev.filter((w) => w.id !== id));
    if (activeId === id) changeActiveId(watchlists.find(w => w.id !== id)?.id ?? null);
  };

  const handleRemoveItem = async (watchlistId: string, symbol: string) => {
    await removeFromWatchlist(watchlistId, symbol);
    setWatchlists((prev) =>
      prev.map((w) =>
        w.id === watchlistId
          ? { ...w, items: w.items.filter((i) => i.symbol !== symbol) }
          : w
      )
    );
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const items = sortedItems;
    if (!items.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setFocusedIdx((i) => {
        const next = Math.min(i + 1, items.length - 1);
        (listRef.current?.children[next] as HTMLElement | undefined)?.scrollIntoView({ block: "nearest" });
        return next;
      });
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setFocusedIdx((i) => {
        const next = Math.max(i - 1, 0);
        (listRef.current?.children[next] as HTMLElement | undefined)?.scrollIntoView({ block: "nearest" });
        return next;
      });
    } else if (e.key === "Enter" && focusedIdx >= 0 && focusedIdx < items.length) {
      const item = items[focusedIdx];
      onSelectStock(item.symbol, item.market, item.display_name ?? undefined);
    }
  };

  return (
    <aside
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className={`w-56 bg-card border-r border-white/[0.06] flex flex-col focus:outline-none ${className ?? ""}`}
    >
      {/* Header */}
      <div className="px-4 pt-4 pb-3 border-b border-white/[0.06]">
        <div className="flex items-center justify-between mb-3">
          <span className="text-[10px] font-semibold tracking-widest uppercase text-muted/60">{t("watchlist")}</span>
          <button
            onClick={() => setCreating(true)}
            className="text-muted hover:text-white transition-colors text-lg leading-none"
            title={t("newWatchlist")}
          >
            +
          </button>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-1">
          {watchlists.map((wl) => (
            <button
              key={wl.id}
              onClick={() => changeActiveId(wl.id)}
              className={`text-xs px-2.5 py-1 rounded-md transition-colors ${
                wl.id === activeId
                  ? "bg-white/10 text-white font-medium"
                  : "text-muted hover:text-white"
              }`}
            >
              {wl.name}
            </button>
          ))}
        </div>

        {creating && (
          <div className="mt-2.5 flex gap-1.5">
            <input
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleCreate();
                if (e.key === "Escape") setCreating(false);
              }}
              placeholder={t("listNamePlaceholder")}
              className="flex-1 bg-surface border border-border rounded-md px-2.5 py-1.5 text-xs text-white
                         placeholder-muted focus:outline-none focus:border-white/30"
            />
            <button
              onClick={handleCreate}
              className="text-xs px-3 py-1.5 bg-white/15 text-white rounded-md font-medium"
            >
              {t("add")}
            </button>
          </div>
        )}
      </div>

      {/* Items */}
      <div ref={listRef} className="flex-1 overflow-y-auto py-1">
        {activeWl && sortedItems.length === 0 && (
          <p className="text-muted text-xs px-4 py-6 text-center leading-relaxed">
            {t("emptyWatchlist")}
          </p>
        )}
        {sortedItems.map((item, idx) => {
          const q = quotes[item.symbol];
          const isSelected = item.symbol === selectedSymbol;
          const isFocused  = idx === focusedIdx;
          const changePct  = q?.is_stale ? null : (q?.change_pct ?? null);
          const isFlat     = changePct != null && Math.abs(changePct) < 0.005;
          const isGain     = !isFlat && (changePct ?? 0) > 0;

          return (
            <div
              key={item.id}
              onClick={() => onSelectStock(item.symbol, item.market, item.display_name ?? undefined)}
              className={`group flex items-center justify-between px-4 py-2.5 cursor-pointer transition-colors border-l-2 ${
                isSelected ? "bg-white/[0.06] border-white/20" : isFocused ? "bg-white/[0.04] border-transparent" : "hover:bg-white/[0.04] border-transparent"
              }`}
            >
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-sm font-medium text-white leading-tight">{item.symbol}</span>
                <span className="text-xs text-muted truncate">
                  {lang === "en"
                    ? (q?.name_en ?? item.display_name ?? q?.name ?? item.market)
                    : (item.display_name ?? q?.name ?? item.market)}
                </span>
              </div>
              <div className="flex flex-col items-end gap-0.5 ml-2 shrink-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-mono tabular-nums text-white">
                    {q?.price != null ? q.price.toFixed(2) : "—"}
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveItem(activeWl!.id, item.symbol);
                    }}
                    className="invisible group-hover:visible text-muted hover:text-[#f85149] transition-colors text-base leading-none"
                    title="Remove"
                  >
                    ×
                  </button>
                </div>
                {changePct != null && (
                  <span className={`text-xs font-mono tabular-nums ${isFlat ? "text-muted" : isGain ? "text-gain" : "text-loss"}`}>
                    {isFlat ? "" : isGain ? "+" : ""}{changePct.toFixed(2)}%
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Footer */}
      {activeWl && (
        <div className="px-4 py-3 border-t border-white/[0.06]">
          <button
            onClick={() => handleDelete(activeWl.id)}
            className="text-xs text-muted hover:text-[#f85149] transition-colors"
          >
            {t("deleteList")} "{activeWl.name}"
          </button>
        </div>
      )}
    </aside>
  );
}

export async function addItemToActiveWatchlist(
  watchlistId: string,
  result: SearchResult
): Promise<void> {
  await addToWatchlist(watchlistId, result.symbol, result.market, result.name);
}
