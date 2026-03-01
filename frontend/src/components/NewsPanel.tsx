import { useEffect, useState } from "react";
import { getNews } from "../services/api";
import { useLang } from "../i18n";
import type { NewsItem } from "../types";

interface Props {
  symbol: string;
  market: string;
}

function relativeTime(dateStr: string, lang: string): string {
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const diff = Date.now() - d.getTime();
    const mins = Math.floor(diff / 60_000);
    if (lang === "zh") {
      if (mins < 60) return `${mins}分钟前`;
      const hrs = Math.floor(mins / 60);
      if (hrs < 24) return `${hrs}小时前`;
      return d.toLocaleDateString("zh-CN", { timeZone: "Asia/Shanghai", month: "short", day: "numeric" });
    } else {
      if (mins < 60) return `${mins}m ago`;
      const hrs = Math.floor(mins / 60);
      if (hrs < 24) return `${hrs}h ago`;
      return d.toLocaleDateString("en-US", { timeZone: "Asia/Shanghai", month: "short", day: "numeric" });
    }
  } catch {
    return dateStr;
  }
}

export function NewsPanel({ symbol, market }: Props) {
  const { lang, t } = useLang();
  const [news, setNews] = useState<NewsItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setNews([]);
    setLoading(true);
    getNews(symbol, market, 20, lang)
      .then(setNews)
      .catch(() => setNews([]))
      .finally(() => setLoading(false));
  }, [symbol, market, lang]);

  if (market !== "SSE" && market !== "SZSE") return null;

  return (
    <div className="bg-card border border-border rounded-xl p-4">
      <div className="flex items-center justify-between mb-3">
        <p className="text-xs font-medium text-muted uppercase tracking-wider">{t("news")}</p>
        {lang === "en" && (
          <p className="text-[10px] text-muted/60 italic">{t("newsLang")}</p>
        )}
      </div>

      {loading && (
        <p className="text-muted text-xs py-2">{t("loading")}</p>
      )}

      {!loading && news.length === 0 && (
        <p className="text-muted text-xs py-2">{t("noNews")}</p>
      )}

      <div className="space-y-3">
        {news.map((item, i) => (
          item.url ? (
            <a
              key={i}
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="block group"
            >
              <p className="text-sm text-white/80 group-hover:text-white transition-colors leading-snug line-clamp-2">
                {item.title}
              </p>
              <p className="text-xs text-muted mt-0.5">
                {item.source} · {relativeTime(item.published_at, lang)}
              </p>
            </a>
          ) : (
            <div key={i}>
              <p className="text-sm text-white leading-snug line-clamp-2">{item.title}</p>
              <p className="text-xs text-muted mt-0.5">
                {item.source} · {relativeTime(item.published_at, lang)}
              </p>
            </div>
          )
        ))}
      </div>
    </div>
  );
}
