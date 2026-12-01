/** 图表公共样式（晴空操作台）：白底高对比八色，钴蓝打头 */
export const CHART_COLORS = ['#2e5be6', '#0ea5a0', '#f5a623', '#e5484d', '#f76b15', '#2fa46c', '#8e7ce8', '#d6409f'];

export const AXIS_TEXT = { color: '#51607a', fontSize: 11 };

export const SPLIT_LINE = { lineStyle: { color: '#e8edf5' } };

export const TOOLTIP = {
  backgroundColor: '#ffffff',
  borderColor: '#e4eaf3',
  textStyle: { color: '#0b1220', fontSize: 12 },
  extraCssText: 'box-shadow: 0 8px 24px rgba(11,18,32,0.12); border-radius: 10px;',
} as const;

export function softLine(color: string) {
  return { color, width: 2.2 };
}

export function areaFill(color: string, fromAlpha = 0.22) {
  const hex = Math.round(fromAlpha * 255).toString(16).padStart(2, '0');
  return {
    color: {
      type: 'linear' as const,
      x: 0, y: 0, x2: 0, y2: 1,
      colorStops: [
        { offset: 0, color: `${color}${hex}` },
        { offset: 1, color: `${color}00` },
      ],
    },
  };
}
