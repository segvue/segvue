import type { ExportFile, ExportKind, ExportMeta } from './export';
import type { Inspection } from './inspect';

/** What an export is for: a file download, or a session kept in the extension's storage. */
export type ExportPurpose = 'download' | 'save';
import type { RequestOptions } from './request';
import type { NetRequest, NetworkView } from './network';
import type { PlayerView, RawEvent, StreamProtocol } from './types';

/** Messages from the UI thread to the core worker. */
export type ToWorker =
  | { type: 'events'; events: RawEvent[] }
  | { type: 'reset' }
  | { type: 'inspect'; url: string; protocol: StreamProtocol; request?: RequestOptions }
  /** `purpose` comes back with the file, so a save and a download in flight can't take each other's reply. */
  | { type: 'export'; kind: ExportKind; meta: ExportMeta; purpose: ExportPurpose }
  // DevTools panel
  | { type: 'net'; requests: NetRequest[] }
  | { type: 'netReset' }
  | { type: 'netExport'; fullUrls?: boolean };

/** Messages from the core worker to the UI thread. */
export type FromWorker =
  | { type: 'view'; view: PlayerView }
  | { type: 'inspecting' }
  /** The check in progress was dropped by a reset, a new session or a newer check. */
  | { type: 'inspectCancelled' }
  | { type: 'inspection'; inspection: Inspection }
  | { type: 'export'; file: ExportFile; purpose: ExportPurpose }
  | { type: 'net'; view: NetworkView }
  /** A message failed in the worker; `during` is the message type it was handling. */
  /** `purpose` is set when an export failed, so a failed download isn't taken for a failed save. */
  | { type: 'error'; during: ToWorker['type']; message: string; purpose?: ExportPurpose };
