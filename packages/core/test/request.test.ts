import { describe, expect, it } from 'vitest';
import { hasRequestOptions, NO_REQUEST_OPTIONS, parseHeaderLines } from '../src/request';

describe('request headers', () => {
  it('reads Name: value lines, keeping colons in values', () => {
    const { headers, problems } = parseHeaderLines('Authorization: Bearer abc\n\n  X-Api-Key :  k:1  \r\nX-Api-Key: k:2');
    expect(headers).toEqual({ Authorization: 'Bearer abc', 'X-Api-Key': 'k:2' });
    expect(problems).toEqual([]);
  });

  it('reports lines it cannot use, by line number', () => {
    const { headers, problems } = parseHeaderLines('no colon here\nReferer: https://a.example/\nBad Name: x\nSec-Fetch-Mode: cors\nX-Ok: 1');
    expect(headers).toEqual({ 'X-Ok': '1' });
    expect(problems).toEqual([
      { line: 1, name: 'no colon here', reason: 'format' },
      { line: 2, name: 'Referer', reason: 'forbidden' },
      { line: 3, name: 'Bad Name', reason: 'format' },
      { line: 4, name: 'Sec-Fetch-Mode', reason: 'forbidden' },
    ]);
  });

  it('knows when there is anything to send', () => {
    expect(hasRequestOptions(NO_REQUEST_OPTIONS)).toBe(false);
    expect(hasRequestOptions({ headers: {}, cookies: true })).toBe(true);
    expect(hasRequestOptions({ headers: { 'X-A': '1' }, cookies: false })).toBe(true);
  });
});
