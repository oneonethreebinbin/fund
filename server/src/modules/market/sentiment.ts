import { pool } from '../../db/pool.js';
import type { MarketSentimentDTO, SentimentComponentDTO, SentimentLevel } from '../../contracts/index.js';

interface QuoteRow {
  trade_date: Date;
  close: string;
}

const clamp = (v: number): number => Math.min(100, Math.max(0, v));

/** Wilder 平滑 RSI(14)：输入按交易日升序的收盘价 */
function rsi(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i]! - closes[i - 1]!;
    if (diff > 0) gain += diff;
    else loss -= diff;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i]! - closes[i - 1]!;
    avgGain = (avgGain * (period - 1) + Math.max(diff, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-diff, 0)) / period;
  }
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

interface SentimentBreakdown {
  score: number;
  momentumPct: number;
  momentumScore: number;
  volAnnualPct: number;
  volatilityScore: number;
  rsiVal: number;
}

/** 以 closes 末位为「当日」计算三项子指标并加权为 0-100 情绪分；只依赖收盘价序列，历史任意一天可复算 */
function scoreAt(closes: number[]): SentimentBreakdown | null {
  if (closes.length < 21) return null;
  const window = closes.slice(-21); // 21 个点 → 20 段涨跌
  const momentumPct = (window[20]! / window[0]! - 1) * 100;
  const rets: number[] = [];
  for (let i = 1; i < window.length; i++) rets.push(window[i]! / window[i - 1]! - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1);
  const volAnnualPct = Math.sqrt(variance * 244) * 100;
  /* RSI 多取些样本点做 Wilder 平滑（14 期 + 平滑预热） */
  const rsiVal = rsi(closes.slice(-35));
  if (rsiVal === null) return null;

  /* 固定标尺映射（50=中性），不追高不抄底，只反映价格状态的客观位置 */
  const momentumScore = clamp(50 + (momentumPct / 8) * 50); // ±8% 满格
  const volatilityScore = clamp(100 - (volAnnualPct - 10) * 5); // 年化 10% 满分、30% 零分
  const score = Math.round((momentumScore + volatilityScore + rsiVal) / 3);
  return { score, momentumPct, momentumScore, volAnnualPct, volatilityScore, rsiVal };
}

function levelOf(score: number): { level: SentimentLevel; label: string } {
  if (score <= 20) return { level: 'extreme_fear', label: '极度恐慌' };
  if (score <= 40) return { level: 'fear', label: '恐慌' };
  if (score <= 60) return { level: 'neutral', label: '中性' };
  if (score <= 80) return { level: 'greed', label: '贪婪' };
  return { level: 'extreme_greed', label: '极度贪婪' };
}

function componentsOf(b: SentimentBreakdown): SentimentComponentDTO[] {
  return [
    { key: 'momentum', label: '20日动量', value: `${b.momentumPct.toFixed(2)}%`, score: Math.round(b.momentumScore) },
    { key: 'volatility', label: '20日波动率（年化）', value: `${b.volAnnualPct.toFixed(1)}%`, score: Math.round(b.volatilityScore) },
    { key: 'rsi', label: 'RSI(14)', value: b.rsiVal.toFixed(0), score: Math.round(b.rsiVal) },
  ];
}

const EMPTY: MarketSentimentDTO = {
  asOf: null,
  score: null,
  level: 'neutral',
  levelLabel: '暂无数据',
  components: [],
  history: [],
  note: '情绪值为沪深300公开收盘行情的客观统计（动量/波动率/RSI），不构成投资建议',
};

export const marketSentimentService = {
  /** 恐贪指数（自算）：全部来自 index_quotes 里沪深300的真实收盘价，无第三方情绪源依赖 */
  async get(): Promise<MarketSentimentDTO> {
    const { rows } = await pool.query<QuoteRow>(
      `SELECT trade_date, close::text FROM index_quotes
       WHERE index_code = '000300' ORDER BY trade_date DESC LIMIT 750`
    );
    if (rows.length < 21) return EMPTY;

    /* DESC 取最近 750 个交易日，反转回升序供滚动窗口计算 */
    rows.reverse();

    const dates = rows.map((r) => new Date(r.trade_date).toISOString().slice(0, 10));
    const closes = rows.map((r) => Number(r.close));

    const history: { date: string; score: number }[] = [];
    let last: { date: string; breakdown: SentimentBreakdown } | null = null;
    for (let i = 20; i < closes.length; i++) {
      /* 每天只需末尾 35 个点的窗口，避免整段重算 */
      const from = Math.max(0, i - 34);
      const b = scoreAt(closes.slice(from, i + 1));
      if (!b) continue;
      history.push({ date: dates[i]!, score: b.score });
      last = { date: dates[i]!, breakdown: b };
    }

    const current = history.slice(-60);
    if (!last) return EMPTY;
    const { level, label } = levelOf(last.breakdown.score);
    return {
      asOf: last.date,
      score: last.breakdown.score,
      level,
      levelLabel: label,
      components: componentsOf(last.breakdown),
      history: current,
      note: EMPTY.note,
    };
  },
};
