import { describe, expect, it } from 'vitest';
import { splitUnit } from '../src/lib/format';

describe('splitUnit', () => {
  it('splits a number from its unit', () => {
    expect(splitUnit('32.02Mb/s')).toEqual({ number: '32.02', unit: 'Mb/s' });
    expect(splitUnit('1,138 ms')).toEqual({ number: '1,138', unit: 'ms' });
    expect(splitUnit('20.1초')).toEqual({ number: '20.1', unit: '초' });
    expect(splitUnit('5.06×')).toEqual({ number: '5.06', unit: '×' });
  });

  it('keeps the sign of a change', () => {
    expect(splitUnit('+0.01초/초')).toEqual({ number: '+0.01', unit: '초/초' });
    expect(splitUnit('-0.4s/s')).toEqual({ number: '-0.4', unit: 's/s' });
  });

  it('keeps plain numbers and text whole', () => {
    expect(splitUnit('56')).toEqual({ number: '56', unit: '' });
    expect(splitUnit('–')).toEqual({ number: '–', unit: '' });
  });

  it('keeps extra text after the number in the unit', () => {
    expect(splitUnit('3 (1)')).toEqual({ number: '3', unit: '(1)' });
  });
});
