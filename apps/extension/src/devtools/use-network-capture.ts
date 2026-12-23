import { batch, signal } from '@preact/signals';
import { useCallback, useEffect, useMemo, useRef } from 'preact/hooks';
import type { Inspection, ManifestRow, NetRequest } from '@segvue/core';
import { exportFileName, saveFile } from '../lib/download';
import { CoreClient } from '../player/core-client';
import { toNetRequest, type HarEntry } from './har';
import { NetworkStore } from './network-store';

/** Requests are sent to the worker in batches, not one message each. */
const BATCH_MS = 300;

/**
 * Captures the inspected page's stream requests from the DevTools network log
 * and keeps the worker's view of them, plus manifest checks.
 */
function createCaptureState() {
  return {
    network: new NetworkStore(),
    inspection: signal<Inspection | null>(null),
    inspecting: signal(false),
    /** URL of the manifest being checked. */
    selected: signal<string | null>(null),
  };
}

export type CaptureState = ReturnType<typeof createCaptureState>;

export function useNetworkCapture() {
  const state = useMemo(createCaptureState, []);
  const core = useRef<CoreClient | null>(null);
  // Names export files after the first manifest seen.
  const firstManifest = useRef('');

  useEffect(() => {
    const client = new CoreClient({
      onNetwork: (next) => {
        firstManifest.current = next.manifests[0]?.url ?? '';
        state.network.apply(next);
      },
      onInspecting: () => (state.inspecting.value = true),
      onInspection: (result) =>
        batch(() => {
          state.inspecting.value = false;
          state.inspection.value = result;
        }),
      onExport: (file) => saveFile(exportFileName(firstManifest.current, Date.now(), file), file),
    });
    core.current = client;

    let pending: NetRequest[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;
    const flush = () => {
      timer = null;
      if (pending.length) client.sendNetwork(pending);
      pending = [];
    };
    const send = async (entries: HarEntry[]) => {
      const rows = (await Promise.all(entries.map(toNetRequest))).filter((r): r is NetRequest => r !== null);
      if (disposed || rows.length === 0) return;
      pending.push(...rows);
      timer ??= setTimeout(flush, BATCH_MS);
    };

    // Requests made before the panel opened, when Chrome kept them.
    browser.devtools.network.getHAR((log) => void send((log.entries ?? []) as HarEntry[]));
    const onFinished = (entry: HarEntry) => void send([entry]);
    const onNavigated = () => {
      pending = [];
      client.resetNetwork();
      clearInspection(state);
    };
    browser.devtools.network.onRequestFinished.addListener(onFinished);
    browser.devtools.network.onNavigated.addListener(onNavigated);
    return () => {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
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

  const exportCsv = useCallback(() => core.current?.exportNetwork(), []);

  return { state, clear, check, exportCsv };
}

function clearInspection(state: CaptureState): void {
  batch(() => {
    state.inspection.value = null;
    state.inspecting.value = false;
    state.selected.value = null;
  });
}
