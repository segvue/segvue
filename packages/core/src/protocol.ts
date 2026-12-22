import type { ExportFile, ExportKind, ExportMeta } from './export';
import type { Inspection } from './inspect';
import type { NetRequest, NetworkSnapshot } from './network';
import type { RawEvent, Snapshot, StreamProtocol } from './types';

/** Messages from the UI thread to the core worker. */
export type ToWorker =
  | { type: 'events'; events: RawEvent[] }
  | { type: 'reset' }
  | { type: 'inspect'; url: string; protocol: StreamProtocol }
  | { type: 'export'; kind: ExportKind; meta: ExportMeta }
  // DevTools panel
  | { type: 'net'; requests: NetRequest[] }
  | { type: 'netReset' }
  | { type: 'netExport' };

/** Messages from the core worker to the UI thread. */
export type FromWorker =
  | { type: 'snapshot'; snapshot: Snapshot }
  | { type: 'inspecting' }
  | { type: 'inspection'; inspection: Inspection }
  | { type: 'export'; file: ExportFile }
  | { type: 'net'; snapshot: NetworkSnapshot };
