/** 指数日线差异计算（纯函数，无 DB / 环境依赖，可单测） */

export interface IndexPointLite {
  indexCode: string;
  indexName: string;
  tradeDate: string;
  close: number;
  changePct: number | null;
  /** 成交额（元），上游缺失为 null */
  amount: number | null;
  /** 换手率（%），上游缺失为 null */
  turnoverRate: number | null;
  /** 振幅（%），上游缺失为 null */
  amplitude: number | null;
}

/** 库内一行快照的文本口径（与 NUMERIC 精度一致），null 字段传 null/undefined */
export interface IndexExistingParts {
  close: string;
  amount?: string | null;
  turnoverRate?: string | null;
  amplitude?: string | null;
}

export type IndexExistingKey = string;

/** 由库内 close::text、amount::text、turnover_rate::text、amplitude::text 拼出 diff 比对键 */
export function indexExistingKey(parts: IndexExistingParts): IndexExistingKey {
  return `${parts.close}|${parts.amount ?? ''}|${parts.turnoverRate ?? ''}|${parts.amplitude ?? ''}`;
}

function incomingKey(p: IndexPointLite): string {
  // 按 NUMERIC 口径取小数后比较，避免上游多给小数位导致的每日无谓重写
  return indexExistingKey({
    close: p.close.toFixed(4),
    amount: p.amount === null ? '' : p.amount.toFixed(2),
    turnoverRate: p.turnoverRate === null ? '' : p.turnoverRate.toFixed(4),
    amplitude: p.amplitude === null ? '' : p.amplitude.toFixed(4),
  });
}

/**
 * 计算需要写入的点：日期缺失（新增）、收盘价/成交额/换手率/振幅发生变化（修正）。
 * 返回待 upsert 的点（保持输入顺序）；无变化时返回空数组。
 * 每日任务据此只写差异行，同时天然补齐历史空洞（含新增列的存量回填）。
 */
export function diffIndexPoints(
  incoming: IndexPointLite[],
  existing: Map<string, IndexExistingKey> // tradeDate -> indexExistingKey
): IndexPointLite[] {
  return incoming.filter((p) => existing.get(p.tradeDate) !== incomingKey(p));
}
