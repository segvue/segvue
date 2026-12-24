import { batch, signal } from '@preact/signals';
import { useCallback, useEffect, useMemo, useRef } from 'preact/hooks';
import { savedFromExport, type ExportKind, type Finding, type Inspection, type RequestOptions, type StreamProtocol, type TrackKind } from '@segvue/core';
import { exportFileName, saveFile } from '../lib/download';
import { addRecent } from '../lib/recent';
import { newSessionId, storeSaved } from '../lib/saved-sessions';
import { NO_TRACKS, type EngineTracks } from './engine';
import { PlaybackStore } from './playback-store';
import { nextSaveStatus, type SaveStatus } from './save-status';
import { Session } from './session';

export interface ActiveStream {
  url: string;
  protocol: StreamProtocol;
  /** Headers and cookies for this stream's requests; kept in memory only. */
  request: RequestOptions;
  /** Changes on every start, also when the same URL is played again. */
  id: number;
}

/** What the player page shows about the current stream, as signals. */
function createPlayerState() {
  return {
    active: signal<ActiveStream | null>(null),
    fatal: signal<string | null>(null),
    engineName: signal(''),
    inspection: signal<Inspection | null>(null),
    inspecting: signal(false),
    /** Stream URLs a web page on another site couldn't read. */
    cors: signal<Finding[]>([]),
    exported: signal(false),
    locked: signal(-1),
    /** Audio and subtitle tracks the player offers, and the ones playing. */
    tracks: signal<EngineTracks>(NO_TRACKS),
    /** Saving the session for comparison: idle, in progress, done, or failed. */
    saved: signal<SaveStatus>('idle'),
    /** Set when the analysis worker failed a step or had to restart; playback goes on. */
    coreError: signal(false),
    playback: new PlaybackStore(),
  };
}

export type PlayerState = ReturnType<typeof createPlayerState>;

/**
 * The playback session of the player page: starts and stops Session, and
 * holds what it reports. Callbacks from a session that has been replaced are
 * ignored, so a slow start can't overwrite the newer stream's state.
 */
export function usePlayerSession() {
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef<Session | null>(null);
  const state = useMemo(createPlayerState, []);
  const active = state.active.value;

  const start = useCallback(
    (url: string, protocol: StreamProtocol, request: RequestOptions) => {
      batch(() => {
        state.fatal.value = null;
        state.inspection.value = null;
        state.inspecting.value = false;
        state.cors.value = [];
        state.locked.value = -1;
        state.tracks.value = NO_TRACKS;
        state.saved.value = 'idle';
        state.engineName.value = '';
        state.coreError.value = false;
        state.playback.reset();
        state.active.value = { url, protocol, request, id: Date.now() };
      });
      void addRecent(url);
    },
    [state],
  );

  useEffect(() => {
    if (!active || !video.current) return;
    const current = () => session.current === s;
    const s: Session = new Session(
      video.current,
      active.url,
      active.protocol,
      {
        onView: (view) => current() && state.playback.apply(view),
        onCoreError: (during, _message, purpose) => {
          if (!current()) return;
          batch(() => {
            state.coreError.value = true;
            if (during === 'inspect') state.inspecting.value = false;
            // A save whose export failed gets no reply; without this it would show as saving forever.
            // A failed download leaves a save on its way alone.
            if (during === 'export') state.saved.value = nextSaveStatus(state.saved.value, { type: 'exportFailed', purpose });
          });
        },
        onCoreRestart: () => {
          if (!current()) return;
          batch(() => {
            state.playback.reset();
            state.inspecting.value = false;
            state.saved.value = nextSaveStatus(state.saved.value, { type: 'workerRestarted' });
          });
        },
        onFatal: (code) => current() && (state.fatal.value = code),
        onInspecting: () => current() && (state.inspecting.value = true),
        onInspectCancelled: () => current() && (state.inspecting.value = false),
        onInspection: (result) => {
          if (!current()) return;
          batch(() => {
            state.inspecting.value = false;
            state.inspection.value = result;
          });
        },
        onCorsFinding: (f) => current() && (state.cors.value = [...state.cors.value, f]),
        onTracks: (tracks) => current() && (state.tracks.value = tracks),
        onExport: (file, purpose) => {
          if (purpose === 'save') {
            const saved = savedFromExport(file.text, { id: newSessionId(), savedAt: Date.now(), source: 'saved' });
            if (!saved) {
              state.saved.value = nextSaveStatus(state.saved.value, { type: 'storeFailed' });
              return;
            }
            storeSaved(saved)
              .then(() => current() && (state.saved.value = nextSaveStatus(state.saved.value, { type: 'stored' })))
              .catch(() => current() && (state.saved.value = nextSaveStatus(state.saved.value, { type: 'storeFailed' })));
            return;
          }
          saveFile(exportFileName(active.url, s.startedAt, file), file);
          state.exported.value = true;
        },
      },
      active.request,
    );
    session.current = s;
    s.start()
      .then(() => current() && (state.engineName.value = s.engineName))
      .catch((err: unknown) => current() && (state.fatal.value = String(err)));
    return () => {
      s.dispose();
      if (current()) session.current = null;
    };
  }, [active, state]);

  // Hidden tabs don't redraw; what arrives meanwhile is drawn when the tab shows again.
  useEffect(() => {
    const sync = () => state.playback.setHidden(document.hidden);
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, [state]);

  const lock = useCallback(
    (index: number) => {
      state.locked.value = index;
      session.current?.setLevel(index);
    },
    [state],
  );
  const track = useCallback((kind: TrackKind, id: number) => session.current?.setTrack(kind, id), []);
  const exportAs = useCallback((kind: ExportKind) => session.current?.requestExport(kind), []);
  const inspect = useCallback(() => session.current?.inspect(), []);
  const save = useCallback(() => {
    if (!session.current) return;
    state.saved.value = nextSaveStatus(state.saved.value, { type: 'request' });
    session.current.requestExport('json', 'save');
  }, [state]);

  return { video, state, start, lock, track, exportAs, inspect, save };
}
