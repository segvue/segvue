import { fullUrlsSetting } from '../lib/settings';
import { batch, signal } from '@preact/signals';
import { useCallback, useEffect, useMemo, useRef } from 'preact/hooks';
import type { Inspection, ManifestRow, NetRequest } from '@segvue/core';
import { exportFileName, saveFile } from '../lib/download';
import { mapLimit } from '../lib/map-limit';
import { CoreClient } from '../player/core-client';
import { newestPerUrl, toNetRequest, type HarEntry } from './har';
import { NetworkStore } from './network-store';

/** Requests are sent to the worker in batches, not one message each. */
const BATCH_MS = 300;
/** Bodies read at once when the panel opens on a page with a long history. */
const READ_LIMIT = 6;

function createCaptureState() {
  return {
    network: new NetworkStore(),
    inspection: signal<Inspection | null>(null),
    inspecting: signal(false),
    /** URL of the manifest being checked. */
    selected: signal<string | null>(null),
    /** Set when the analysis worker failed a step or had to restart. */
    coreError: signal(false),
  };
}

export type CaptureState = ReturnType<typeof createCaptureState>;

/**
 * Captures the inspected page's stream requests from the DevTools network log
 * and keeps the worker's view of them, plus manifest checks.
 */
export function useNetworkCapture() {
  const state = useMemo(createCaptureState, []);
  const core = useRef<CoreClient | null>(null);
  // Names export files after the first manifest seen.
  const firstManifest = useRef('');

  useEffect(() => {
    void fullUrlsSetting.load();
    let pending: NetRequest[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const loadHistory = () =>
      // Requests made before the panel opened, when Chrome kept them.
      browser.devtools.network.getHAR((log) => {
        const entries = (log.entries ?? []) as HarEntry[];
        const newest = newestPerUrl(entries);
        void mapLimit(entries, READ_LIMIT, (entry, i) => toNetRequest(entry, newest.has(i))).then((rows) => {
          const kept = rows.filter((r): r is NetRequest => r !== null);
          if (!disposed && kept.length) client.sendNetwork(kept);
        });
      });

    const client = new CoreClient({
      onNetwork: (view) => {
        if (view.manifests) firstManifest.current = view.manifests[0]?.url ?? '';
        state.network.apply(view);
      },
      onInspecting: () => (state.inspecting.value = true),
      onInspection: (result) =>
        batch(() => {
          state.inspecting.value = false;
          state.inspection.value = result;
        }),
      onExport: (file) => saveFile(exportFileName(firstManifest.current, Date.now(), file), file),
      onError: (during) =>
        batch(() => {
          state.coreError.value = true;
          if (during === 'inspect') state.inspecting.value = false;
        }),
      // A new worker starts empty: read the page's requests again.
      onRestart: () => {
        pending = [];
        state.network.reset();
        clearInspection(state);
        loadHistory();
      },
    });
    core.current = client;

    const flush = () => {
      timer = null;
      if (pending.length) client.sendNetwork(pending);
      pending = [];
    };
    const send = async (entries: HarEntry[]) => {
      const rows = (await Promise.all(entries.map((e) => toNetRequest(e)))).filter((r): r is NetRequest => r !== null);
      if (disposed || rows.length === 0) return;
      pending.push(...rows);
      timer ??= setTimeout(flush, BATCH_MS);
    };

    loadHistory();
    const onFinished = (entry: HarEntry) => void send([entry]);
    const onNavigated = () => {
      pending = [];
      client.resetNetwork();
      clearInspection(state);
    };
    // Another DevTools tab in front: don't redraw until the panel shows again.
    const onVisibility = () => state.network.setHidden(document.hidden);
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    browser.devtools.network.onRequestFinished.addListener(onFinished);
    browser.devtools.network.onNavigated.addListener(onNavigated);
    return () => {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      browser.devtools.network.onRequestFinished.removeListener(onFinished);
      browser.devtools.network.onNavigated.removeListener(onNavigated);
      client.terminate();
      core.current = null;
    };
  }, [state]);

  const clear = useCallback(() => {
    core.current?.resetNetwork();
    clearInspection(state);
  }, [state]);

  const check = useCallback(
    (m: ManifestRow) => {
      batch(() => {
        state.selected.value = m.url;
        state.inspection.value = null;
      });
      core.current?.inspect(m.url, m.kind === 'dashManifest' ? 'dash' : 'hls');
    },
    [state],
  );

  const exportCsv = useCallback(() => core.current?.exportNetwork(fullUrlsSetting.value.value), []);

  return { state, clear, check, exportCsv };
}

function clearInspection(state: CaptureState): void {
  batch(() => {
    state.inspection.value = null;
    state.inspecting.value = false;
    state.selected.value = null;
  });
}
