import type { Response } from 'express';
import { pool } from '../db/pool.js';
import { logger } from '../lib/logger.js';
import { fetchIndexQuotes, fetchStockQuotes } from '../fetcher/tencent.js';
import { isTradingSession } from '../jobs/runJob.js';
import type { LiveQuote } from '../fetcher/tencent.js';

export interface MarketIndexQuote {
  indexCode: string;
  indexName: string;
  close: number;
  changePct: number;
}

export interface MarketFundEstimate {
  fundCode: string;
  estChangePct: number;
  coveragePct: number;
}

export interface MarketSnapshot {
  asOf: string;
  indices: MarketIndexQuote[];
  funds: MarketFundEstimate[];
}

interface HoldingRow {
  fundCode: string;
  stockCode: string;
  weight: number;
}

const TICK_MS = 3000;
const HEARTBEAT_MS = 25_000;
const HOLDINGS_TTL_MS = 5 * 60 * 1000;
const SNAPSHOT_STALE_MS = 5 * 60 * 1000;

/**
 * 行情中枢：交易时段每 3 秒拉一次指数与重仓股快照，计算盘中估算并推送给所有 SSE 连接。
 * 只有存在订阅者时才启动定时器；无连接即停止，避免空转。
 * 这里不写库：落库仍由 worker 的 fetch-intraday 每分钟完成，两边互不影响。
 */
class MarketHub {
  private clients = new Set<Response>();
  private timer: NodeJS.Timeout | null = null;
  private heartbeat: NodeJS.Timeout | null = null;
  private snapshot: MarketSnapshot | null = null;
  private snapshotAt = 0;
  private busy = false;
  private holdings: HoldingRow[] = [];
  private holdingsAt = 0;
  /** 连续失败次数与冷却截止时间：上游限流时指数退避，避免越失败越猛打 */
  private failStreak = 0;
  private cooldownUntil = 0;

  subscribe(res: Response): () => void {
    this.clients.add(res);
    res.write(': connected\n\n');
    if (this.snapshot) this.send(res, this.snapshot);
    if (!this.snapshot || Date.now() - this.snapshotAt > SNAPSHOT_STALE_MS) void this.tick(true);
    this.ensureTimers();
    return () => {
      this.clients.delete(res);
      if (!this.clients.size) this.stopTimers();
    };
  }

  private ensureTimers() {
    if (!this.heartbeat) {
      this.heartbeat = setInterval(() => this.ping(), HEARTBEAT_MS);
    }
    if (!this.timer) {
      this.timer = setInterval(() => void this.tick(), TICK_MS);
    }
  }

  private stopTimers() {
    if (this.timer) clearInterval(this.timer);
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.timer = null;
    this.heartbeat = null;
  }

  /** 进程优雅停机时主动断开所有 SSE 客户端，让 server.close() 能立即返回 */
  closeAll() {
    for (const res of this.clients) {
      try {
        res.end();
      } catch {
        /* 客户端已断开 */
      }
    }
    this.clients.clear();
    this.stopTimers();
    this.snapshot = null;
    this.snapshotAt = 0;
  }

  private ping() {
    for (const res of this.clients) {
      try {
        res.write(': ping\n\n');
      } catch {
        this.clients.delete(res);
      }
    }
    if (!this.clients.size) this.stopTimers();
  }

  private send(res: Response, snapshot: MarketSnapshot) {
    res.write(`event: market\ndata: ${JSON.stringify(snapshot)}\n\n`);
  }

  private broadcast(snapshot: MarketSnapshot) {
    const frame = `event: market\ndata: ${JSON.stringify(snapshot)}\n\n`;
    for (const res of this.clients) {
      try {
        res.write(frame);
      } catch {
        this.clients.delete(res);
      }
    }
  }

  private async loadHoldings(): Promise<HoldingRow[]> {
    if (this.holdings.length && Date.now() - this.holdingsAt < HOLDINGS_TTL_MS) return this.holdings;
    const { rows } = await pool.query<{ fund_code: string; stock_code: string; weight: string }>(
      `SELECT h.fund_code, h.stock_code, h.weight::text
       FROM fund_stock_holdings h
       WHERE (h.fund_code, h.report_date) IN (
         SELECT fund_code, MAX(report_date) FROM fund_stock_holdings GROUP BY fund_code
       )`
    );
    this.holdings = rows.map((r) => ({ fundCode: r.fund_code, stockCode: r.stock_code, weight: Number(r.weight) }));
    this.holdingsAt = Date.now();
    return this.holdings;
  }

  /**
   * 拉取一轮行情。force=false 时仅在交易时段执行（定时器用）；
   * force=true 用于订阅建立时的首次补数，收盘后也能拿到最新收盘价。
   */
  async tick(force = false): Promise<void> {
    if (!force && !isTradingSession()) return;
    if (!force && Date.now() < this.cooldownUntil) return;
    if (this.busy) return;
    this.busy = true;
    try {
      const holdings = await this.loadHoldings();
      const codes = [...new Set(holdings.map((h) => h.stockCode))];
      const [indices, quotes] = await Promise.all([
        fetchIndexQuotes(),
        codes.length ? fetchStockQuotes(codes) : Promise.resolve(new Map<string, LiveQuote>()),
      ]);

      const byFund = new Map<string, HoldingRow[]>();
      for (const h of holdings) {
        const list = byFund.get(h.fundCode) ?? [];
        list.push(h);
        byFund.set(h.fundCode, list);
      }
      const funds: MarketFundEstimate[] = [];
      for (const [fundCode, rows] of byFund) {
        let weighted = 0;
        let coverage = 0;
        for (const h of rows) {
          const q = quotes.get(h.stockCode);
          if (!q) continue;
          weighted += h.weight * q.changePct;
          coverage += h.weight;
        }
        if (coverage > 0) funds.push({ fundCode, estChangePct: weighted / 100, coveragePct: coverage });
      }

      const snapshot: MarketSnapshot = {
        asOf: new Date().toISOString(),
        indices: indices.map((q) => ({ indexCode: q.code, indexName: q.name, close: q.price, changePct: q.changePct })),
        funds,
      };
      this.snapshot = snapshot;
      this.snapshotAt = Date.now();
      this.failStreak = 0;
      this.cooldownUntil = 0;
      this.broadcast(snapshot);
    } catch (err) {
      this.failStreak += 1;
      const delay = Math.min(TICK_MS * 2 ** Math.min(this.failStreak, 5), 60_000);
      this.cooldownUntil = Date.now() + delay;
      // 只在首次和每 5 次失败时记录，避免 3 秒一条日志刷屏
      if (this.failStreak === 1 || this.failStreak % 5 === 0) {
        logger.warn({ err, failStreak: this.failStreak, retryInSec: Math.round(delay / 1000) }, '行情推送刷新失败，进入退避');
      }
    } finally {
      this.busy = false;
    }
  }
}

export const marketHub = new MarketHub();
