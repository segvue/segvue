import { batch, computed, signal } from '@preact/signals';
import type { ManifestRow, NetworkSnapshot, NetworkSummary, RequestRow } from '@segvue/core';
import { sameFields, sameRows } from '../lib/same';

/** The DevTools panel's view of the worker, a signal per part. */
export class NetworkStore {
  readonly manifests = signal<ManifestRow[]>([]);
  readonly requests = signal<RequestRow[]>([]);
  readonly summary = signal<NetworkSummary | null>(null);

  readonly hasData = computed(() => (this.summary.value?.requestCount ?? 0) > 0);

  apply(snap: NetworkSnapshot): void {
    batch(() => {
      if (!sameRows(this.manifests.value, snap.manifests)) this.manifests.value = snap.manifests;
      if (!sameRows(this.requests.value, snap.requests)) this.requests.value = snap.requests;
      if (!this.summary.value || !sameFields(this.summary.value, snap.summary)) this.summary.value = snap.summary;
    });
  }
}
