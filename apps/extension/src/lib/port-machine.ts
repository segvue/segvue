import { keptWatch, RESOURCES, type HubToPage, type NetWatch, type StartOrder } from './net-watch';

/**
 * The background's side of one port's network watch as a state machine:
 * the starts open on the port and the watch that runs, every input that
 * can change them, and what each input does, as one pure function
 * (portStep). WatchService runs what it gives back (Chrome's checks, posts,
 * the resources a start or a watch holds), so the rules live here alone, and
 * the model check (test/machines-model.test.ts) runs this same function.
 * Only control is kept here; what a start or a watch holds (requests, seed
 * addresses, copies) is the runner's, owned by a Scope (scope.ts).
 */

/** How many starts a port may have open at once, and Chrome checks it may have under way. */
export const OPEN_STARTS = RESOURCES.check.limit;
/** How many times a start's check is made again while Chrome's permissions keep changing. */
export const CHECK_TRIES = 3;

export interface PortStart {
  watch: NetWatch;
  /** checking: Chrome is asked; ready: the page was told, and may commit; confirming: committed, asked again after a revoke. */
  stage: 'checking' | 'ready' | 'confirming';
  /** Chrome's revokes counted when Chrome last confirmed the sites; a revoke since is checked again at the commit. */
  revokes: number;
  /** Checks made in this round (see CHECK_TRIES). */
  tries: number;
}

export interface PortNet {
  net: NetWatch | null;
  /**
   * The starts the page began on this port and hasn't committed or aborted, in the order begun, each until it
   * ends: removed only when it does, never to make room, so an abort can't be forgotten while it is checked.
   */
  starts: PortStart[];
  /** A revoke's check of the running watch is under way; `again`: another revoke came meanwhile. */
  revoking: boolean;
  again: boolean;
}

export const PORT_NET: PortNet = { net: null, starts: [], revoking: false, again: false };

/** What a check saw of Chrome's permissions when it was asked. */
export interface Seen {
  permissions: number;
  revokes: number;
}

export type PortInput =
  | { type: 'begin'; order: StartOrder }
  | { type: 'commit'; id: string }
  | { type: 'abort'; id: string }
  /** A start's Chrome check returned (or couldn't be made: `granted` false, `room` false). */
  | { type: 'checked'; id: string; granted: boolean; seen: Seen; room: boolean }
  /** Chrome took some site back (the service has counted it already). */
  | { type: 'revoked' }
  /** A revoke's check of the running watch returned (or couldn't be made: `granted` false). */
  | { type: 'rechecked'; id: string; granted: boolean };

/** What the machine may read of the world at the moment of the input. */
export interface PortEnv {
  /** Chrome's permission changes and revokes, as the service counts them. */
  permissions: number;
  revokes: number;
  /** Chrome checks the port has under way now. */
  checks: number;
}

export type PortEffect =
  | { type: 'post'; message: Exclude<HubToPage, { type: 'request' }> }
  /** A start was taken down: its resources are made (scope, seed, held requests). */
  | { type: 'opened'; order: StartOrder }
  /** Ask Chrome about the start's sites; the answer comes back as 'checked'. */
  | { type: 'check'; id: string; patterns: string[]; seen: Seen }
  /** Ask Chrome about the running watch's sites after a revoke; the answer comes back as 'rechecked'. */
  | { type: 'recheck'; id: string; patterns: string[] }
  /** The start goes on as the running watch: its resources become the watch's, and it begins (held requests, seed). */
  | { type: 'committed'; id: string }
  /** The start or the watch ended: everything it holds goes. `running`: it was the watch that runs. */
  | { type: 'ended'; id: string; running: boolean };

export interface PortStepResult {
  state: PortNet;
  effects: PortEffect[];
}

const copy = (s: PortNet): PortNet => ({ ...s, net: s.net && keptWatch(s.net), starts: s.starts.map((x) => ({ ...x, watch: keptWatch(x.watch) })) });

/** One input: the state after it, and what to do. */
export function portStep(state: PortNet, input: PortInput, env: PortEnv): PortStepResult {
  const s = copy(state);
  const fx: PortEffect[] = [];
  const find = (id: string) => s.starts.find((x) => x.watch.id === id);
  const drop = (id: string) => {
    const i = s.starts.findIndex((x) => x.watch.id === id);
    if (i < 0) return false;
    s.starts.splice(i, 1);
    fx.push({ type: 'ended', id, running: false });
    return true;
  };
  const refuse = (id: string) => {
    drop(id);
    fx.push({ type: 'post', message: { type: 'netRefused', id } });
  };
  const seen = (): Seen => ({ permissions: env.permissions, revokes: env.revokes });
  const commitNow = (start: PortStart) => {
    s.starts.splice(s.starts.indexOf(start), 1);
    s.net = start.watch;
    fx.push({ type: 'committed', id: start.watch.id }, { type: 'post', message: { type: 'netOk', id: start.watch.id } });
  };
  const endRunning = (post: boolean) => {
    const net = s.net!;
    s.net = null;
    s.revoking = false;
    s.again = false;
    fx.push({ type: 'ended', id: net.id, running: true });
    if (post) fx.push({ type: 'post', message: { type: 'netEnded', id: net.id } });
  };

  switch (input.type) {
    case 'begin': {
      const order = input.order;
      if (find(order.id)) break;
      // One watch per port; and a page that keeps starting while Chrome's checks hang gets no more of them.
      if (s.net || s.starts.length >= OPEN_STARTS || env.checks >= RESOURCES.check.limit) {
        fx.push({ type: 'post', message: { type: 'netRefused', id: order.id } });
        break;
      }
      s.starts.push({ watch: keptWatch(order), stage: 'checking', revokes: 0, tries: 1 });
      fx.push({ type: 'opened', order }, { type: 'check', id: order.id, patterns: [...order.patterns], seen: seen() });
      break;
    }
    case 'checked': {
      const start = find(input.id);
      // Aborted, or the port gone, while Chrome was asked: nothing more to do.
      if (!start) break;
      if (!input.room) {
        refuse(input.id);
        break;
      }
      start.revokes = input.seen.revokes;
      // Chrome's answer holds only if no permission changed while it was asked; otherwise it is asked again.
      if (input.seen.permissions !== env.permissions) {
        if (start.tries >= CHECK_TRIES) {
          // Permissions that keep changing: no start; the person can ask again.
          refuse(input.id);
          break;
        }
        start.tries += 1;
        fx.push({ type: 'check', id: input.id, patterns: [...start.watch.patterns], seen: seen() });
        break;
      }
      if (!input.granted || s.net) {
        refuse(input.id);
        break;
      }
      if (start.stage === 'checking') {
        start.stage = 'ready';
        fx.push({ type: 'post', message: { type: 'netReady', id: input.id } });
      } else if (start.stage === 'confirming') commitNow(start);
      break;
    }
    case 'commit': {
      const start = find(input.id);
      if (!start || start.stage !== 'ready' || s.net) {
        refuse(input.id);
        break;
      }
      // Chrome took sites back since it confirmed the start's: confirmed again first.
      if (start.revokes !== env.revokes) {
        start.stage = 'confirming';
        start.tries = 1;
        fx.push({ type: 'check', id: input.id, patterns: [...start.watch.patterns], seen: seen() });
        break;
      }
      commitNow(start);
      break;
    }
    case 'abort':
      // It ends, whatever stage it is at; or the watch that runs ends.
      if (drop(input.id)) break;
      if (s.net?.id === input.id) endRunning(false);
      break;
    case 'revoked':
      if (!s.net) break;
      // One check at a time; revokes meanwhile make one more after it.
      if (s.revoking) {
        s.again = true;
        break;
      }
      s.revoking = true;
      s.again = false;
      fx.push({ type: 'recheck', id: s.net.id, patterns: [...s.net.patterns] });
      break;
    case 'rechecked':
      if (s.net?.id !== input.id) {
        s.revoking = false;
        s.again = false;
        break;
      }
      // A watch whose sites aren't all granted any more ends, and so does one that couldn't be checked.
      if (!input.granted) {
        endRunning(true);
        break;
      }
      if (s.again) {
        s.again = false;
        fx.push({ type: 'recheck', id: s.net.id, patterns: [...s.net.patterns] });
        break;
      }
      s.revoking = false;
      break;
  }
  return { state: s, effects: fx };
}

/** The watch a tab's new requests belong to: the one running, or else the latest start open. */
export function attributedTo(s: PortNet): string | null {
  return s.net?.id ?? s.starts.at(-1)?.watch.id ?? null;
}
