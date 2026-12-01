import { describe, expect, it } from 'vitest';
import { mapFundType } from '../src/lib/fundType.js';

describe('mapFundType', () => {
  it('指数优先于股票（「指数型-股票」归 index）', () => {
    expect(mapFundType('指数型-股票')).toBe('index');
    expect(mapFundType('股票型')).toBe('equity');
  });

  it('货币、债券、混合各自归类', () => {
    expect(mapFundType('货币型')).toBe('money');
    expect(mapFundType('债券型-混合一级')).toBe('bond');
    expect(mapFundType('混合型-偏股')).toBe('hybrid');
  });

  it('未知文本归 other', () => {
    expect(mapFundType('FOF')).toBe('other');
    expect(mapFundType('')).toBe('other');
  });
});
