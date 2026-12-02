-- 005_drop_position_snapshots.sql —— 删除从未被使用的持仓快照表。
-- 持仓由交易流水实时投影（见 src/lib/ledger.ts 的 buildLedgers/summarizeLedgers），
-- position_snapshots 定义后无任何读写，属于死 schema。
DROP TABLE IF EXISTS position_snapshots;
