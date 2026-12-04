/** 指数/估值指标的悬停解释文案，Dashboard 与 Monitor 两个视图共用一套口径 */

export type MetricTipKey = 'amount' | 'turnover' | 'amplitude' | 'volumeRatio' | 'pe' | 'earningsYield' | 'bondYield' | 'erp';

export const METRIC_TIP_CONTENT: Record<MetricTipKey, { title: string; body: string; scale?: string }> = {
  amount: {
    title: '额 = 成交额',
    body: '今天该指数内所有股票成交的总金额，衡量市场「花了多少钱」在买卖；数字越大越活跃。',
  },
  turnover: {
    title: '换手率',
    body: '今天成交的股票占全部流通股票的比例，越高说明筹码交换越频繁、交易越活跃。',
  },
  amplitude: {
    title: '振幅',
    body: '今天最高点相对最低点的波动幅度（按昨收计算），越大说明盘中上蹿下跳越剧烈。',
  },
  volumeRatio: {
    title: '量比',
    body: '今天每分钟平均成交额 ÷ 前 5 个交易日每分钟平均成交额，衡量今天比近期更热闹还是更冷清。盘中按已交易分钟数折算，收盘后为全天口径。',
    scale: '≥1.5 显著放量 · 1.2–1.5 放量 · 0.8–1.2 平量 · ≤0.8 缩量。放量上涨=资金进场；放量下跌=恐慌抛售。',
  },
  pe: {
    title: '市盈率 PE',
    body: '按当前价格和最近一年盈利，理论上多少年回本；来自中证指数官网的官方每日口径，越低代表估值越便宜。',
  },
  earningsYield: {
    title: '盈利收益率',
    body: '市盈率的倒数（1/PE），可以理解为「按当前盈利买下整个指数的年化回报」。',
  },
  bondYield: {
    title: '10 年期国债收益率',
    body: '无风险利率的锚，来自中国货币网的中债国债收益率曲线；买债券大概能拿到的年化收益。',
  },
  erp: {
    title: '股债利差 ERP',
    body: '盈利收益率 − 10 年期国债收益率，衡量「股票相对债券多出来的补偿」。数值越高，股票相对债券越有吸引力；历史分位越高说明当前越接近历史便宜区间。',
    scale: '分位 = 当前值在已积累历史中「≤ 当前值」的占比，样本 ≥ 120 天才展示。',
  },
};
