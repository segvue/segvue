/**
 * Common Media Client Data (CTA-5004): what a player tells the CDN about each
 * request, in a CMCD query parameter or in four CMCD-* headers. Reads it and
 * checks it against the spec, so the DevTools panel can show whether a site's
 * player sends it, and sends it right. Pure, so it runs in the worker.
 */

export type CmcdValue = string | number | boolean;

/** How a key's value must look. */
type Kind = 'int' | 'num' | 'string' | 'token' | 'bool';

/** Each CTA-5004 key: its type, the header it belongs in, and for tokens the allowed values. */
const KEYS: Record<string, { kind: Kind; header: CmcdHeader; tokens?: readonly string[] }> = {
  br: { kind: 'int', header: 'Object' },
  bl: { kind: 'int', header: 'Request' },
  bs: { kind: 'bool', header: 'Status' },
  cid: { kind: 'string', header: 'Session' },
  d: { kind: 'int', header: 'Object' },
  dl: { kind: 'int', header: 'Request' },
  mtp: { kind: 'int', header: 'Request' },
  nor: { kind: 'string', header: 'Request' },
  nrr: { kind: 'string', header: 'Request' },
  ot: { kind: 'token', header: 'Object', tokens: ['m', 'a', 'v', 'av', 'i', 'c', 'tt', 'k', 'o'] },
  pr: { kind: 'num', header: 'Session' },
  rtp: { kind: 'int', header: 'Status' },
  sf: { kind: 'token', header: 'Session', tokens: ['d', 'h', 's', 'o'] },
  sid: { kind: 'string', header: 'Session' },
  st: { kind: 'token', header: 'Session', tokens: ['v', 'l'] },
  su: { kind: 'bool', header: 'Request' },
  tb: { kind: 'int', header: 'Object' },
  v: { kind: 'int', header: 'Session' },
};

export type CmcdHeader = 'Request' | 'Object' | 'Status' | 'Session';
export const CMCD_HEADERS: readonly CmcdHeader[] = ['Object', 'Request', 'Session', 'Status'];

/** What is wrong with a payload, by key; `detail` is shown as it is. */
export interface CmcdProblem {
  code: 'malformed' | 'unknownKey' | 'badValue' | 'badToken' | 'tooLong' | 'wrongHeader' | 'duplicate';
  key: string;
  detail?: string;
}

export interface CmcdReport {
  mode: 'query' | 'header';
  data: Record<string, CmcdValue>;
  problems: CmcdProblem[];
}

const MAX_STRING = 64;
/** A key: letters and digits; custom keys add a prefix with a hyphen, like com.example-myKey. */
const KEY = /^[A-Za-z][A-Za-z0-9.]*(-[A-Za-z0-9.]+)*$/;

/** Splits on commas outside quoted strings. */
function splitPairs(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"' && text[i - 1] !== '\\') quoted = !quoted;
    if (c === ',' && !quoted) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  if (cur) out.push(cur);
  return out.map((p) => p.trim()).filter(Boolean);
}

function parsePairs(text: string, header: CmcdHeader | null, report: CmcdReport): void {
  for (const pair of splitPairs(text)) {
    const eq = pair.indexOf('=');
    const key = (eq < 0 ? pair : pair.slice(0, eq)).trim();
    const raw = eq < 0 ? null : pair.slice(eq + 1).trim();
    if (!KEY.test(key)) {
      report.problems.push({ code: 'malformed', key, detail: pair });
      continue;
    }
    if (key in report.data) report.problems.push({ code: 'duplicate', key });
    const spec = KEYS[key];
    // Custom keys need a hyphen (reverse-DNS prefix); anything else is unknown.
    if (!spec && !key.includes('-')) report.problems.push({ code: 'unknownKey', key });
    let value: CmcdValue;
    if (raw === null) value = true;
    else if (raw.startsWith('"')) {
      if (!raw.endsWith('"') || raw.length < 2) {
        report.problems.push({ code: 'malformed', key, detail: raw });
        continue;
      }
      value = raw.slice(1, -1).replace(/\\(["\\])/g, '$1');
    } else if (/^-?\d+(\.\d+)?$/.test(raw)) value = Number(raw);
    else value = raw;
    report.data[key] = value;
    if (!spec) continue;
    if (header && spec.header !== header) report.problems.push({ code: 'wrongHeader', key, detail: `CMCD-${spec.header}` });
    switch (spec.kind) {
      case 'bool':
        // A true boolean is sent as the bare key; "=false" is left out altogether.
        if (raw !== null) report.problems.push({ code: 'badValue', key, detail: raw });
        break;
      case 'int':
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) report.problems.push({ code: 'badValue', key, detail: String(raw) });
        break;
      case 'num':
        if (typeof value !== 'number') report.problems.push({ code: 'badValue', key, detail: String(raw) });
        break;
      case 'string':
        if (raw === null || !raw.startsWith('"')) report.problems.push({ code: 'badValue', key, detail: String(raw) });
        else if (String(value).length > MAX_STRING) report.problems.push({ code: 'tooLong', key });
        break;
      case 'token':
        if (raw === null || raw.startsWith('"') || !spec.tokens!.includes(raw)) report.problems.push({ code: 'badToken', key, detail: String(raw) });
        break;
    }
  }
}

/**
 * CMCD of one request: the CMCD query parameter, or the CMCD-* request
 * headers (names in any case). Null when the request carries none.
 */
export function parseCmcd(url: string, headers?: Record<string, string>): CmcdReport | null {
  let query: string | null = null;
  try {
    query = new URL(url).searchParams.get('CMCD');
  } catch {
    query = null;
  }
  const byName = new Map(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const shards = CMCD_HEADERS.map((h) => [h, byName.get(`cmcd-${h.toLowerCase()}`)] as const).filter(([, v]) => v !== undefined);
  if (query === null && !shards.length) return null;
  const report: CmcdReport = { mode: query !== null ? 'query' : 'header', data: {}, problems: [] };
  if (query !== null) parsePairs(query, null, report);
  for (const [header, value] of shards) parsePairs(value as string, header, report);
  return report;
}

/** A payload as text, keys in order, the way it would be sent. */
export function formatCmcd(data: Record<string, CmcdValue>): string {
  return Object.keys(data)
    .sort()
    .map((k) => {
      const v = data[k];
      if (v === true) return k;
      return typeof v === 'string' && KEYS[k]?.kind === 'string' ? `${k}="${v}"` : `${k}=${String(v)}`;
    })
    .join(',');
}

/** Running CMCD figures over a page's media requests. */
export interface CmcdFigures {
  /** Media requests that carried CMCD, and all media requests. */
  withCmcd: number;
  requests: number;
  mode: 'query' | 'header' | 'mixed' | null;
  /** Distinct session ids (sid) seen. */
  sessions: number;
  /** Requests the player marked with buffer starvation (bs). */
  starvation: number;
  /** Requests with at least one problem, and up to ten distinct problems. */
  invalid: number;
  problems: CmcdProblem[];
  /** Keys seen, sorted. */
  keys: string[];
}

const MAX_PROBLEMS = 10;
const MAX_SESSIONS = 100;

export class CmcdStats {
  private withCmcd = 0;
  private requests = 0;
  private modes = new Set<'query' | 'header'>();
  private sessions = new Set<string>();
  private starvation = 0;
  private invalid = 0;
  private problems = new Map<string, CmcdProblem>();
  private keys = new Set<string>();

  add(report: CmcdReport | null): void {
    this.requests += 1;
    if (!report) return;
    this.withCmcd += 1;
    this.modes.add(report.mode);
    for (const k of Object.keys(report.data)) this.keys.add(k);
    const sid = report.data.sid;
    if (typeof sid === 'string' && this.sessions.size < MAX_SESSIONS) this.sessions.add(sid);
    if (report.data.bs === true) this.starvation += 1;
    if (report.problems.length) this.invalid += 1;
    for (const p of report.problems) {
      const id = `${p.code}:${p.key}`;
      if (this.problems.size < MAX_PROBLEMS && !this.problems.has(id)) this.problems.set(id, p);
    }
  }

  figures(): CmcdFigures | null {
    if (!this.withCmcd) return null;
    return {
      withCmcd: this.withCmcd,
      requests: this.requests,
      mode: this.modes.size > 1 ? 'mixed' : ([...this.modes][0] ?? null),
      sessions: this.sessions.size,
      starvation: this.starvation,
      invalid: this.invalid,
      problems: [...this.problems.values()],
      keys: [...this.keys].sort(),
    };
  }
}
