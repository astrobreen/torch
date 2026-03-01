import { createContext, useContext } from "react";

export type Lang = "en" | "zh";

export const STRINGS = {
  en: {
    appName: "Torch",
    tagline: "Select a stock to get started",
    taglineSub: "Search by ticker or name · SSE · SZSE · HKEX",
    loading: "Loading…",
    searchPlaceholder: "Search ticker or name…",
    recent: "Recent",
    noResults: "No results for",
    langToggle: "EN",
    // Market status
    aOpen: "A Open",   aClosed: "A Closed",
    hkOpen: "HK Open", hkClosed: "HK Closed",
    // Intervals
    interval1s: "1s",
    interval1m: "1m",   interval5m: "5m",  interval15m: "15m",
    interval30m: "30m", interval1h: "1h",
    interval1D: "1D",   interval1W: "1W",
    interval1M: "1M",   interval1Y: "1Y",  intervalALL: "All",
    // PriceCard
    orderBook: "Order Book",
    bid: "Bid", ask: "Ask",
    open: "Open", high: "High", low: "Low", prev: "Prev",
    volume: "Volume", turnover: "Turnover", mktCap: "Mkt Cap",
    pe: "P/E (TTM)", pb: "P/B",
    closed: "Closed",
    // Chart toolbar
    lin: "Lin", log: "Log",
    vol: "Vol", sma: "SMA", ema: "EMA", bb: "BB",
    // IndicatorPanel
    indicators: "Indicators",
    ob: "OB", os: "OS",
    macd: "MACD", signal: "Signal", histogram: "Histogram",
    bbUpper: "BB Upper", bbLower: "BB Lower",
    // SignalPanel
    mlSignal: "ML Signal",
    valAccuracy: "Val. Accuracy", valF1: "Val. F1",
    // PredictionPanel
    forecast: "Forecast",
    nextCandle: "Next candle",
    candlesAhead: "candles ahead",
    projectedMove: "Projected move",
    ciWidth: "90% CI width",
    // AlertPanel
    alerts: "Alerts",
    newAlert: "+ New",
    above: "Above", below: "Below",
    setAlert: "Set Alert", cancel: "Cancel",
    noAlerts: "No alerts set",
    triggered: "Triggered",
    emailPlaceholder: "Email for notification",
    pricePlaceholder: "Price",
    invalidPrice: "Enter a valid price",
    invalidEmail: "Enter a valid email",
    // Watchlist
    watchlist: "Watchlist",
    newWatchlist: "New watchlist",
    listNamePlaceholder: "List name…",
    add: "Add",
    emptyWatchlist: "Search and select a stock to add it here",
    deleteList: "Delete",
    range52w: "52W Range",
    // News
    news: "News",
    noNews: "No recent news",
    newsLang: "Content sourced in Chinese",
    // Comparison
    compare: "Compare",
    clearCompare: "Clear",
    // Guide
    guide: "Guide",
  },
  zh: {
    appName: "炬火",
    tagline: "选择股票开始",
    taglineSub: "按代码或名称搜索 · 沪市 · 深市 · 港股",
    loading: "加载中…",
    searchPlaceholder: "搜索代码或名称…",
    recent: "最近",
    noResults: "无结果：",
    langToggle: "ZH",
    // Market status
    aOpen: "沪市 开",   aClosed: "沪市 休",
    hkOpen: "港股 开", hkClosed: "港股 休",
    // Intervals
    interval1s: "1秒",
    interval1m: "1分",   interval5m: "5分",  interval15m: "15分",
    interval30m: "30分", interval1h: "1时",
    interval1D: "1日",   interval1W: "1周",
    interval1M: "1月",   interval1Y: "1年",  intervalALL: "全部",
    // PriceCard
    orderBook: "买卖盘",
    bid: "买", ask: "卖",
    open: "今开", high: "最高", low: "最低", prev: "昨收",
    volume: "成交量", turnover: "成交额", mktCap: "总市值",
    pe: "市盈率", pb: "市净率",
    closed: "闭市",
    // Chart toolbar
    lin: "线性", log: "对数",
    vol: "量", sma: "均", ema: "指均", bb: "布林",
    // IndicatorPanel
    indicators: "技术指标",
    ob: "超买", os: "超卖",
    macd: "MACD", signal: "信号线", histogram: "柱状",
    bbUpper: "布林上轨", bbLower: "布林下轨",
    // SignalPanel
    mlSignal: "ML 信号",
    valAccuracy: "验证准确率", valF1: "验证 F1",
    // PredictionPanel
    forecast: "价格预测",
    nextCandle: "下一根K线",
    candlesAhead: "根K线后",
    projectedMove: "预期涨幅",
    ciWidth: "90% 置信区间",
    // AlertPanel
    alerts: "价格预警",
    newAlert: "+ 新建",
    above: "高于", below: "低于",
    setAlert: "设置预警", cancel: "取消",
    noAlerts: "暂无预警",
    triggered: "已触发",
    emailPlaceholder: "通知邮箱",
    pricePlaceholder: "价格",
    invalidPrice: "请输入有效价格",
    invalidEmail: "请输入有效邮箱",
    // Watchlist
    watchlist: "自选股",
    newWatchlist: "新建列表",
    listNamePlaceholder: "列表名称…",
    add: "添加",
    emptyWatchlist: "搜索并选择股票以添加",
    deleteList: "删除",
    range52w: "52周区间",
    // News
    news: "新闻",
    noNews: "暂无新闻",
    newsLang: "",
    // Comparison
    compare: "对比",
    clearCompare: "清除",
    // Guide
    guide: "指南",
  },
} as const;

export type TKey = keyof typeof STRINGS.en;
export type TFn = (key: TKey) => string;

export function makeTFn(lang: Lang): TFn {
  return (key) => (STRINGS[lang] as Record<string, string>)[key] ?? key;
}

export const LangContext = createContext<{ lang: Lang; t: TFn }>({
  lang: "en",
  t: makeTFn("en"),
});

export function useLang(): { lang: Lang; t: TFn } {
  return useContext(LangContext);
}
