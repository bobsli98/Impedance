import { describe, test, expect, afterEach } from 'vitest';
import { setLang } from '../src/i18n';
import { numText, parseNum } from '../src/ui/numText';

afterEach(() => setLang('de'));

describe('typed numbers', () => {
  test('German: the comma is the decimal mark, a point too', () => {
    setLang('de');
    expect(parseNum('1,5')).toBe(1.5);
    expect(parseNum('1.575')).toBe(1.575);
    expect(parseNum('1,000')).toBe(1);
    expect(numText('0,2+0,05')).toBe('0.2+0.05');
  });

  test('English: thousands separators are not read as a decimal comma', () => {
    setLang('en');
    expect(parseNum('1.5')).toBe(1.5);
    expect(parseNum('0,125')).toBe(0.125);
    expect(parseNum('1,5')).toBe(1.5);
    expect(parseNum('1,000.5')).toBe(1000.5);
    // a thousand or one? refused rather than guessed
    expect(numText('1,000')).toBeNull();
    expect(parseNum('12,500')).toBeNaN();
    expect(numText('5mil')).toBe('5mil');
  });

  test('empty or no number', () => {
    expect(parseNum('')).toBeNaN();
    expect(parseNum('  ')).toBeNaN();
    expect(parseNum('abc')).toBeNaN();
  });
});
