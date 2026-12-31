import { Aggregator, type AggregatorOptions } from './aggregator';
import { resolveGoal, resolveNetworkGoal, type Goal, type GoalChoice } from './diagnosis';
import { evaluateNetwork, evaluatePlayback, type Evaluation } from './evaluate';
import { buildExport, networkRequestsCsv, type ExportFile, type ExportKind, type ExportMeta } from './export';
import type { Inspection } from './inspect';
import { NetworkModel, type NetRequest, type NetworkSent, type NetworkSummary, type NetworkView } from './network';
import type { Observed, PlayerView, RawEvent, Summary, ViewSent } from './types';
import type { VerdictRequest } from './verdict';
import { networkReading, playbackReading, shareReport, type ReportReading, type ReportSource, type ShareReport } from './share-report';

/** A reading of the player's figures: the goal it was read against and what came of it. */
export interface PlayerReading {
  summary: Summary;
  goal: Goal;
  evaluation: Evaluation;
}

/** A reading of the stream requests: the same, for the network figures. */
export interface NetworkReading {
  summary: NetworkSummary;
  goal: Goal;
  evaluation: Evaluation;
}

/** The player's figures read against the goal the person chose (auto picks by whether the stream is live). */
export function readPlayer(summary: Summary, choice: GoalChoice): PlayerReading {
  const goal = resolveGoal(choice, summary.live);
  return { summary, goal, evaluation: evaluatePlayback(summary, goal) };
}

/** The stream requests' figures read against the goal the person chose. */
export function readNetwork(summary: NetworkSummary, requests: readonly VerdictRequest[], choice: GoalChoice): NetworkReading {
  const goal = resolveNetworkGoal(choice, summary.streamLive);
  return { summary, goal, evaluation: evaluateNetwork(summary, goal, requests) };
}

/**
 * One analysis session: what the core reads from one player's events and one
 * page's stream requests, the manifest check made for it, and what of it a
 * view has already carried. The SegVue player's worker and a site's page
 * watch each hold one, so both read a stream by the same rules, drop the
 * same things at the same moments and give the same answer for the same
 * input.
 *
 * Every change that starts another reading (a reset, a new playback, the
 * requests started over) also drops the check made for the old one, and
 * a check that finishes after that is not taken.
 */
export class Session {
  private readonly player: Aggregator;
  private readonly network: NetworkModel;
  private checked: Inspection | null = null;
  /** Moves on with every new reading and every new check; a check is taken only under the number it began with. */
  private generation = 0;
  private playerSent: ViewSent | null = null;
  /** The playback's address, when it began (wall clock, when the host said) and its latest event (ms from its start). */
  private playback: { url: string; wallStart: number | null; lastT: number } | null = null;
  private networkSent: NetworkSent | null = null;

  constructor(options: AggregatorOptions = {}) {
    this.player = new Aggregator(options);
    this.network = new NetworkModel(options);
  }

  /** The player's events. True when one of them started a new playback (so a new reading). */
  addEvents(events: readonly RawEvent[]): boolean {
    this.player.push(events);
    for (const e of events) {
      if (e.type === 'session') this.playback = { url: e.url, wallStart: e.wallStart ?? null, lastT: e.t };
      else if (this.playback && e.t > this.playback.lastT) this.playback.lastT = e.t;
    }
    if (!events.some((e) => e.type === 'session')) return false;
    this.newReading();
    this.playerSent = null;
    return true;
  }

  /** The page's stream requests. */
  addRequests(requests: readonly NetRequest[]): void {
    this.network.push(requests);
  }

  /** The player's reading starts over. */
  resetPlayer(): void {
    this.player.reset();
    this.playback = null;
    this.newReading();
    this.playerSent = null;
  }

  /** The requests' reading starts over. */
  resetNetwork(): void {
    this.network.reset();
    this.newReading();
    this.networkSent = null;
  }

  /** A manifest body the page already loaded, so a check can read it rather than fetch it again. */
  bodyFor(url: string): string | undefined {
    return this.network.bodyFor(url);
  }

  /** A new manifest check begins; pass what this returns to `checkDone`. */
  checkBegins(): number {
    this.checked = null;
    this.generation += 1;
    return this.generation;
  }

  /** Takes a check's result, unless another reading or check came since it began. True when taken. */
  checkDone(ticket: number, result: Inspection): boolean {
    if (ticket !== this.generation) return false;
    this.checked = result;
    return true;
  }

  /** The manifest check of this reading, if one finished. */
  get inspection(): Inspection | null {
    return this.checked;
  }

  readPlayer(choice: GoalChoice): PlayerReading {
    return readPlayer(this.player.summary(), choice);
  }

  /** The requests read against the goal (with none yet, the summary says so: requestCount 0). */
  readNetwork(choice: GoalChoice): NetworkReading {
    const { summary, requests } = this.network.snapshot();
    return readNetwork(summary, requests, choice);
  }

  /** What the player page draws, since the last view (everything after a new reading). */
  playerView(): PlayerView {
    const view = this.player.view(this.playerSent);
    this.playerSent = this.player.partVersions;
    return { ...view, observed: this.observedPlayback() };
  }

  /** The window the playback's reading covers: from its start to its latest event. Null before a playback. */
  observedPlayback(): Observed | null {
    return this.playback ? { startedAt: this.playback.wallStart, spanMs: this.playback.lastT } : null;
  }

  /** The window the requests cover. Null before any request. */
  observedNetwork(): Observed | null {
    return this.network.observed;
  }

  /** The next views carry everything again (a new viewer, which holds nothing yet). */
  resendViews(): void {
    this.playerSent = null;
    this.networkSent = null;
  }

  /** What the request list draws, since the last view. */
  networkView(): NetworkView {
    const view = this.network.view(this.networkSent);
    this.networkSent = this.network.sent;
    return { ...view, observed: this.network.observed };
  }

  exportFile(kind: ExportKind, meta: ExportMeta): ExportFile {
    return buildExport(kind, this.player.snapshot(), meta, this.checked);
  }

  requestsCsv(fullUrls?: boolean): ExportFile {
    const { requests, observed } = this.network.snapshot();
    return networkRequestsCsv(requests, observed?.startedAt ?? null, fullUrls);
  }

  /**
   * A report to share of what this session read: `playback` and `network` say which readings go in (a reading with
   * nothing to read is left out). Each reading carries the window it covers, as this session measured it.
   */
  shareReport(about: { source: ReportSource; engine: string; choice: GoalChoice; playback: boolean; network: boolean; address?: string | null }): ShareReport {
    const readings: ReportReading[] = [];
    if (about.playback && this.playback) {
      const { summary, goal, evaluation } = this.readPlayer(about.choice);
      readings.push(playbackReading(summary, goal, evaluation.verdict, this.observedPlayback()));
    }
    if (about.network) {
      const { summary, requests } = this.network.snapshot();
      if (summary.requestCount > 0) {
        const { goal, evaluation } = readNetwork(summary, requests, about.choice);
        readings.push(networkReading(summary, goal, evaluation.verdict, this.network.observed));
      }
    }
    const address = about.address !== undefined ? about.address : (this.playback?.url ?? null);
    return shareReport({ source: about.source, engine: about.engine, address, readings, inspection: this.checked });
  }

  private newReading(): void {
    this.checked = null;
    this.generation += 1;
  }
}
