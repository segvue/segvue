/**
 * Takes signed tokens (the query and the fragment) off the addresses in what
 * an export carries, by the structure of what holds them: an HLS playlist by
 * its lines and tag attributes, an MPD by its XML tokens, so that only the
 * address parts change and every other byte stays as it was.
 */

/** An absolute http(s) address in plain text, up to a space, quote or bracket. */
const ABSOLUTE = /(https?:\/\/[^\s"'<>?#]*)[?#][^\s"'<>]*/g;

/** An address cut at its query or fragment. A space doesn't end it: what a player accepts is cut whole. */
export function cutAddress(value: string): string {
  const i = value.search(/[?#]/);
  return i < 0 ? value : value.slice(0, i);
}

/** Absolute addresses anywhere in plain text. */
export function stripAbsolute(text: string): string {
  return text.replace(ABSOLUTE, '$1');
}

// ---- HLS ------------------------------------------------------------------

/** Attributes whose quoted string is an address: URI, SERVER-URI, X-ASSET-URI, X-ASSET-LIST… */
const HLS_URI_ATTR = /^(?:URI|[A-Z0-9-]+-URI|X-ASSET-LIST)$/;
/** The same attribute grammar the playlist parser reads. */
const HLS_ATTR = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;

function stripHlsTag(line: string): string {
  const colon = line.indexOf(':');
  if (colon < 0 || /^\s*#EXTINF:/i.test(line)) return stripAbsolute(line);
  const head = line.slice(0, colon + 1);
  const body = line.slice(colon + 1);
  let out = '';
  let last = 0;
  HLS_ATTR.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = HLS_ATTR.exec(body)) !== null) {
    if (m[0] === '') {
      HLS_ATTR.lastIndex += 1;
      continue;
    }
    const key = m[1] as string;
    const value = m[2] ?? '';
    if (!HLS_URI_ATTR.test(key)) continue;
    const quoted = value.startsWith('"') && value.endsWith('"') && value.length >= 2;
    const inner = quoted ? value.slice(1, -1) : value;
    // An inline key is hidden elsewhere; its data is no address to cut.
    if (inner.startsWith('data:')) continue;
    const start = m.index + key.length + 1;
    out += body.slice(last, start) + (quoted ? `"${cutAddress(inner)}"` : cutAddress(inner));
    last = start + value.length;
  }
  return stripAbsolute(head + out + body.slice(last));
}

/** An HLS playlist: each URI line whole (spaces too), the address attributes of each tag, and absolute addresses anywhere. */
export function stripHls(text: string): string {
  return text
    .split('\n')
    .map((raw) => {
      const cr = raw.endsWith('\r') ? '\r' : '';
      const line = cr ? raw.slice(0, -1) : raw;
      const trimmed = line.replace(/^\uFEFF/, '').trim();
      if (!trimmed) return raw;
      if (trimmed.startsWith('#EXT')) return stripHlsTag(line) + cr;
      if (trimmed.startsWith('#')) return stripAbsolute(line) + cr;
      const lead = line.slice(0, line.length - line.trimStart().length);
      return lead + cutAddress(line.trimStart()).trimEnd() + cr;
    })
    .join('\n');
}

// ---- XML (MPD) ------------------------------------------------------------

/** Attributes that hold an address, by local name. */
const XML_URL_ATTRS = new Set(['media', 'initialization', 'sourceURL', 'href', 'licenseUrl', 'proxyServerURL', 'serverURL']);
/** Elements whose text is an address, by local name. */
const XML_URL_ELEMENTS = new Set(['BaseURL', 'Location', 'PatchLocation', 'Laurl', 'laurl', 'ContentSteering']);

const localName = (name: string) => name.slice(name.indexOf(':') + 1);

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Text as a parser reads it, with where each read character sits in the original. */
interface Decoded {
  text: string;
  start: number[];
  end: number[];
}

function decodeXml(raw: string): Decoded {
  const d: Decoded = { text: '', start: [], end: [] };
  const push = (chars: string, s: number, e: number) => {
    for (const c of chars) {
      for (let k = 0; k < c.length; k += 1) {
        d.text += c[k];
        d.start.push(s);
        d.end.push(e);
      }
    }
  };
  let i = 0;
  while (i < raw.length) {
    if (raw[i] === '&') {
      const m = /^&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/.exec(raw.slice(i, i + 16));
      if (m) {
        const ref = m[1] as string;
        let value: string | undefined;
        if (ref.startsWith('#')) {
          const code = ref[1] === 'x' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
          if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) value = String.fromCodePoint(code);
        } else value = NAMED[ref];
        if (value !== undefined) {
          push(value, i, i + m[0].length);
          i += m[0].length;
          continue;
        }
      }
    }
    push(raw[i] as string, i, i + 1);
    i += 1;
  }
  return d;
}

/** Removes the read characters [from, to) from the original text, entity references whole. */
function removeRead(raw: string, d: Decoded, cuts: Array<[number, number]>): string {
  let out = raw;
  for (const [from, to] of [...cuts].sort((a, b) => b[0] - a[0])) {
    if (to <= from) continue;
    out = out.slice(0, d.start[from]) + out.slice(d.end[to - 1]);
  }
  return out;
}

/** An attribute value or a text: an address is cut at its query or fragment, other text loses only absolute addresses' queries. */
function cleanXmlText(raw: string, isAddress: boolean, entities = true): string {
  // A character reference such as &#35; holds a # too.
  if (!/[?#]/.test(raw)) return raw;
  const d: Decoded = entities
    ? decodeXml(raw)
    : { text: raw, start: Array.from({ length: raw.length }, (_, k) => k), end: Array.from({ length: raw.length }, (_, k) => k + 1) };
  const cuts: Array<[number, number]> = [];
  if (isAddress) {
    const lead = d.text.length - d.text.trimStart().length;
    const body = d.text.trim();
    const i = body.search(/[?#]/);
    if (i >= 0) cuts.push([lead + i, lead + body.length]);
  } else {
    for (const m of d.text.matchAll(ABSOLUTE)) cuts.push([(m.index ?? 0) + (m[1] as string).length, (m.index ?? 0) + m[0].length]);
  }
  return cuts.length ? removeRead(raw, d, cuts) : raw;
}

/** A piece of an address element's content: text, CDATA, or a comment or instruction that is no part of the value. */
interface Piece {
  kind: 'text' | 'cdata' | 'other';
  raw: string;
}

const plain = (raw: string): Decoded => ({
  text: raw,
  start: Array.from({ length: raw.length }, (_, k) => k),
  end: Array.from({ length: raw.length }, (_, k) => k + 1),
});

/**
 * An address element's content as XML reads it: its text and CDATA pieces
 * make one value. The cut is found in that value, then each piece loses its
 * own part of it, so an address split across text and CDATA is cut whole.
 */
function cleanAddressPieces(pieces: Piece[]): string {
  const read = pieces.map((p) => (p.kind === 'text' ? decodeXml(p.raw) : p.kind === 'cdata' ? plain(p.raw) : null));
  const value = read.map((d) => d?.text ?? '').join('');
  const lead = value.length - value.trimStart().length;
  const body = value.trim();
  const q = body.search(/[?#]/);
  const from = q < 0 ? Infinity : lead + q;
  const to = lead + body.length;
  let offset = 0;
  let out = '';
  pieces.forEach((p, k) => {
    const d = read[k];
    if (!d) {
      out += p.raw;
      return;
    }
    const lf = Math.max(0, Math.min(d.text.length, from - offset));
    const lt = Math.max(0, Math.min(d.text.length, to - offset));
    offset += d.text.length;
    const kept = lf < lt ? removeRead(p.raw, d, [[lf, lt]]) : p.raw;
    out += p.kind === 'cdata' ? `<![CDATA[${kept}]]>` : kept;
  });
  return out;
}

const NAME = /[A-Za-z_][\w:.-]*/y;
const ATTR_START = /\s+([A-Za-z_][\w:.-]*)\s*=\s*(["'])/y;
const TAG_END = /\s*(\/?)>/y;
const CLOSE = /<\/([A-Za-z_][\w:.-]*)\s*>/y;

const at = (re: RegExp, text: string, i: number) => {
  re.lastIndex = i;
  return re.exec(text);
};

/**
 * An MPD by its XML tokens: the address attributes and the text of address
 * elements lose their query and fragment, read with their character
 * references; every other attribute and text only loses absolute addresses'
 * queries; declarations, comments and markup stay byte for byte. Null when
 * the text isn't well-formed enough to read safely. A truncated text keeps
 * what was read before the cut.
 */
export function stripXml(text: string, truncated = false): string | null {
  let out = '';
  let i = 0;
  const stack: string[] = [];
  /** The content of the address element being read, cut once it closes. */
  let pieces: Piece[] | null = null;
  const emit = (piece: Piece) => {
    if (pieces) pieces.push(piece);
    else out += piece.kind === 'cdata' ? `<![CDATA[${piece.raw}]]>` : piece.raw;
  };
  const flush = () => {
    if (pieces) out += cleanAddressPieces(pieces);
    pieces = null;
  };
  const fail = () => {
    if (!truncated) return null;
    flush();
    return out;
  };
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    const end = lt < 0 ? text.length : lt;
    if (end > i) {
      const chunk = text.slice(i, end);
      if (pieces) pieces.push({ kind: 'text', raw: chunk });
      else out += cleanXmlText(chunk, false);
      i = end;
      continue;
    }
    if (text.startsWith('<!--', i)) {
      const e = text.indexOf('-->', i + 4);
      if (e < 0) return fail();
      emit({ kind: 'other', raw: text.slice(i, e + 3) });
      i = e + 3;
      continue;
    }
    if (text.startsWith('<![CDATA[', i)) {
      const e = text.indexOf(']]>', i + 9);
      if (e < 0) return fail();
      const inner = text.slice(i + 9, e);
      if (pieces) pieces.push({ kind: 'cdata', raw: inner });
      else out += `<![CDATA[${cleanXmlText(inner, false, false)}]]>`;
      i = e + 3;
      continue;
    }
    if (text.startsWith('<?', i)) {
      const e = text.indexOf('?>', i + 2);
      if (e < 0) return fail();
      emit({ kind: 'other', raw: text.slice(i, e + 2) });
      i = e + 2;
      continue;
    }
    if (text.startsWith('<!', i)) {
      // DOCTYPE, with an internal subset in brackets if any.
      let j = i + 2;
      let depth = 0;
      let quote = '';
      for (; j < text.length; j += 1) {
        const c = text[j];
        if (quote) {
          if (c === quote) quote = '';
        } else if (c === '"' || c === "'") quote = c;
        else if (c === '[') depth += 1;
        else if (c === ']') depth -= 1;
        else if (c === '>' && depth <= 0) break;
      }
      if (j >= text.length) return fail();
      emit({ kind: 'other', raw: text.slice(i, j + 1) });
      i = j + 1;
      continue;
    }
    if (text.startsWith('</', i)) {
      const m = at(CLOSE, text, i);
      if (!m || stack[stack.length - 1] !== m[1]) return fail();
      stack.pop();
      flush();
      out += m[0];
      i += m[0].length;
      continue;
    }
    // An element inside an address element: its value can't be read as one address.
    if (pieces) return fail();
    const name = at(NAME, text, i + 1);
    if (!name) return fail();
    let tag = `<${name[0]}`;
    let j = i + 1 + name[0].length;
    for (;;) {
      const a = at(ATTR_START, text, j);
      if (!a) break;
      const quote = a[2] as string;
      const valueStart = j + a[0].length;
      const close = text.indexOf(quote, valueStart);
      if (close < 0) return fail();
      const value = text.slice(valueStart, close);
      if (value.includes('<')) return fail();
      tag += a[0] + cleanXmlText(value, XML_URL_ATTRS.has(localName(a[1] as string))) + quote;
      j = close + 1;
    }
    const e = at(TAG_END, text, j);
    if (!e) return fail();
    out += tag + e[0];
    i = j + e[0].length;
    if (!e[1]) {
      stack.push(name[0]);
      if (XML_URL_ELEMENTS.has(localName(name[0]))) pieces = [];
    }
  }
  if (stack.length && !truncated) return null;
  flush();
  return out;
}

// ---- dispatch -------------------------------------------------------------

/** A playlist or manifest text by its format, or plain text. Null when an MPD can't be read safely. */
export function sanitizeText(text: string, truncated = false): string | null {
  const start = text.replace(/^\uFEFF/, '').trimStart();
  if (start.startsWith('#EXT')) return stripHls(text);
  if (start.startsWith('<')) return stripXml(text, truncated);
  return stripAbsolute(text);
}

// ---- secrets seen, as a last check ----------------------------------------

/** Query keys that usually carry a credential. */
const SECRET_KEY = /token|sig|auth|policy|key|hdn|jwt|cred|session|secret|pass|acl|hmac/i;
const QUERY_PAIR = /[?&;]([\w.~-]+)=([^&;\s"'<>#]+)/g;

/**
 * Query values that look like credentials in the addresses and texts given:
 * a credential-like key with a value of 6+ characters that has a digit or
 * is 12+ long, or any value of 24+. Read through CDATA markers, which can
 * split a value from its key.
 * After sanitizing, none of these may remain anywhere in an export.
 */
export function secretValues(texts: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const text of texts) {
    for (const m of text.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').matchAll(QUERY_PAIR)) {
      const key = m[1] as string;
      const value = m[2] as string;
      // A plain word such as "session" is no credential: a digit or some length is.
      if ((SECRET_KEY.test(key) && value.length >= 6 && (/\d/.test(value) || value.length >= 12)) || value.length >= 24) out.add(value);
    }
  }
  return [...out];
}

/** A secret as it may be written in XML too. */
export function secretForms(secret: string): string[] {
  const escaped = secret.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  return escaped === secret ? [secret] : [secret, escaped];
}
