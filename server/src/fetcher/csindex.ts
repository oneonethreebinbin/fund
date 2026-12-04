import { fetchWithRetry } from './eastmoney.js';
import { UpstreamError } from '../lib/errors.js';

const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
  Referer: 'https://www.csindex.com.cn/',
};

/** 中证指数官网每日估值：日期（YYYY-MM-DD）+ 市盈率（官方口径） */
export interface CsiPePoint {
  tradeDate: string;
  pe: number;
}

/** 单次查询按 75 天日历窗分块，避免上游对长区间截断 */
const CHUNK_DAYS = 75;
/** 分块间节流：官网风控对连续快速请求返回 403 */
const CHUNK_DELAY_MS = 500;

function addDays(iso: string, days: number): string {
  return new Date(new Date(`${iso}T00:00:00Z`).getTime() + days * 86400000).toISOString().slice(0, 10);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 拉取中证指数官网单只指数在日期区间内的每日估值（市盈率）。
 * 接口：GET /csindex-home/perf/index-perf?indexCode=&startDate=YYYYMMDD&endDate=YYYYMMDD
 */
export async function fetchCsiIndexPe(indexCode: string, startDate: string, endDate: string): Promise<CsiPePoint[]> {
  const byDate = new Map<string, number>();
  for (let chunkStart = startDate; chunkStart <= endDate; chunkStart = addDays(chunkStart, CHUNK_DAYS)) {
    const chunkEnd = addDays(chunkStart, CHUNK_DAYS - 1) > endDate ? endDate : addDays(chunkStart, CHUNK_DAYS - 1);
    const beg = chunkStart.replace(/-/g, '');
    const end = chunkEnd.replace(/-/g, '');
    const url = `https://www.csindex.com.cn/csindex-home/perf/index-perf?indexCode=${indexCode}&startDate=${beg}&endDate=${end}`;
    const text = await fetchWithRetry(url, 2, UA);
    await sleep(CHUNK_DELAY_MS);
    const data = JSON.parse(text) as {
      code?: string;
      data?: { tradeDate: string; peg?: number | null }[] | null;
    };
    if (data.code !== '200' || !Array.isArray(data.data)) {
      throw new UpstreamError(`中证指数 ${indexCode} 估值接口返回异常`);
    }
    for (const row of data.data) {
      const pe = row.peg;
      if (!row.tradeDate || typeof pe !== 'number' || !Number.isFinite(pe) || pe <= 0) continue;
      const d = `${row.tradeDate.slice(0, 4)}-${row.tradeDate.slice(4, 6)}-${row.tradeDate.slice(6, 8)}`;
      byDate.set(d, pe);
    }
  }
  if (!byDate.size) throw new UpstreamError(`中证指数 ${indexCode} 区间内无估值数据`);
  return [...byDate].map(([tradeDate, pe]) => ({ tradeDate, pe }));
}
