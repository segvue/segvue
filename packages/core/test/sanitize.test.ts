import { describe, expect, it } from 'vitest';
import { XMLValidator } from 'fast-xml-parser';
import { buildExport, stripQueries } from '../src/export';
import { inspectHls } from '../src/inspect';
import { cutAddress, secretValues, stripHls, stripXml } from '../src/sanitize';
import { savedFromExport } from '../src/saved';

const SNAPSHOT = { session: { url: 'https://a.example/m.m3u8?token=TOPSECRET123', protocol: 'hls' }, summary: {}, ladder: [], log: [], segments: [], samples: [] } as never;
const META = { app: 'SegVue', appVersion: '1', engine: 'hls.js', startedAt: 0, exportedAt: 0 };

/** Small seeded generator, so a failing case can be run again. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('reported cases (ch.18)', () => {
  it('reads a double-quoted address with an apostrophe to its own closing quote', () => {
    const out = stripQueries(`<?xml version="1.0"?>\n<MPD><SegmentTemplate media="director's-cut-$Number$.m4s?token=TEST"/></MPD>`);
    expect(out).toBe(`<?xml version="1.0"?>\n<MPD><SegmentTemplate media="director's-cut-$Number$.m4s"/></MPD>`);
  });

  it('keeps character references and plain text that only look like address parts', () => {
    const mpd = `<?xml version="1.0"?>\n<MPD><BaseURL>media/&#97;bc/</BaseURL><ProgramInformation><Title>Ready?</Title></ProgramInformation></MPD>`;
    const out = stripQueries(mpd);
    expect(out).toBe(mpd);
    expect(XMLValidator.validate(out)).toBe(true);
  });

  it('cuts a referenced # or ? in an address, the reference whole', () => {
    expect(stripQueries('<MPD><BaseURL>m/a&#35;TEST</BaseURL><S media="x&#x3F;token=TEST"/></MPD>')).toBe('<MPD><BaseURL>m/a</BaseURL><S media="x"/></MPD>');
  });

  it('cuts an HLS address with spaces in every field it reaches', async () => {
    const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nvideo high.m3u8?token=TEST';
    const insp = await inspectHls('https://a.example/m.m3u8', async (u) =>
      u.endsWith('m.m3u8') ? { ok: true, status: 200, text: master } : { ok: true, status: 200, text: '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\ns.ts\n#EXT-X-ENDLIST' },
    );
    const text = buildExport('json', SNAPSHOT, META, insp).text;
    expect(text).not.toContain('TEST');
    expect(text).toContain('"uri": "video high.m3u8"');
    expect(buildExport('json', SNAPSHOT, { ...META, fullUrls: true }, insp).text).toContain('video high.m3u8?token=TEST');
  });
});

describe('structure', () => {
  it('leaves comments, CDATA outside addresses, declarations and namespaces byte for byte', () => {
    const mpd = `<?xml version='1.0' encoding="UTF-8"?>\n<!DOCTYPE MPD [ <!ENTITY e "x"> ]>\n<!-- why? #1 -->\n<MPD xmlns:x="urn:x#ns"><x:Note><![CDATA[a?b #c]]></x:Note><Role schemeIdUri="urn:x#role" value="main"/></MPD>`;
    expect(stripXml(mpd)).toBe(mpd);
  });

  it('cuts address elements written as CDATA and with whitespace around them', () => {
    expect(stripXml('<MPD><BaseURL>\n  m/?t=TEST\n</BaseURL><Location><![CDATA[https://a.example/l.mpd?t=TEST]]></Location></MPD>')).toBe(
      '<MPD><BaseURL>\n  m/\n</BaseURL><Location><![CDATA[https://a.example/l.mpd]]></Location></MPD>',
    );
  });

  it('leaves out an MPD it cannot read safely, and keeps what it read of a truncated one', () => {
    expect(stripXml('<MPD><BaseURL>m/?t=TEST</MPD>')).toBeNull();
    expect(stripXml('<MPD><S media="a?t=TEST"')).toBeNull();
    expect(stripXml('<MPD><BaseURL>m/?t=TEST</BaseURL><S media="a?t=TE', true)).toBe('<MPD><BaseURL>m/</BaseURL>');
  });

  it('reads HLS attributes as the parser does: commas inside quotes, inline keys, other quoted text kept', () => {
    const text = '#EXTM3U\r\n#EXT-X-MEDIA:TYPE=AUDIO,NAME="Who? #1",URI="a,b.m3u8?token=TEST"\r\n#EXT-X-KEY:METHOD=AES-128,URI="data:(hidden)"\r\n# note? yes\r\n  seg 1.ts#TEST  \r\n';
    expect(stripHls(text)).toBe('#EXTM3U\r\n#EXT-X-MEDIA:TYPE=AUDIO,NAME="Who? #1",URI="a,b.m3u8"\r\n#EXT-X-KEY:METHOD=AES-128,URI="data:(hidden)"\r\n# note? yes\r\n  seg 1.ts\r\n');
  });

  it('cuts every URI-like tag attribute', () => {
    expect(stripHls('#EXT-X-CONTENT-STEERING:SERVER-URI="s.json?t=TEST",PATHWAY-ID="a"\n#EXT-X-DATERANGE:ID="1",X-ASSET-URI="ad.m3u8?t=TEST"')).toBe(
      '#EXT-X-CONTENT-STEERING:SERVER-URI="s.json",PATHWAY-ID="a"\n#EXT-X-DATERANGE:ID="1",X-ASSET-URI="ad.m3u8"',
    );
  });

  it('cuts an address field whatever it holds', () => {
    expect(cutAddress('video high.m3u8?token=TEST')).toBe('video high.m3u8');
    expect(cutAddress('https://a.example/x#frag')).toBe('https://a.example/x');
  });
});

describe('last check on seen secrets', () => {
  it('leaves out a playlist that still holds a token seen in the session, and marks it', async () => {
    // A comment is kept as written, so the token there survives the structural pass.
    const master = '#EXTM3U\n# copied from v.m3u8?token=TOPSECRET123\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8?token=TOPSECRET123';
    const insp = await inspectHls('https://a.example/m.m3u8', async (u) =>
      u.endsWith('m.m3u8') ? { ok: true, status: 200, text: master } : { ok: true, status: 200, text: '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\ns.ts\n#EXT-X-ENDLIST' },
    );
    const doc = JSON.parse(buildExport('json', SNAPSHOT, META, insp).text);
    expect(JSON.stringify(doc)).not.toContain('TOPSECRET123');
    expect(doc.inspection.raw[0]).toMatchObject({ text: '', omitted: 'tokenLeft' });
    expect(doc.inspection.raw[1].omitted).toBeUndefined();
  });
});

describe('reported cases (ch.19)', () => {
  it('cuts an address split across text and CDATA as one address', () => {
    expect(stripXml('<MPD><BaseURL>media/?token=<![CDATA[TESTVALUE]]></BaseURL></MPD>')).toBe('<MPD><BaseURL>media/<![CDATA[]]></BaseURL></MPD>');
    expect(stripXml('<MPD><BaseURL>media/<![CDATA[v1/?t=TESTVALUE]]></BaseURL></MPD>')).toBe('<MPD><BaseURL>media/<![CDATA[v1/]]></BaseURL></MPD>');
    expect(stripXml('<MPD><BaseURL><![CDATA[m/]]>a?b&amp;c=TESTVALUE</BaseURL></MPD>')).toBe('<MPD><BaseURL><![CDATA[m/]]>a</BaseURL></MPD>');
  });

  it('leaves out an MPD whose address element holds another element', () => {
    expect(stripXml('<MPD><BaseURL>m/?t=<x>TESTVALUE</x></BaseURL></MPD>')).toBeNull();
  });

  it('finds a value split from its key by CDATA markers in the last check', () => {
    expect(secretValues(['<BaseURL>media/?token=<![CDATA[TESTVALUE1]]></BaseURL>'])).toContain('TESTVALUE1');
  });

  it('takes no plain word for a secret, and never changes the fields the app writes itself', async () => {
    expect(secretValues(['v.m3u8?token=session', 'v.m3u8?sig=warning'])).toEqual([]);
    expect(secretValues(['v.m3u8?token=abc123', 'v.m3u8?auth=longerthantwelve'])).toEqual(['abc123', 'longerthantwelve']);
    for (const token of ['session', 'segvue-session', 'hls1234']) {
      const master = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8?token=${token}`;
      const insp = await inspectHls('https://a.example/m.m3u8', async (u) =>
        u.endsWith('m.m3u8') ? { ok: true, status: 200, text: master } : { ok: true, status: 200, text: '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\ns.ts\n#EXT-X-ENDLIST' },
      );
      const text = buildExport('json', SNAPSHOT, META, insp).text;
      const doc = JSON.parse(text);
      expect(doc.format, token).toBe('segvue-session');
      expect(doc.protocol, token).toBe('hls');
      expect(savedFromExport(text, { id: 'a', savedAt: 1, source: 'file' } as never), token).not.toBeNull();
      expect(doc.inspection.variants[0].uri, token).toBe('v.m3u8');
    }
  });
});

const SEEDS = 400;

describe('generated MPDs', () => {
  it(`hold no token, read as XML and keep every other byte (${SEEDS} cases)`, () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const r = rng(seed);
      const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)] as T;
      const canary = `CANARY${seed}x`;
      let raw = '';
      let want = '';
      const both = (s: string) => {
        raw += s;
        want += s;
      };
      const tail = () => pick([`?token=${canary}`, `?a=1&amp;sig=${canary}`, `#${canary}`, `&#63;t=${canary}`, `&#35;${canary}`, `&#x3f;k=${canary}`]);
      const path = (quote: string) => {
        const parts = ['seg', '$Number$', '&#97;', '&amp;', '&#x41;', '-', 'dir/', quote === '"' ? "director's" : 'x', 'a b'];
        let p = '';
        for (let k = 0; k < 1 + Math.floor(r() * 4); k += 1) p += pick(parts);
        return p;
      };
      both(pick(['<?xml version="1.0" encoding="UTF-8"?>\n', "<?xml version='1.0'?>\r\n", '']));
      both(pick(['', '<!-- generated? #yes -->\n']));
      both('<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" xmlns:xlink="http://www.w3.org/1999/xlink">');
      for (let k = 0; k < 1 + Math.floor(r() * 5); k += 1) {
        const q = pick(['"', "'"]);
        const kind = Math.floor(r() * 7);
        if (kind === 0) {
          const p = path(q);
          const t = r() < 0.8 ? tail() : '';
          raw += `<SegmentTemplate media=${q}${p}${t}${q} timescale=${q}1${q}/>`;
          want += `<SegmentTemplate media=${q}${p}${q} timescale=${q}1${q}/>`;
        } else if (kind === 1) {
          const p = path(q);
          const ws = pick(['', '\n  ', ' ']);
          raw += `<BaseURL>${ws}${p}${tail()}${ws}</BaseURL>`;
          want += `<BaseURL>${ws}${p}${ws}</BaseURL>`;
        } else if (kind === 2) {
          const p = path(q);
          raw += `<Period xlink:href=${q}https://x.example/${p}${tail()}${q} id=${q}p${k}${q}></Period>`;
          want += `<Period xlink:href=${q}https://x.example/${p}${q} id=${q}p${k}${q}></Period>`;
        } else if (kind === 3) {
          both(`<ProgramInformation><Title>${pick(['Ready?', 'No. #1', 'Q&amp;A?', 'a &#35; b', "It's ok?"])}</Title></ProgramInformation>`);
        } else if (kind === 4) {
          both(`<Role schemeIdUri=${q}urn:mpeg:dash:role:2011#x${q} value=${q}main?${q}/>`);
        } else if (kind === 6) {
          // One address split across text and CDATA, anywhere in its query or path.
          const p = path(q);
          const t = `?token=${canary}`;
          const cut = Math.floor(r() * (t.length + 1));
          if (r() < 0.5) {
            raw += `<BaseURL>${p}${t.slice(0, cut)}<![CDATA[${t.slice(cut)}]]></BaseURL>`;
            want += `<BaseURL>${p}<![CDATA[]]></BaseURL>`;
          } else {
            raw += `<BaseURL>${p}<![CDATA[x/${t}]]><!-- c --></BaseURL>`;
            want += `<BaseURL>${p}<![CDATA[x/]]><!-- c --></BaseURL>`;
          }
        } else {
          raw += `<UTCTiming schemeIdUri=${q}urn:mpeg:dash:utc:http-iso:2014${q} value=${q}https://t.example/now?k=${canary}${q}/>`;
          want += `<UTCTiming schemeIdUri=${q}urn:mpeg:dash:utc:http-iso:2014${q} value=${q}https://t.example/now${q}/>`;
        }
      }
      both('</MPD>\n');
      const out = stripXml(raw);
      expect(out, `seed ${seed}`).toBe(want);
      expect(out, `seed ${seed}`).not.toContain('CANARY');
      expect(XMLValidator.validate(out as string), `seed ${seed}`).toBe(true);
    }
  });
});

describe('generated HLS playlists', () => {
  it(`hold no token and keep every other byte (${SEEDS} cases)`, () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const r = rng(seed * 7919);
      const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)] as T;
      const canary = `CANARY${seed}y`;
      const eol = pick(['\n', '\r\n']);
      const tail = () => pick([`?token=${canary}`, `?a=1&sig=${canary}`, `#${canary}`]);
      const name = () => pick(['v', 'video high', 'a,b', "it's", 'dir/seg']);
      const raw: string[] = ['#EXTM3U'];
      const want: string[] = ['#EXTM3U'];
      for (let k = 0; k < 1 + Math.floor(r() * 6); k += 1) {
        const kind = Math.floor(r() * 5);
        const n = name();
        if (kind === 0) {
          const lead = pick(['', '  ', '\t']);
          raw.push('#EXT-X-STREAM-INF:BANDWIDTH=1', `${lead}${n}.m3u8${tail()}${pick(['', ' '])}`);
          want.push('#EXT-X-STREAM-INF:BANDWIDTH=1', `${lead}${n}.m3u8`);
        } else if (kind === 1) {
          raw.push(`#EXT-X-MEDIA:TYPE=AUDIO,NAME="Who? #${k}",URI="${n}.m3u8${tail()}",DEFAULT=YES`);
          want.push(`#EXT-X-MEDIA:TYPE=AUDIO,NAME="Who? #${k}",URI="${n}.m3u8",DEFAULT=YES`);
        } else if (kind === 2) {
          raw.push(`#EXT-X-MAP:URI="${n}.mp4${tail()}",BYTERANGE="100@0"`);
          want.push(`#EXT-X-MAP:URI="${n}.mp4",BYTERANGE="100@0"`);
        } else if (kind === 3) {
          const line = pick(['# why? #1', '#EXTINF:2.0,Is it? #x', '#EXT-X-KEY:METHOD=AES-128,URI="data:(hidden)",IV=0x1']);
          raw.push(line);
          want.push(line);
        } else {
          raw.push(`#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=1,URI="https://i.example/${n}.m3u8${tail()}"`);
          want.push(`#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=1,URI="https://i.example/${n}.m3u8"`);
        }
      }
      const out = stripHls(raw.join(eol) + eol);
      expect(out, `seed ${seed}`).toBe(want.join(eol) + eol);
      expect(out, `seed ${seed}`).not.toContain('CANARY');
    }
  });
});

describe('MPD reader', () => {
  it('reads numeric character references in attributes and text', async () => {
    const { parseXml } = await import('../src/dash-mpd');
    const mpd = parseXml('<MPD><BaseURL>m/&#97;b&amp;c/</BaseURL><S media="x&#x41;&amp;#97;"/></MPD>');
    expect(mpd?.children[0]?.text).toBe('m/ab&c/');
    expect(mpd?.children[1]?.attrs.media).toBe('xA&#97;');
  });
});
