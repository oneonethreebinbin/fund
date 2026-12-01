/** NUMERIC 从 pg 取出为字符串；这里集中处理数值序列化口径 */
export type Decimal = string;

/** 保留 4 位小数的十进制字符串 */
export function toDecimal(value: number, digits = 4): Decimal {
  return value.toFixed(digits);
}

/** 安全转数字；非法输入返回 null */
export function toNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}
