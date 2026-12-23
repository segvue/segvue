import { CORS_PROBE_TIMEOUT_MS, isProbeResult, probeable, type ProbeRequest, type ProbeResult } from './cors-protocol';

/**
 * Asks the sandboxed probe page whether URLs can be read from another site.
 * One hidden frame serves all questions; dispose() removes it.
 */
export class CorsProbe {
  private frame: HTMLIFrameElement | null = null;
  private ready: Promise<Window> | null = null;
  private nextId = 1;
  private readonly waiting = new Map<number, (result: ProbeResult['result']) => void>();
  private readonly onMessage = (event: MessageEvent) => {
    if (!this.frame || event.source !== this.frame.contentWindow || !isProbeResult(event.data)) return;
    const resolve = this.waiting.get(event.data.id);
    if (!resolve) return;
    this.waiting.delete(event.data.id);
    resolve(event.data.result);
  };

  constructor(private readonly pageUrl: string) {}

  /** 'skipped' for URLs a web page couldn't load at all, where CORS isn't the question. */
  async check(url: string, headers: Record<string, string> = {}): Promise<ProbeResult['result'] | 'skipped'> {
    if (!probeable(url)) return 'skipped';
    const target = await this.open();
    const id = this.nextId++;
    return new Promise((resolve) => {
      // The page has its own timeout; this one covers a frame that never answers.
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        resolve('unknown');
      }, CORS_PROBE_TIMEOUT_MS + 2000);
      this.waiting.set(id, (result) => {
        clearTimeout(timer);
        resolve(result);
      });
      const msg: ProbeRequest = { type: 'segvue-cors-probe', id, url, headers };
      // The sandbox has an opaque origin, so it can't be named as the target.
      target.postMessage(msg, '*');
    });
  }

  dispose(): void {
    window.removeEventListener('message', this.onMessage);
    this.frame?.remove();
    this.frame = null;
    this.ready = null;
    for (const resolve of this.waiting.values()) resolve('unknown');
    this.waiting.clear();
  }

  private open(): Promise<Window> {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      const frame = document.createElement('iframe');
      frame.hidden = true;
      frame.setAttribute('aria-hidden', 'true');
      frame.src = this.pageUrl;
      frame.addEventListener('load', () => (frame.contentWindow ? resolve(frame.contentWindow) : reject(new Error('no probe frame'))), { once: true });
      window.addEventListener('message', this.onMessage);
      document.body.append(frame);
      this.frame = frame;
    });
    return this.ready;
  }
}
