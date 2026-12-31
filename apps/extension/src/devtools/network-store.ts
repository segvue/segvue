import { batch, computed, signal } from '@preact/signals';
import type { ManifestRow, NetworkSummary, NetworkView, Observed, RequestRow } from '@segvue/core';
import { sameFields, sameWindow } from '../lib/same';
import { mergeNetworkViews } from '../lib/view-merge';

/**
 * The DevTools panel's view of the worker, a signal per part. The worker
 * sends only new requests; the store adds them and drops the ones the worker
 * no longer keeps. While the panel is hidden, views are combined and drawn
 * once it shows.
 */
export class NetworkStore {
  readonly manifests = signal<ManifestRow[]>([]);
  readonly requests = signal<RequestRow[]>([]);
  readonly summary = signal<NetworkSummary | null>(null);
  /** The window the requests cover, as the core's session measured it. */
  readonly observed = signal<Observed | null>(null);

  readonly hasData = computed(() => (this.summary.value?.requestCount ?? 0) > 0);

  private hidden = false;
  private pending: NetworkView | null = null;

  apply(view: NetworkView): void {
    if (this.hidden) {
      this.pending = mergeNetworkViews(this.pending, view);
      return;
    }
    batch(() => {
      if (view.manifests) this.manifests.value = view.manifests;
      const next = nextRequests(this.requests.value, view);
      if (next !== this.requests.value) this.requests.value = next;
      if (!this.summary.value || !sameFields(this.summary.value, view.summary)) this.summary.value = view.summary;
      if (view.observed !== undefined && !sameWindow(this.observed.value, view.observed)) this.observed.value = view.observed;
    });
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    if (hidden || !this.pending) return;
    const view = this.pending;
    this.pending = null;
    this.apply(view);
  }

  reset(): void {
    this.pending = null;
    batch(() => {
      this.manifests.value = [];
      this.requests.value = [];
      this.summary.value = null;
      this.observed.value = null;
    });
  }
}

/** The request list after a view; the same array when nothing changed. */
export function nextRequests(current: RequestRow[], view: NetworkView): RequestRow[] {
  if (view.replace) return view.added;
  const first = view.firstRequestId;
  let drop = 0;
  if (first !== null) while (drop < current.length && (current[drop] as RequestRow).id < first) drop += 1;
  if (drop === 0 && view.added.length === 0) return current;
  return drop === 0 ? current.concat(view.added) : current.slice(drop).concat(view.added);
}
