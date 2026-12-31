import { Aggregator, type AggregatorOptions } from './aggregator';
import { resolveGoal, resolveNetworkGoal, type Goal, type GoalChoice } from './diagnosis';
import { evaluateNetwork, evaluatePlayback, type Evaluation } from './evaluate';
import { buildExport, networkRequestsCsv, type ExportFile, type ExportKind, type ExportMeta } from './export';
import type { Inspection } from './inspect';
import { NetworkModel, type NetRequest, type NetworkSent, type NetworkSummary, type NetworkView } from './network';
import type { PlayerView, RawEvent, Summary, ViewSent } from './types';
import type { VerdictRequest } from './verdict';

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
  private networkSent: NetworkSent | null = null;

  constructor(options: AggregatorOptions = {}) {
    this.player = new Aggregator(options);
    this.network = new NetworkModel(options);
  }

  /** The player's events. True when one of them started a new playback (so a new reading). */
  addEvents(events: readonly RawEvent[]): boolean {
    this.player.push(events);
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
    return view;
  }

  /** What the request list draws, since the last view. */
  networkView(): NetworkView {
    const view = this.network.view(this.networkSent);
    this.networkSent = this.network.sent;
    return view;
  }

  exportFile(kind: ExportKind, meta: ExportMeta): ExportFile {
    return buildExport(kind, this.player.snapshot(), meta, this.checked);
  }

  requestsCsv(fullUrls?: boolean): ExportFile {
    return networkRequestsCsv(this.network.snapshot().requests, fullUrls);
  }

  private newReading(): void {
    this.checked = null;
    this.generation += 1;
  }
}
