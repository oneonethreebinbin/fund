import { pool } from '../../db/pool.js';
import { logger } from '../../lib/logger.js';
import { mapFundType } from '../../lib/fundType.js';
import {
  fetchFundCatalog, fetchFundRank,
  type FundCatalogItem, type FundRankResult, type RankSort,
} from '../../fetcher/eastmoney.js';
import type { FundCatalogItemDTO, FundSearchResultDTO, HotFundItemDTO, HotFundListDTO } from '../../contracts/index.js';

/** 内存缓存：榜单 10 分钟（交易时段内足够新），全量目录 24 小时 */
const RANK_TTL_MS = 10 * 60 * 1000;
const CATALOG_TTL_MS = 24 * 60 * 60 * 1000;
const rankCache = new Map<string, { at: number; data: FundRankResult }>();
let catalogCache: { at: number; items: FundCatalogItem[] } | null = null;

async function getRank(ft: string, sort: RankSort, pageIndex: number, pageSize: number): Promise<FundRankResult> {
  const key = `${ft}:${sort}:${pageIndex}:${pageSize}`;
  const hit = rankCache.get(key);
  if (hit && Date.now() - hit.at < RANK_TTL_MS) return hit.data;
  try {
    const data = await fetchFundRank(ft, sort, pageIndex, pageSize);
    // 空榜单不写缓存：上游临时拒绝时不至于把空结果钉住 10 分钟
    if (data.items.length > 0) rankCache.set(key, { at: Date.now(), data });
    return data;
  } catch (err) {
    // 抓取失败时回退过期旧缓存，大屏不至于直接空白
    if (hit) {
      logger.warn({ err }, '基金排行抓取失败，回退旧缓存');
      return hit.data;
    }
    throw err;
  }
}

async function getCatalog(): Promise<FundCatalogItem[]> {
  if (catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache.items;
  const items = await fetchFundCatalog();
  catalogCache = { at: Date.now(), items };
  return items;
}

/** 已监测基金代码集合（榜单/检索都要标注「已监测」，避免重复添加） */
async function monitoredCodes(): Promise<Set<string>> {
  const { rows } = await pool.query<{ code: string }>('SELECT code FROM funds WHERE archived_at IS NULL');
  return new Set(rows.map((r) => r.code));
}

export const discoveryService = {
  /** 热门榜：东财排行 + 目录补类型 + 已监测标注。榜单为公开历史收益数据，仅展示不推荐 */
  async hotFunds(ft: string, sort: RankSort, pageIndex: number, pageSize: number): Promise<HotFundListDTO> {
    const page = Math.max(1, Math.trunc(Number(pageIndex)) || 1);
    const size = Math.min(50, Math.max(1, Math.trunc(Number(pageSize)) || 20));
    const [rank, monitored, catalog] = await Promise.all([
      getRank(ft, sort, page, size),
      monitoredCodes(),
      getCatalog().catch((err) => {
        // 目录只为补类型文本，失败时榜单仍可用（typeText 留空）
        logger.warn({ err }, '基金目录抓取失败，榜单类型留空');
        return [] as FundCatalogItem[];
      }),
    ]);
    const typeMap = new Map(catalog.map((c) => [c.code, c.typeText]));

    const items: HotFundItemDTO[] = rank.items.map((r) => {
      const typeText = typeMap.get(r.code) ?? null;
      return {
        code: r.code,
        name: r.name,
        type: typeText ? mapFundType(typeText) : 'other',
        typeText,
        navDate: r.navDate,
        unitNav: r.unitNav,
        dayPct: r.dayPct,
        w1Pct: r.w1Pct,
        m1Pct: r.m1Pct,
        m3Pct: r.m3Pct,
        m6Pct: r.m6Pct,
        y1Pct: r.y1Pct,
        ytdPct: r.ytdPct,
        fee: r.fee,
        inMonitor: monitored.has(r.code),
      };
    });

    return { sort, page: rank.pageIndex, total: rank.total, updatedAt: rank.fetchedAt, items };
  },

  /** 全量基金库检索：代码前缀 / 名称 / 拼音（缩写与全拼）匹配，按类型过滤 */
  async searchFunds(key: string, type: string | null, pageIndex: number, pageSize: number): Promise<FundSearchResultDTO> {
    const [catalog, monitored] = await Promise.all([getCatalog(), monitoredCodes()]);
    const q = key.trim().toLowerCase();

    const matched = catalog.filter((c) => {
      if (type && mapFundType(c.typeText) !== type) return false;
      if (!q) return true;
      return c.code.startsWith(q) || c.name.includes(key.trim()) || c.pinyin.startsWith(q) || c.pinyinFull.includes(q);
    });

    // 显式转数字：分页参数是 query string，`start + pageSize` 一旦拼接成字符串
    // 就会变成 slice(20, '2020') 这种越界上界，一次返回整库
    const size = Math.min(50, Math.max(1, Math.trunc(Number(pageSize)) || 20));
    const page = Math.max(1, Math.trunc(Number(pageIndex)) || 1);
    const start = (page - 1) * size;
    const items: FundCatalogItemDTO[] = matched.slice(start, start + size).map((c) => ({
      code: c.code,
      name: c.name,
      type: mapFundType(c.typeText),
      typeText: c.typeText,
      inMonitor: monitored.has(c.code),
    }));

    return { page, pageSize: size, total: matched.length, items };
  },
};
