import type { DrmEvent, Summary } from '../types';
import type { MetricContext } from './context';

/** Key statuses that keep the content from playing; usable, released and status-pending don't. */
const BLOCKING = new Set(['output-restricted', 'expired', 'internal-error', 'output-downscaled']);

type DrmFigures = Pick<
  Summary,
  'keySystem' | 'licenseCount' | 'licenseMs' | 'maxLicenseMs' | 'licenseFailCount' | 'keyIssue' | 'keyFileCount' | 'keyFileMs' | 'maxKeyFileMs' | 'keyFileFailCount'
>;

/** The key system, license requests and key problems of a protected stream. */
export class DrmCollector {
  private keySystem: string | null = null;
  private licenseCount = 0;
  private licenseMs: number | null = null;
  private maxLicenseMs: number | null = null;
  private licenseFailCount = 0;
  private keyIssue: string | null = null;
  private readonly keyFiles = new Set<string>();
  private keyFileMs: number | null = null;
  private maxKeyFileMs: number | null = null;
  private keyFileFailCount = 0;

  constructor(private readonly ctx: MetricContext) {}

  apply(e: DrmEvent): void {
    switch (e.phase) {
      case 'keySystem':
        this.keySystem = e.system;
        return;
      case 'license': {
        const ms = Math.max(0, e.durationMs);
        this.licenseCount += 1;
        this.licenseMs ??= ms;
        this.maxLicenseMs = Math.max(this.maxLicenseMs ?? 0, ms);
        this.ctx.log({ kind: 'license', t: e.t, durationMs: ms, system: this.keySystem });
        return;
      }
      case 'licenseFailed':
        this.licenseFailCount += 1;
        this.ctx.log({ kind: 'licenseFailed', t: e.t, status: e.status, system: this.keySystem });
        return;
      case 'keyFile': {
        // Each distinct key counts once; a player reuses a key it already holds.
        if (this.keyFiles.has(e.url)) return;
        const ms = Math.max(0, e.durationMs);
        this.keyFiles.add(e.url);
        this.keyFileMs ??= ms;
        this.maxKeyFileMs = Math.max(this.maxKeyFileMs ?? 0, ms);
        this.ctx.log({ kind: 'keyFile', t: e.t, durationMs: ms, index: this.keyFiles.size });
        return;
      }
      case 'keyFileFailed':
        this.keyFileFailCount += 1;
        this.ctx.log({ kind: 'keyFileFailed', t: e.t, status: e.status });
        return;
      case 'keyStatus':
        if (!BLOCKING.has(e.status) || this.keyIssue === e.status) return;
        this.keyIssue = e.status;
        this.ctx.log({ kind: 'keyStatus', t: e.t, status: e.status });
        return;
    }
  }

  figures(): DrmFigures {
    return {
      keySystem: this.keySystem,
      licenseCount: this.licenseCount,
      licenseMs: this.licenseMs,
      maxLicenseMs: this.maxLicenseMs,
      licenseFailCount: this.licenseFailCount,
      keyIssue: this.keyIssue,
      keyFileCount: this.keyFiles.size,
      keyFileMs: this.keyFileMs,
      maxKeyFileMs: this.maxKeyFileMs,
      keyFileFailCount: this.keyFileFailCount,
    };
  }
}
