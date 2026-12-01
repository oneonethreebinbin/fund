-- 004_alert_metrics_v2.sql —— 提醒指标扩容：连续涨跌天数、距历史新高、近20日累计涨跌、MA5/MA20 交叉
ALTER TABLE alerts DROP CONSTRAINT IF EXISTS alerts_metric_check;
ALTER TABLE alerts ADD CONSTRAINT alerts_metric_check
  CHECK (metric IN ('daily_change', 'drawdown', 'nav', 'ma_deviation', 'volatility20',
                    'streak_down', 'streak_up', 'new_high', 'period_return', 'ma_cross'));
