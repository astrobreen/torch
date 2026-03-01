import { useCallback, useEffect, useRef, useState } from "react";
import { searchStocks } from "../services/api";
import { useLang } from "../i18n";
import type { SearchResult } from "../types/index";

const RECENT_KEY = "juhuo:recent";
const MAX_RECENT = 5;

function loadRecent(): SearchResult[] {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as SearchResult[]; }
  catch { return []; }
}

interface Props {
  onSelect: (result: SearchResult) => void;
}

export function StockSearch({ onSelect }: Props) {
  const { lang, t } = useLang();
  const [query, setQuery]     = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen]       = useState(false);
  const [focused, setFocused] = useState(false);
  const [recents, setRecents] = useState<SearchResult[]>(loadRecent);
  const debounceRef  = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const search = useCallback(async (q: string) => {
    if (q.trim().length < 1) {
      setResults([]);
      setOpen(false);
      return;
    }
    setLoading(true);
    try {
      const r = await searchStocks(q);
      setResults(r.slice(0, 12));
      setOpen(true);
    } catch {
      setResults([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => search(query), 300);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [query, search]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setFocused(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const handleSelect = (r: SearchResult) => {
    const updated = [r, ...recents.filter((x) => x.symbol !== r.symbol)].slice(0, MAX_RECENT);
    setRecents(updated);
    localStorage.setItem(RECENT_KEY, JSON.stringify(updated));
    setQuery("");
    setOpen(false);
    setFocused(false);
    setResults([]);
    onSelect(r);
  };

  const showRecents = focused && query.length === 0 && recents.length > 0;
  const showResults = open && results.length > 0;
  const showEmpty   = open && query.length > 0 && results.length === 0 && !loading;

  return (
    <div ref={containerRef} className="relative w-full max-w-xs">
      <div className="relative">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          placeholder={t("searchPlaceholder")}
          className="w-full bg-surface border border-border rounded-lg px-3.5 py-2 text-sm text-white
                     placeholder-muted focus:outline-none focus:border-white/30 transition-colors"
        />
        {loading && (
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-muted text-xs">…</span>
        )}
      </div>

      {/* Recent searches */}
      {showRecents && !showResults && (
        <ul className="absolute z-50 w-full mt-1.5 bg-card border border-border rounded-xl overflow-hidden shadow-2xl">
          <li className="px-4 py-2 text-xs text-muted font-medium uppercase tracking-wider">{t("recent")}</li>
          {recents.map((r) => (
            <li
              key={`recent-${r.symbol}`}
              onMouseDown={(e) => { e.preventDefault(); handleSelect(r); }}
              className="flex items-center justify-between px-4 py-2.5 hover:bg-border/40 cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="text-white text-sm font-mono tabular-nums w-16 shrink-0">{r.symbol}</span>
                <span className="text-white text-sm truncate">
                  {lang === "en" ? (r.name_en ?? r.name) : r.name}
                </span>
              </div>
              <span className="text-muted text-xs shrink-0 ml-2">{r.market}</span>
            </li>
          ))}
        </ul>
      )}

      {/* Search results */}
      {showResults && (
        <ul className="absolute z-50 w-full mt-1.5 bg-card border border-border rounded-xl overflow-hidden shadow-2xl">
          {results.map((r) => (
            <li
              key={`${r.symbol}-${r.market}`}
              onClick={() => handleSelect(r)}
              className="flex items-center justify-between px-4 py-2.5 hover:bg-border/40 cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="text-white text-sm font-mono tabular-nums w-16 shrink-0">{r.symbol}</span>
                <span className="text-white text-sm truncate">
                  {lang === "en" ? (r.name_en ?? r.name) : r.name}
                </span>
              </div>
              <span className="text-muted text-xs shrink-0 ml-2">{r.market}</span>
            </li>
          ))}
        </ul>
      )}

      {showEmpty && (
        <div className="absolute z-50 w-full mt-1.5 bg-card border border-border rounded-xl px-4 py-3 text-muted text-sm shadow-2xl">
          {t("noResults")} "{query}"
        </div>
      )}
    </div>
  );
}
