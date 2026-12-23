import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Inspection, ManifestRow, NetRequest, NetworkSnapshot } from '@segvue/core';
import { exportFileName, saveFile } from '../lib/download';
import { CoreClient } from '../player/core-client';
import { toNetRequest, type HarEntry } from './har';

/** Requests are sent to the worker in batches, not one message each. */
const BATCH_MS = 300;

/**
 * Captures the inspected page's stream requests from the DevTools network log
 * and keeps the worker's view of them, plus manifest checks.
 */
export function useNetworkCapture() {
  const [snap, setSnap] = useState<NetworkSnapshot | null>(null);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const core = useRef<CoreClient | null>(null);
  // Names export files after the first manifest seen.
  const firstManifest = useRef('');

  useEffect(() => {
    const client = new CoreClient({
      onNetwork: (next) => {
        firstManifest.current = next.manifests[0]?.url ?? '';
        setSnap(next);
      },
      onInspecting: () => setInspecting(true),
      onInspection: (result) => {
        setInspecting(false);
        setInspection(result);
      },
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
      setInspection(null);
      setInspecting(false);
      setSelected(null);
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
  }, []);

  const clear = useCallback(() => {
    core.current?.resetNetwork();
    setInspection(null);
    setInspecting(false);
    setSelected(null);
  }, []);

  const check = useCallback((m: ManifestRow) => {
    setSelected(m.url);
    setInspection(null);
    core.current?.inspect(m.url, m.kind === 'dashManifest' ? 'dash' : 'hls');
  }, []);

  const exportCsv = useCallback(() => core.current?.exportNetwork(), []);

  return { snap, inspection, inspecting, selected, clear, check, exportCsv };
}
