import { useLang } from "../i18n";

interface Props {
  open: boolean;
  onClose: () => void;
}

const SECTIONS = [
  {
    en: { title: "What Is a Stock?", items: [
      "A stock is a fractional ownership stake in a company. Buy one share → own a tiny slice of its assets and profits.",
      "Prices move continuously based on supply and demand — driven by earnings, macro news, and investor sentiment.",
      "Profit comes from selling higher than you bought (capital gain), or from dividends (a share of company profits).",
      "Prices can fall to zero. Only invest what you can afford to lose entirely.",
    ]},
    zh: { title: "什么是股票？", items: [
      "股票代表对公司的部分所有权。买入一股，即持有该公司资产和利润的一小部分。",
      "股价因供求关系持续波动——由公司业绩、宏观经济新闻和投资者情绪驱动。",
      "收益来源：高于买入价卖出（资本利得），或收取股息（公司利润分配）。",
      "股价可以跌至零。只投入你能承受全部损失的资金。",
    ]},
  },
  {
    en: { title: "Chinese Exchanges", items: [
      "SSE (Shanghai): large caps, state-owned enterprises. Tickers start with 6 (e.g. 600519).",
      "SZSE (Shenzhen): tech and growth companies. Tickers start with 0 (Main Board) or 3 (ChiNext).",
      "HKEX (Hong Kong): internationally accessible, HKD-denominated. 5-digit tickers.",
      "Trading hours (UTC+8): SSE & SZSE 09:30–11:30, 13:00–15:00. HKEX 09:30–12:00, 13:00–16:00.",
      "ETFs (e.g. 159819) trade like stocks and track an index or sector basket.",
    ]},
    zh: { title: "中国交易所", items: [
      "上交所（沪市）：大型企业、国有企业。代码以6开头（如600519）。",
      "深交所（深市）：科技及成长型企业。代码以0（主板）或3（创业板）开头。",
      "港交所（港股）：国际化市场，港元计价。代码为5位数字。",
      "交易时间（北京时间）：沪深 09:30–11:30、13:00–15:00；港股 09:30–12:00、13:00–16:00。",
      "ETF（如159819）像股票一样交易，追踪指数或行业板块。",
    ]},
  },
  {
    en: { title: "Reading Candlestick Charts", items: [
      "Each candle = one time period. Body = Open to Close. Wicks = High and Low extremes.",
      "🔴 Red candle = price ROSE (closed above open). 🟢 Green candle = price FELL. This is Chinese convention — the opposite of Western charts.",
      "Volume = shares traded. High volume confirms a move has conviction. Low-volume moves are less reliable.",
      "Long body = strong directional move. Small body with long wicks (doji) = indecision between buyers and sellers.",
    ]},
    zh: { title: "读懂K线图", items: [
      "每根K线代表一个时间周期。实体 = 开盘至收盘。影线 = 最高与最低点。",
      "🔴 红色K线 = 价格上涨（收盘高于开盘）。🟢 绿色K线 = 价格下跌。此为A股惯例，与西方图表相反。",
      "成交量 = 已交易股数。高成交量确认行情有效性；低成交量的走势可信度较低。",
      "长实体 = 方向性强。小实体配长影线（十字星）= 多空双方均衡，方向不明。",
    ]},
  },
  {
    en: { title: "Moving Averages (SMA & EMA)", items: [
      "A moving average smooths price noise to reveal the underlying trend direction.",
      "SMA (Simple): plain arithmetic mean of the last N closes. Slow to react.",
      "EMA (Exponential): weights recent prices more heavily. Reacts faster to new information.",
      "Common periods: MA5 (1 week), MA20 (1 month), MA60, MA250 (≈1 trading year).",
      "Golden cross (short MA above long MA) = bullish signal. Death cross = bearish. Both lag — they confirm trends, not predict them.",
    ]},
    zh: { title: "移动平均线（SMA & EMA）", items: [
      "移动平均线通过平滑价格波动来揭示趋势方向。",
      "简单移动平均线（SMA）：过去N根收盘价的算术平均。反应较慢。",
      "指数移动平均线（EMA）：对近期价格赋予更大权重，对新信息反应更快。",
      "常用周期：MA5（1周）、MA20（1月）、MA60、MA250（约1个交易年）。",
      "金叉（短期均线上穿长期）= 看涨信号；死叉 = 看跌信号。均线具有滞后性，用于确认趋势而非预测。",
    ]},
  },
  {
    en: { title: "RSI — Relative Strength Index", items: [
      "RSI measures momentum — how fast and how far prices have moved. Range: 0–100.",
      "Above 70: potentially overbought. A pullback is possible, but markets can stay overbought for weeks.",
      "Below 30: potentially oversold. A bounce is possible, but downtrends can persist.",
      "Around 50 is neutral. In a strong uptrend RSI tends to hold 40–80; in a downtrend, 20–60.",
      "RSI alone is not a buy or sell signal. Use it as context alongside price action.",
    ]},
    zh: { title: "RSI — 相对强弱指数", items: [
      "RSI衡量价格动量——涨跌的速度和幅度。范围：0–100。",
      "高于70：可能超买，回调概率上升，但市场可能持续超买数周。",
      "低于30：可能超卖，反弹概率上升，但下跌趋势可能延续。",
      "50附近为中性区域。强上升趋势中RSI倾向于维持在40–80；下跌趋势中维持在20–60。",
      "RSI单独使用不构成买卖信号，应结合价格走势综合判断。",
    ]},
  },
  {
    en: { title: "MACD", items: [
      "MACD = EMA(12) − EMA(26). Positive value means short-term average is above long-term — bullish.",
      "Signal line = 9-period EMA of the MACD line. Acts as a smoothed trigger.",
      "Histogram = MACD minus Signal. Growing bars above zero = accelerating bullish momentum.",
      "Bullish crossover (MACD crosses above Signal) = potential buy. Bearish crossover = potential sell.",
      "MACD is a lagging indicator — it confirms trends, it does not predict reversals in advance.",
    ]},
    zh: { title: "MACD", items: [
      "MACD = EMA(12) − EMA(26)。正值表示短期均线高于长期，偏多。",
      "信号线 = MACD线的9周期EMA，作为触发参考。",
      "柱状图 = MACD减信号线。零轴上方且柱体增大 = 看涨动能增强。",
      "金叉（MACD上穿信号线）= 潜在买点；死叉 = 潜在卖点。",
      "MACD是滞后指标——用于确认趋势，而非提前预测反转。",
    ]},
  },
  {
    en: { title: "Bollinger Bands", items: [
      "Three lines: middle SMA(20), upper band (SMA + 2σ), lower band (SMA − 2σ).",
      "Bands widen in high volatility. A 'squeeze' (very narrow bands) often precedes a big move.",
      "Price riding the upper band in an uptrend is normal — it does not automatically mean 'sell'.",
      "Price hugging the lower band in a downtrend is also normal — not automatically a buy.",
      "Best used to identify unusual volatility extremes and confirm breakouts, not to time entries alone.",
    ]},
    zh: { title: "布林带", items: [
      "三条线：中轨SMA(20)、上轨（SMA+2σ）、下轨（SMA−2σ）。",
      "波动率高时带宽扩大。带宽极度收窄（布林收口）往往预示大行情来临。",
      "上升趋势中价格沿上轨运行是正常现象，并非自动卖出信号。",
      "下跌趋势中价格沿下轨运行同样正常，并非自动买入信号。",
      "布林带最适合识别异常波动极值和确认突破，而非单独用于择时。",
    ]},
  },
  {
    en: { title: "P/E, P/B & Market Cap", items: [
      "Market Cap = share price × shares outstanding. Total market valuation of the company.",
      "P/E ratio = price ÷ earnings per share. How much you pay per ¥1 of annual profit. High P/E = high growth expectations.",
      "P/B ratio = price ÷ book value per share. P/B < 1 means trading below net asset value — cheap or troubled.",
      "These only have meaning compared to something: sector peers, the stock's own history, or the index average.",
      "Fundamentals explain why a price level makes sense. They don't tell you what the price will do next.",
    ]},
    zh: { title: "市盈率、市净率与总市值", items: [
      "总市值 = 股价 × 总股本，代表市场对公司的整体估值。",
      "市盈率（P/E）= 股价 ÷ 每股收益。每1元年利润你付出的价格。高P/E反映高增长预期。",
      "市净率（P/B）= 股价 ÷ 每股净资产。P/B < 1表示股价低于账面净资产——可能低估或存在问题。",
      "上述指标只有在横向（行业对比）或纵向（历史区间）比较时才有意义。",
      "基本面解释价格水平的合理性，但不预测未来股价走势。",
    ]},
  },
  {
    en: { title: "Order Book", items: [
      "The order book lists all pending buy orders (bids) and sell orders (asks) at each price level.",
      "Bid = highest price any buyer will currently pay. Sell instantly → you receive the bid.",
      "Ask = lowest price any seller will currently accept. Buy instantly → you pay the ask.",
      "Spread = Ask − Bid. Tight spread = liquid market. Wide spread = higher implicit cost to trade.",
      "Large bid/ask depth suggests support/resistance — but orders can be cancelled instantly. Don't over-rely on depth.",
    ]},
    zh: { title: "买卖盘", items: [
      "买卖盘列出各价位的所有挂单——买单（bid）和卖单（ask）。",
      "买一 = 当前最高买入报价。立即卖出则以买一成交。",
      "卖一 = 当前最低卖出报价。立即买入则以卖一成交。",
      "买卖价差 = 卖一 − 买一。价差小 = 流动性好；价差大 = 交易隐性成本高。",
      "大量挂单可能暗示支撑或阻力位，但挂单随时可撤，不可过度依赖盘口深度。",
    ]},
  },
  {
    en: { title: "⚠ Risk Management", items: [
      "This is the most important section. Consistent profits come from managing losses, not from being right often.",
      "Position sizing: risk no more than 1–2% of your total capital on any single trade.",
      "Set a stop-loss before you enter. A 5–8% exit limit prevents a bad trade from becoming catastrophic.",
      "A-shares have a ±10% daily price limit (±20% ChiNext; ±5% ST stocks). Large losses can still accumulate over days.",
      "No leverage unless you fully understand it. A 50% margin position can be wiped out by a 50% price drop.",
      "Diversify across sectors. Ten tech stocks are not ten independent bets.",
      "Keep a trading journal. Record entry reason, target, stop, and outcome. Review it honestly.",
    ]},
    zh: { title: "⚠ 风险管理", items: [
      "这是最重要的一节。稳定盈利来自控制亏损，而非频繁做对。",
      "仓位管理：单笔交易风险不超过总资金的1–2%。",
      "入场前设定止损。5–8%的止损可防止小失误演变成重大损失。",
      "A股涨跌停限制：大多数股票±10%（创业板±20%；ST股±5%）。但连续数日仍可造成重大亏损。",
      "充分了解前不要使用杠杆。50%保证金仓位在股价下跌50%时即可爆仓。",
      "跨行业分散持仓。持有10只科技股并不等于10个独立投注。",
      "坚持写交易日志，记录入场理由、目标价、止损和结果，并定期复盘。",
    ]},
  },
  {
    en: { title: "Interpreting the ML Signal", items: [
      "The model outputs BUY / SELL / HOLD plus a probability (e.g. 73% = bullish in 73% of similar historical conditions).",
      "High probability ≠ guaranteed. A 73% BUY is wrong 27% of the time.",
      "Signals near 50% are noise — conditions are ambiguous. The safest response is to do nothing.",
      "The model does not know about this morning's news, regulatory changes, or fraud. Always check context.",
      "Use the signal as one input among several — confirm against trend, RSI, and any fundamental catalysts.",
    ]},
    zh: { title: "解读ML信号", items: [
      "模型输出买入/卖出/持有信号及概率（如73% = 历史相似条件下73%概率看涨）。",
      "高概率 ≠ 必然。73%买入信号仍有27%的概率出错。",
      "接近50%的信号为噪声——当前形势不明朗，最安全的应对是观望。",
      "模型不了解今晨的突发新闻、监管变化或公司黑天鹅事件，务必结合实时信息判断。",
      "将信号作为综合判断的一个输入，结合趋势、RSI及基本面催化因素共同分析。",
    ]},
  },
  {
    en: { title: "Interpreting the Forecast", items: [
      "The forecast predicts future price with a confidence band — a range where the actual price is likely to fall.",
      "Wider band = more uncertainty. This is honest. Distrust any model giving a single precise price with no range.",
      "Uncertainty grows with time horizon. A 1-day forecast is more reliable than a 10-day one.",
      "Major news after the forecast was generated can invalidate it entirely.",
      "Use the midpoint to set a price target and the lower bound to calibrate your stop-loss — not to predict the exact outcome.",
    ]},
    zh: { title: "解读价格预测", items: [
      "预测给出未来价格及置信区间——实际价格大概率落在该区间内。",
      "区间越宽表示不确定性越高，这是诚实的表现。对给出精确单一价格的模型应保持警惕。",
      "预测时间越长，不确定性越大。1日预测比10日预测更可靠。",
      "预测生成后发生的重大新闻可能完全推翻模型假设。",
      "用预测中位数设定目标价，用下轨校准止损位——而非预测精确结果。",
    ]},
  },
];

export function GuidePanel({ open, onClose }: Props) {
  const { lang } = useLang();

  return (
    <>
      {/* Backdrop */}
      {open && (
        <div
          className="fixed inset-0 bg-black/50 z-40"
          onClick={onClose}
        />
      )}

      {/* Slide-over */}
      <div className={`
        fixed inset-y-0 right-0 z-50 w-full max-w-lg bg-card border-l border-border
        flex flex-col overflow-hidden
        transition-transform duration-250 ease-in-out
        ${open ? "translate-x-0" : "translate-x-full"}
      `}>
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
          <p className="text-sm font-semibold text-white">
            {lang === "en" ? "Stock Market Guide" : "股市入门指南"}
          </p>
          <button
            onClick={onClose}
            className="text-muted hover:text-white transition-colors text-lg leading-none"
            aria-label="Close"
          >
            ×
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6">
          {SECTIONS.map((section, i) => {
            const s = lang === "en" ? section.en : section.zh;
            return (
              <div key={i}>
                <p className="text-xs font-medium text-muted uppercase tracking-wider mb-2">
                  {s.title}
                </p>
                <ul className="space-y-1.5">
                  {s.items.map((item, j) => (
                    <li key={j} className="flex gap-2 text-xs text-white/70 leading-relaxed">
                      <span className="text-muted shrink-0 mt-px">·</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}

          <p className="text-xs text-muted pb-4">
            {lang === "en"
              ? "This guide is educational only and does not constitute financial advice."
              : "本指南仅供教育参考，不构成任何投资建议。"}
          </p>
        </div>
      </div>
    </>
  );
}
