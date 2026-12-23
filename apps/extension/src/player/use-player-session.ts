import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { ExportKind, Inspection, Snapshot, StreamProtocol } from '@segvue/core';
import { exportFileName, saveFile } from '../lib/download';
import { addRecent } from '../lib/recent';
import { Session } from './session';

export interface ActiveStream {
  url: string;
  protocol: StreamProtocol;
  /** Changes on every start, also when the same URL is played again. */
  id: number;
}

/**
 * The playback session of the player page: starts and stops Session, and
 * holds what it reports. Callbacks from a session that has been replaced are
 * ignored, so a slow start can't overwrite the newer stream's state.
 */
export function usePlayerSession() {
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef<Session | null>(null);
  const [active, setActive] = useState<ActiveStream | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [engineName, setEngineName] = useState('');
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [exported, setExported] = useState(false);
  const [locked, setLocked] = useState(-1);

  const start = useCallback((url: string, protocol: StreamProtocol) => {
    setFatal(null);
    setInspection(null);
    setInspecting(false);
    setLocked(-1);
    setSnapshot(null);
    setEngineName('');
    void addRecent(url);
    setActive({ url, protocol, id: Date.now() });
  }, []);

  useEffect(() => {
    if (!active || !video.current) return;
    const current = () => session.current === s;
    const s: Session = new Session(video.current, active.url, active.protocol, {
      onSnapshot: (next) => current() && setSnapshot(next),
      onFatal: (code) => current() && setFatal(code),
      onInspecting: () => current() && setInspecting(true),
      onInspection: (result) => {
        if (!current()) return;
        setInspecting(false);
        setInspection(result);
      },
      onExport: (file) => {
        saveFile(exportFileName(active.url, s.startedAt, file), file);
        setExported(true);
      },
    });
    session.current = s;
    s.start()
      .then(() => current() && setEngineName(s.engineName))
      .catch((err: unknown) => current() && setFatal(String(err)));
    return () => {
      s.dispose();
      if (current()) session.current = null;
    };
  }, [active]);

  const lock = useCallback((index: number) => {
    setLocked(index);
    session.current?.setLevel(index);
  }, []);
  const exportAs = useCallback((kind: ExportKind) => session.current?.requestExport(kind), []);
  const inspect = useCallback(() => session.current?.inspect(), []);

  return { video, active, snapshot, fatal, engineName, inspection, inspecting, exported, locked, start, lock, exportAs, inspect };
}
