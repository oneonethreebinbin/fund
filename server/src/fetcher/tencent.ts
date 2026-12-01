import { UpstreamError } from '../lib/errors.js';

/** 盘中最新行情：指数与个股共用 */
export interface LiveQuote {
  code: string;
  name: string;
  price: number;
  changePct: number;
}

const QUOTE_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
  Referer: 'https://gu.qq.com/',
};

/** 腾讯行情返回 GBK 编码，按 GBK 解码避免中文名乱码 */
async function fetchGbk(url: string, retries = 2): Promise<string> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch(url, { signal: controller.signal, headers: QUOTE_HEADERS });
      if (!res.ok) throw new UpstreamError(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      return new TextDecoder('gbk').decode(buf);
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 300 * 2 ** attempt));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? new UpstreamError(lastErr.message) : new UpstreamError('unknown');
}

/** 解析腾讯行情文本：v_sh600519="1~贵州茅台~600519~价格~昨收~...~涨跌幅~..." */
export function parseTencentQuotes(text: string): LiveQuote[] {
  const out: LiveQuote[] = [];
  const re = /v_([a-z]{2}\d+)="([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    const parts = match[2]!.split('~');
    const code = parts[2]?.trim();
    const price = Number(parts[3]);
    const changePct = Number(parts[32]);
    if (!code || !Number.isFinite(price) || price <= 0 || !Number.isFinite(changePct)) continue;
    out.push({ code, name: parts[1] ? parts[1].replace(/\s+/g, '') : code, price, changePct });
  }
  return out;
}

function indexSymbol(code: string): string {
  return `${code.startsWith('399') ? 'sz' : 'sh'}${code}`;
}

/** 个股代码 → 腾讯行情符号：5 位为港股，6/9 开头为沪市，其余深市 */
function stockSymbol(code: string): string {
  if (code.length === 5) return `hk${code}`;
  return `${code.startsWith('6') || code.startsWith('9') ? 'sh' : 'sz'}${code}`;
}

/** 指数盘中最新点位（交易时段内随行情变化） */
export async function fetchIndexQuotes(codes = ['000001', '000300', '000905', '399006']): Promise<LiveQuote[]> {
  const text = await fetchGbk(`https://qt.gtimg.cn/q=${codes.map(indexSymbol).join(',')}`);
  const quotes = parseTencentQuotes(text);
  if (!quotes.length) throw new UpstreamError('指数行情为空');
  return quotes;
}

/** 个股盘中最新价与涨跌幅（按代码索引） */
export async function fetchStockQuotes(codes: string[]): Promise<Map<string, LiveQuote>> {
  const result = new Map<string, LiveQuote>();
  const batchSize = 50;
  for (let i = 0; i < codes.length; i += batchSize) {
    const chunk = codes.slice(i, i + batchSize);
    const text = await fetchGbk(`https://qt.gtimg.cn/q=${chunk.map(stockSymbol).join(',')}`);
    for (const q of parseTencentQuotes(text)) result.set(q.code, q);
  }
  return result;
}
