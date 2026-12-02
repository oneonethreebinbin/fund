/** 指数日线差异计算（纯函数，无 DB / 环境依赖，可单测） */

export interface IndexPointLite {
  indexCode: string;
  indexName: string;
  tradeDate: string;
  close: number;
  changePct: number | null;
}

/**
 * 计算需要写入的点：日期缺失（新增）或收盘价发生变化（修正）。
 * 收盘价按 NUMERIC(12,4) 口径取 4 位小数后比较，避免上游多给小数位导致的每日无谓重写。
 * 返回待 upsert 的点（保持输入顺序）；无变化时返回空数组。
 * 每日任务据此只写差异行，同时天然补齐历史空洞。
 */
export function diffIndexPoints(
  incoming: IndexPointLite[],
  existing: Map<string, string> // tradeDate -> close（DB close::text，含 4 位小数）
): IndexPointLite[] {
  return incoming.filter((p) => {
    const key = p.close.toFixed(4);
    const prev = existing.get(p.tradeDate);
    if (prev === undefined) return true;
    return prev !== key;
  });
}
