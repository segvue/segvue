import { describe, expect, it } from 'vitest';
import { urlParts } from '../src/components/UrlCell';

describe('urlParts', () => {
  it('keeps the file name apart from the host', () => {
    expect(urlParts('https://cdn.example.com/a/b/seg_001.ts?token=1')).toEqual({ head: 'cdn.example.com/…/', tail: 'seg_001.ts' });
  });

  it('has no ellipsis for a file at the root', () => {
    expect(urlParts('https://cdn.example.com/master.m3u8')).toEqual({ head: 'cdn.example.com/', tail: 'master.m3u8' });
  });

  it('returns text that is not a URL whole', () => {
    expect(urlParts('not a url')).toEqual({ head: '', tail: 'not a url' });
  });
});
