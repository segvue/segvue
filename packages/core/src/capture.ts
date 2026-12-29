import { Aggregator } from './aggregator';
import { assessNetwork, assessPlayback, resolveGoal, type Assessment, type GoalChoice } from './diagnosis';
import { NetworkModel, type NetRequest } from './network';
import { cutAddress, sanitizeText } from './sanitize';
import type { RawEvent } from './types';
import { networkVerdictOf, verdictOf, type Verdict } from './verdict';

/**
 * A capture is the raw input of one session, in the order it came: the
 * player's events or the DevTools panel's requests. Replaying it through the
 * core gives the same figures and verdict as the live session did, so a set of
 * captures can pin down what a version of SegVue makes of real streams and
 * show where a later version differs.
 */
export const CAPTURE_FORMAT = 'segvue-capture';
export const CAPTURE_FORMAT_VERSION = 1;

interface CaptureBase {
  format: typeof CAPTURE_FORMAT;
  formatVersion: number;
  /** SegVue version that recorded it. */
  appVersion: string;
  /** The goal picked in the app when it was recorded. */
  goal: GoalChoice;
  /** What the capture is meant to exercise, in a few words. */
  note?: string;
  /** Items were dropped past the recorder's limit, so the replay covers only the start. */
  truncated?: boolean;
}

export interface PlayerCapture extends CaptureBase {
  source: 'player';
  events: RawEvent[];
}

export interface PanelCapture extends CaptureBase {
  source: 'panel';
  requests: NetRequest[];
}

export type Capture = PlayerCapture | PanelCapture;

/** About an hour of a busy session; past this a capture stops growing and says so. */
export const CAPTURE_MAX_ITEMS = 100_000;

/** Keeps what the core is fed, in order, so it can be saved as a capture. */
export class CaptureRecorder<T> {
  private items: T[] = [];
  private dropped = false;

  constructor(private readonly max = CAPTURE_MAX_ITEMS) {}

  add(items: readonly T[]): void {
    for (const item of items) {
      if (this.items.length >= this.max) {
        this.dropped = true;
        return;
      }
      this.items.push(item);
    }
  }

  clear(): void {
    this.items = [];
    this.dropped = false;
  }

  get truncated(): boolean {
    return this.dropped;
  }

  take(): T[] {
    return this.items.slice();
  }
}

// ---- Sanitizing -------------------------------------------------------------

/** Query parameters kept on an address, because the core reads them. */
const KEPT_QUERY = new Set(['CMCD']);
/** Header names that are never kept, whatever list they came in. */
const SECRET_HEADER = /^(cookie|set-cookie|authorization|proxy-authorization|x-amz-security-token|x-goog-signature)$/i;

/** An address without its query and fragment, but for the parameters the core reads. */
export function sanitizeAddress(url: string): string {
  const base = cutAddress(url);
  const q = url.indexOf('?');
  if (q < 0) return base;
  const hash = url.indexOf('#', q);
  const query = new URLSearchParams(url.slice(q + 1, hash < 0 ? undefined : hash));
  const kept = new URLSearchParams();
  query.forEach((value, key) => {
    if (KEPT_QUERY.has(key)) kept.append(key, value);
  });
  const rest = kept.toString();
  return rest ? `${base}?${rest}` : base;
}

const ADDRESS_KEY = /^(url|uri)$|Url$|Uri$/;
const TEXT_KEY = /^(text|content)$/;

function sanitizeValue(key: string, value: unknown): unknown {
  if (typeof value === 'string') {
    if (ADDRESS_KEY.test(key)) return sanitizeAddress(value);
    if (TEXT_KEY.test(key)) return sanitizeText(value) ?? '';
    return value;
  }
  if (Array.isArray(value)) return value.map((v) => sanitizeValue(key, v));
  if (value !== null && typeof value === 'object') return sanitizeObject(value as Record<string, unknown>);
  return value;
}

function sanitizeObject(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (/headers$/i.test(key) && value !== null && typeof value === 'object') {
      const headers: Record<string, string> = {};
      for (const [name, v] of Object.entries(value as Record<string, unknown>)) if (!SECRET_HEADER.test(name) && typeof v === 'string') headers[name] = v;
      out[key] = headers;
      continue;
    }
    out[key] = sanitizeValue(key, value);
  }
  return out;
}

/**
 * A copy with no signed tokens or secrets: addresses lose their query and
 * fragment (CMCD stays), manifest text loses the same in each address it
 * holds, and cookie and authorization headers are dropped. Paths are kept,
 * so requests to the same address still match each other and their manifest.
 */
export function sanitizeCapture<C extends Capture>(capture: C): C {
  return sanitizeObject(capture as unknown as Record<string, unknown>) as unknown as C;
}

/** Reads a capture file; null when it isn't one this version understands. */
export function parseCapture(text: string): Capture | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (value === null || typeof value !== 'object') return null;
  const c = value as Partial<Capture>;
  if (c.format !== CAPTURE_FORMAT || typeof c.formatVersion !== 'number' || c.formatVersion > CAPTURE_FORMAT_VERSION) return null;
  if (c.source === 'player' && Array.isArray((c as PlayerCapture).events)) return c as PlayerCapture;
  if (c.source === 'panel' && Array.isArray((c as PanelCapture).requests)) return c as PanelCapture;
  return null;
}

// ---- Replay -----------------------------------------------------------------

export interface Replay {
  /** The summary's single values (numbers, text, true or false); lists and objects are left out. */
  figures: Record<string, string | number | boolean | null>;
  assessment: Assessment;
  verdict: Verdict;
}

function scalars(summary: object): Replay['figures'] {
  const out: Replay['figures'] = {};
  for (const [key, value] of Object.entries(summary)) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') out[key] = value;
    else if (typeof value === 'number') out[key] = Number.isFinite(value) ? Number(value.toPrecision(10)) : String(value);
  }
  return out;
}

/** Feeds a capture through the core as the app does and returns what the app would show. */
export function replayCapture(capture: Capture, options: { reuseMpdParse?: boolean } = {}): Replay {
  if (capture.source === 'player') {
    const agg = new Aggregator(options);
    agg.push(capture.events);
    const s = agg.summary();
    const goal = resolveGoal(capture.goal, s.live);
    const assessment = assessPlayback(s, goal);
    return { figures: scalars(s), assessment, verdict: verdictOf(s, goal, assessment) };
  }
  const model = new NetworkModel(options);
  model.push(capture.requests);
  const { summary, requests } = model.snapshot();
  const assessment = assessNetwork(summary, resolveGoal(capture.goal, null));
  return { figures: scalars(summary), assessment, verdict: networkVerdictOf(summary, assessment, requests) };
}

/** One difference between two replays, by path, such as "verdict.findings[0].level". */
export interface ReplayDiff {
  path: string;
  before: unknown;
  after: unknown;
}

function walk(path: string, before: unknown, after: unknown, out: ReplayDiff[], addedOk: boolean): void {
  if (before === after) return;
  const bothObjects = before !== null && after !== null && typeof before === 'object' && typeof after === 'object';
  if (!bothObjects || Array.isArray(before) !== Array.isArray(after)) {
    out.push({ path, before, after });
    return;
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    if (before.length !== after.length) {
      out.push({ path: `${path}.length`, before: before.length, after: after.length });
    }
    const n = Math.min(before.length, after.length);
    for (let i = 0; i < n; i += 1) walk(`${path}[${i}]`, before[i], after[i], out, false);
    return;
  }
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  for (const key of new Set([...Object.keys(b), ...Object.keys(a)])) {
    const sub = path ? `${path}.${key}` : key;
    if (!(key in b) && addedOk) continue;
    walk(sub, b[key], a[key], out, false);
  }
}

/**
 * Where a replay differs from the recorded one. A figure the summary gained
 * isn't a difference (a new version may add figures); a figure that changed
 * or went away is, and so is any change in the assessment or the verdict.
 */
export function diffReplays(before: Replay, after: Replay): ReplayDiff[] {
  const out: ReplayDiff[] = [];
  walk('figures', before.figures, after.figures, out, true);
  walk('assessment', before.assessment, after.assessment, out, false);
  walk('verdict', before.verdict, after.verdict, out, false);
  return out;
}
