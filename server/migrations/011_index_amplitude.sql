-- 指数日线补振幅（%）：东财 K 线 f58 =（最高-最低）/前收盘，衡量日内波动
ALTER TABLE index_quotes ADD COLUMN IF NOT EXISTS amplitude NUMERIC(8,4);
