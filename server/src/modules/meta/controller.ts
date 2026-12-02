import { Router } from 'express';
import { HOLIDAYS, tradingCalendarCoverage, isTradingCalendarStale } from '../../lib/tradingTime.js';

export const metaRouter = Router();

/**
 * 交易日历（公开接口）。
 * 节假日只在服务端维护一份（lib/tradingTime.ts），前端启动时拉取，
 * 用于「15:00 后提交将按下一交易日确认」这类纯展示逻辑，
 * 避免前后端各存一份、改一边忘另一边，最终提示和实际入库日期对不上。
 */
metaRouter.get('/trading-calendar', (_req, res) => {
  const coverage = tradingCalendarCoverage();
  res.json({
    holidays: [...HOLIDAYS].sort(),
    coveredYears: coverage.years,
    stale: isTradingCalendarStale(),
  });
});
