import bcrypt from 'bcryptjs';
import { pool } from '../db/pool.js';
import { runMigrations } from '../db/migrate.js';
import { logger } from '../lib/logger.js';
import { isTradingDate } from '../jobs/runJob.js';

/** 确定性伪随机（可重复执行同结果） */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEMO_FUNDS = [
  { code: '110022', name: '易方达消费行业股票', type: 'equity', manager: '萧楠', company: '易方达基金', drift: 0.00035, vol: 0.013, startNav: 4.2, benchmark: '000300' },
  { code: '161725', name: '招商中证白酒指数(LOF)A', type: 'index', manager: '侯昊', company: '招商基金', drift: 0.0002, vol: 0.016, startNav: 1.1, benchmark: '000300' },
  { code: '005827', name: '易方达蓝筹精选混合', type: 'hybrid', manager: '张坤', company: '易方达基金', drift: 0.0001, vol: 0.012, startNav: 1.6, benchmark: '000300' },
  { code: '519674', name: '银河创新成长混合', type: 'hybrid', manager: '郑巍山', company: '银河基金', drift: 0.0005, vol: 0.018, startNav: 2.9, benchmark: '000905' },
  { code: '110011', name: '易方达中小盘混合', type: 'hybrid', manager: '张坤', company: '易方达基金', drift: 0.00025, vol: 0.013, startNav: 3.4, benchmark: '000905' },
] as const;

const INDUSTRIES = ['食品饮料', '电子', '医药生物', '银行', '电力设备', '计算机', '家用电器', '传媒'];

const DEMO_HOLDINGS: Record<string, { code: string; name: string; industry: string; weight: number }[]> = {
  '110022': [
    { code: '600519', name: '贵州茅台', industry: '食品饮料', weight: 9.8 },
    { code: '000858', name: '五粮液', industry: '食品饮料', weight: 8.9 },
    { code: '603288', name: '海天味业', industry: '食品饮料', weight: 6.2 },
    { code: '000568', name: '泸州老窖', industry: '食品饮料', weight: 5.6 },
    { code: '600887', name: '伊利股份', industry: '食品饮料', weight: 4.8 },
    { code: '600809', name: '山西汾酒', industry: '食品饮料', weight: 4.1 },
    { code: '000596', name: '古井贡酒', industry: '食品饮料', weight: 3.6 },
    { code: '603369', name: '今世缘', industry: '食品饮料', weight: 3.2 },
    { code: '002304', name: '洋河股份', industry: '食品饮料', weight: 2.9 },
    { code: '600690', name: '海尔智家', industry: '家用电器', weight: 2.5 },
  ],
  '161725': [
    { code: '600519', name: '贵州茅台', industry: '食品饮料', weight: 15.2 },
    { code: '000858', name: '五粮液', industry: '食品饮料', weight: 13.8 },
    { code: '000568', name: '泸州老窖', industry: '食品饮料', weight: 9.4 },
    { code: '600809', name: '山西汾酒', industry: '食品饮料', weight: 6.7 },
    { code: '000596', name: '古井贡酒', industry: '食品饮料', weight: 5.3 },
    { code: '002304', name: '洋河股份', industry: '食品饮料', weight: 4.6 },
    { code: '603369', name: '今世缘', industry: '食品饮料', weight: 4.1 },
    { code: '600702', name: '舍得酒业', industry: '食品饮料', weight: 3.5 },
    { code: '000599', name: '青岛啤酒', industry: '食品饮料', weight: 3.2 },
    { code: '603198', name: '迎驾贡酒', industry: '食品饮料', weight: 2.9 },
  ],
  '005827': [
    { code: '600519', name: '贵州茅台', industry: '食品饮料', weight: 9.9 },
    { code: '600036', name: '招商银行', industry: '银行', weight: 8.7 },
    { code: '000333', name: '美的集团', industry: '家用电器', weight: 7.2 },
    { code: '300760', name: '迈瑞医疗', industry: '医药生物', weight: 6.1 },
    { code: '600276', name: '恒瑞医药', industry: '医药生物', weight: 5.4 },
    { code: '000858', name: '五粮液', industry: '食品饮料', weight: 5.0 },
    { code: '601888', name: '中国中免', industry: '商贸零售', weight: 4.3 },
    { code: '002714', name: '牧原股份', industry: '农林牧渔', weight: 3.8 },
    { code: '600690', name: '海尔智家', industry: '家用电器', weight: 3.4 },
    { code: '000651', name: '格力电器', industry: '家用电器', weight: 3.0 },
  ],
  '519674': [
    { code: '002415', name: '海康威视', industry: '计算机', weight: 9.6 },
    { code: '300124', name: '汇川技术', industry: '电力设备', weight: 8.2 },
    { code: '688981', name: '中芯国际', industry: '电子', weight: 7.5 },
    { code: '002049', name: '紫光国微', industry: '电子', weight: 6.8 },
    { code: '300454', name: '深信服', industry: '计算机', weight: 6.0 },
    { code: '688111', name: '金山办公', industry: '计算机', weight: 5.5 },
    { code: '002371', name: '北方华创', industry: '电子', weight: 5.0 },
    { code: '300628', name: '亿联网络', industry: '通信', weight: 4.4 },
    { code: '688008', name: '澜起科技', industry: '电子', weight: 3.9 },
    { code: '002230', name: '科大讯飞', industry: '计算机', weight: 3.5 },
  ],
  '110011': [
    { code: '300750', name: '宁德时代', industry: '电力设备', weight: 9.4 },
    { code: '600519', name: '贵州茅台', industry: '食品饮料', weight: 8.6 },
    { code: '300760', name: '迈瑞医疗', industry: '医药生物', weight: 6.9 },
    { code: '002475', name: '立讯精密', industry: '电子', weight: 6.1 },
    { code: '000333', name: '美的集团', industry: '家用电器', weight: 5.6 },
    { code: '601012', name: '隆基绿能', industry: '电力设备', weight: 4.9 },
    { code: '600036', name: '招商银行', industry: '银行', weight: 4.3 },
    { code: '300014', name: '亿纬锂能', industry: '电力设备', weight: 3.8 },
    { code: '600089', name: '特变电工', industry: '电力设备', weight: 3.3 },
    { code: '002594', name: '比亚迪', industry: '汽车', weight: 3.0 },
  ],
};

const INDEX_DEFS = [
  { code: '000001', name: '上证指数', start: 3100, vol: 0.009 },
  { code: '000300', name: '沪深300', start: 3800, vol: 0.010 },
  { code: '000905', name: '中证500', start: 5600, vol: 0.011 },
  { code: '399006', name: '创业板指', start: 2100, vol: 0.014 },
];

/** 生成 start~today 的交易日序列（回溯 spanDays 天） */
function tradingDays(spanDays: number): Date[] {
  const days: Date[] = [];
  const end = new Date();
  const start = new Date(end.getTime() - spanDays * 86400000);
  for (let t = start.getTime(); t <= end.getTime(); t += 86400000) {
    const d = new Date(t);
    if (isTradingDate(d)) days.push(d);
  }
  return days;
}

async function seed() {
  await runMigrations();
  const rand = mulberry32(20260101);

  // 演示账号：demo / demo123456
  const hash = await bcrypt.hash('demo123456', 10);
  const user = await pool.query<{ id: number }>(
    `INSERT INTO users (username, password_hash, display_name)
     VALUES ('demo', $1, '演示用户')
     ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash
     RETURNING id`,
    [hash]
  );
  const userId = user.rows[0]!.id;

  const days = tradingDays(500);

  // 指数行情
  for (const idx of INDEX_DEFS) {
    let close = idx.start;
    const rows: [string, string, string, string, string][] = [];
    for (const d of days) {
      const changePct = (rand() - 0.48) * 2 * idx.vol * 100;
      close = close * (1 + changePct / 100);
      rows.push([idx.code, idx.name, d.toISOString().slice(0, 10), close.toFixed(4), changePct.toFixed(4)]);
    }
    for (const [code, name, date, c, chg] of rows) {
      await pool.query(
        `INSERT INTO index_quotes (index_code, index_name, trade_date, close, change_pct)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (index_code, trade_date) DO NOTHING`,
        [code, name, date, c, chg]
      );
    }
  }

  // 基金与净值
  for (const fund of DEMO_FUNDS) {
    await pool.query(
      `INSERT INTO funds (code, name, type, manager, company) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, manager = EXCLUDED.manager, company = EXCLUDED.company`,
      [fund.code, fund.name, fund.type, fund.manager, fund.company]
    );
    await pool.query(
      `INSERT INTO fund_benchmarks (fund_code, index_code, effective_from) VALUES ($1, $2, '2020-01-01')
       ON CONFLICT (fund_code, index_code, effective_from) DO NOTHING`,
      [fund.code, fund.benchmark]
    );

    let nav = fund.startNav;
    let accum = nav;
    const navRows: [string, string, string, string][] = [];
    for (const d of days) {
      const r = (rand() - 0.47) * 2 * fund.vol + fund.drift;
      nav = nav * (1 + r);
      accum = accum * (1 + r);
      const navDate = d.toISOString().slice(0, 10);
      navRows.push([navDate, nav.toFixed(4), accum.toFixed(4), (r * 100).toFixed(4)]);
    }
    // 最后一日制造一个明显波动，方便演示提醒
    const last = navRows[navRows.length - 1]!;
    const bigMove = (rand() > 0.5 ? 1 : -1) * (2.8 + rand() * 1.5);
    navRows[navRows.length - 1] = [
      last[0],
      (Number(last[1]) * (1 + bigMove / 100)).toFixed(4),
      (Number(last[2]) * (1 + bigMove / 100)).toFixed(4),
      bigMove.toFixed(4),
    ];
    for (const [date, unit, acc, ret] of navRows) {
      await pool.query(
        `INSERT INTO fund_nav (fund_code, nav_date, unit_nav, accum_nav, daily_return, source, source_updated_at, fetched_at, parser_version)
         VALUES ($1, $2, $3, $4, $5, 'seed:fixture', $2, now(), 'seed-v1')
         ON CONFLICT (fund_code, nav_date) DO NOTHING`,
        [fund.code, date, unit, acc, ret]
      );
    }

    // 重仓股（两个报告期快照，便于比较调仓动向）
    const holdings = DEMO_HOLDINGS[fund.code] ?? [];
    const reportDates = [new Date(Date.now() - 190 * 86400000).toISOString().slice(0, 10), new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)];
    for (const reportDate of reportDates) {
      for (const h of holdings) {
        const jitter = reportDate === reportDates[0] ? 0 : (rand() - 0.5) * 1.2; // 上一期略有不同
        await pool.query(
          `INSERT INTO fund_stock_holdings (fund_code, stock_code, stock_name, industry, weight, report_date)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (fund_code, report_date, stock_code) DO NOTHING`,
          [fund.code, h.code, h.name, h.industry, Math.max(0.5, h.weight + jitter).toFixed(2), reportDate]
        );
      }
    }
  }

  // 演示交易流水（仅在无流水时写入，保证幂等）
  const txCount = await pool.query('SELECT COUNT(*)::int AS c FROM transactions WHERE user_id = $1', [userId]);
  if (txCount.rows[0]!.c === 0) {
    const demoTx = [
      { fundCode: '110022', type: 'buy', shares: 2000, amount: 8000, fee: 8, offsetDays: 420 },
      { fundCode: '110022', type: 'buy', shares: 1500, amount: 6600, fee: 6.6, offsetDays: 180 },
      { fundCode: '161725', type: 'buy', shares: 10000, amount: 11200, fee: 11.2, offsetDays: 380 },
      { fundCode: '161725', type: 'cash_dividend', shares: 0.000001, amount: 320, fee: 0, offsetDays: 120 },
      { fundCode: '005827', type: 'buy', shares: 5000, amount: 7800, fee: 7.8, offsetDays: 300 },
      { fundCode: '005827', type: 'sell', shares: 1200, amount: 2050, fee: 2.05, offsetDays: 90 },
      { fundCode: '519674', type: 'buy', shares: 3000, amount: 9200, fee: 9.2, offsetDays: 260 },
      { fundCode: '519674', type: 'reinvest_dividend', shares: 86.4, amount: 0, fee: 0, offsetDays: 150 },
      { fundCode: '110011', type: 'buy', shares: 2000, amount: 7100, fee: 7.1, offsetDays: 200 },
    ];
    for (const tx of demoTx) {
      const d = new Date(Date.now() - tx.offsetDays * 86400000).toISOString().slice(0, 10);
      await pool.query(
        `INSERT INTO transactions (user_id, fund_code, type, shares, amount, fee, trade_date, settle_date, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7, '演示数据')`,
        [userId, tx.fundCode, tx.type, tx.shares, tx.amount, tx.fee, d]
      );
    }
  }

  // 演示提醒规则（仅在无规则时写入）
  const alertCount = await pool.query('SELECT COUNT(*)::int AS c FROM alerts WHERE user_id = $1', [userId]);
  if (alertCount.rows[0]!.c === 0) {
    const demoAlerts = [
      { fundCode: '110022', metric: 'daily_change', direction: 'above', threshold: 3 },
      { fundCode: '161725', metric: 'drawdown', direction: 'above', threshold: 15 },
      { fundCode: '005827', metric: 'daily_change', direction: 'below', threshold: 2 },
      { fundCode: '519674', metric: 'nav', direction: 'below', threshold: 2.5 },
    ];
    for (const a of demoAlerts) {
      await pool.query(
        `INSERT INTO alerts (user_id, fund_code, metric, direction, threshold) VALUES ($1, $2, $3, $4, $5)`,
        [userId, a.fundCode, a.metric, a.direction, a.threshold]
      );
    }
  }

  logger.info('种子数据写入完成：demo / demo123456');
  await pool.end();
}

seed().catch((err) => {
  logger.error({ err }, '种子数据写入失败');
  process.exit(1);
});
