import type { ExportFile, ExportKind, ExportMeta } from './export';
import type { Inspection } from './inspect';
import type { RequestOptions } from './request';
import type { NetRequest, NetworkView } from './network';
import type { PlayerView, RawEvent, StreamProtocol } from './types';

/** Messages from the UI thread to the core worker. */
export type ToWorker =
  | { type: 'events'; events: RawEvent[] }
  | { type: 'reset' }
  | { type: 'inspect'; url: string; protocol: StreamProtocol; request?: RequestOptions }
  | { type: 'export'; kind: ExportKind; meta: ExportMeta }
  // DevTools panel
  | { type: 'net'; requests: NetRequest[] }
  | { type: 'netReset' }
  | { type: 'netExport'; fullUrls?: boolean };

/** Messages from the core worker to the UI thread. */
export type FromWorker =
  | { type: 'view'; view: PlayerView }
  | { type: 'inspecting' }
  | { type: 'inspection'; inspection: Inspection }
  | { type: 'export'; file: ExportFile }
  | { type: 'net'; view: NetworkView }
  /** A message failed in the worker; `during` is the message type it was handling. */
  | { type: 'error'; during: ToWorker['type']; message: string };
