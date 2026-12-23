/**
 * The inspected page's own <video> element, read from DevTools: what the
 * site's player shows the viewer, whatever player it is. Read only; the page
 * gets a few event listeners on the video to count stalls between reads.
 */

export interface PageVideo {
  /** How many video elements the page has; 0 when none was found. */
  count: number;
  currentTime: number;
  /** Seconds; null for live or when unknown. */
  duration: number | null;
  live: boolean;
  paused: boolean;
  ended: boolean;
  seeking: boolean;
  readyState: number;
  /** Decoded frame size. */
  width: number;
  height: number;
  /** Size on screen, in device pixels. */
  boxWidth: number;
  boxHeight: number;
  rate: number;
  bufferAhead: number;
  droppedFrames: number | null;
  totalFrames: number | null;
  /** Rebuffering stalls after playback started, seeks left out. */
  stalls: number;
  stallMs: number;
  stalled: boolean;
  /** Fed by Media Source Extensions (a blob: source), as streaming players do. */
  mse: boolean;
  /** MediaError code, when the element has one. */
  error: number | null;
}

/**
 * Runs in the page. Picks the video most likely to be the main player:
 * playing first, then the largest. Looks in same-origin frames and, when the
 * light DOM has none, in open shadow roots.
 */
export const PAGE_VIDEO_EXPR = `(() => {
  const found = [];
  const collect = (root) => { for (const v of root.querySelectorAll('video')) found.push(v); };
  collect(document);
  for (const f of document.querySelectorAll('iframe')) { try { if (f.contentDocument) collect(f.contentDocument); } catch (e) {} }
  if (!found.length) {
    const walk = (root) => { for (const el of root.querySelectorAll('*')) if (el.shadowRoot) { collect(el.shadowRoot); walk(el.shadowRoot); } };
    walk(document);
  }
  if (!found.length) return { count: 0 };
  const score = (v) => (v.paused ? 0 : 1e9) + (v.readyState > 0 ? 1e8 : 0) + v.clientWidth * v.clientHeight;
  const v = found.slice().sort((a, b) => score(b) - score(a))[0];
  const key = Symbol.for('segvue.pageVideo');
  const store = window[key] || (window[key] = new WeakMap());
  let st = store.get(v);
  if (!st) {
    st = { stalls: 0, stallMs: 0, since: null };
    const end = () => { if (st.since !== null) { st.stallMs += performance.now() - st.since; st.since = null; } };
    v.addEventListener('waiting', () => { if (!v.seeking && v.currentTime > 0 && st.since === null) { st.stalls += 1; st.since = performance.now(); } });
    v.addEventListener('playing', end);
    v.addEventListener('pause', end);
    v.addEventListener('seeking', end);
    v.addEventListener('emptied', end);
    store.set(v, st);
  }
  let ahead = 0;
  const b = v.buffered;
  for (let i = 0; i < b.length; i += 1) if (b.start(i) <= v.currentTime + 0.25 && b.end(i) > v.currentTime) ahead = b.end(i) - v.currentTime;
  const q = typeof v.getVideoPlaybackQuality === 'function' ? v.getVideoPlaybackQuality() : null;
  const dpr = (v.ownerDocument.defaultView || window).devicePixelRatio || 1;
  return {
    count: found.length,
    currentTime: v.currentTime,
    duration: Number.isFinite(v.duration) ? v.duration : null,
    live: v.duration === Infinity,
    paused: v.paused,
    ended: v.ended,
    seeking: v.seeking,
    readyState: v.readyState,
    width: v.videoWidth,
    height: v.videoHeight,
    boxWidth: Math.round(v.clientWidth * dpr),
    boxHeight: Math.round(v.clientHeight * dpr),
    rate: v.playbackRate,
    bufferAhead: ahead,
    droppedFrames: q ? q.droppedVideoFrames : null,
    totalFrames: q ? q.totalVideoFrames : null,
    stalls: st.stalls,
    stallMs: st.stallMs + (st.since !== null ? performance.now() - st.since : 0),
    stalled: st.since !== null,
    mse: (v.currentSrc || '').startsWith('blob:') || !!v.srcObject,
    error: v.error ? v.error.code : null,
  };
})()`;

/** Reads the page's video once; null when the page can't be read (such as a chrome:// page). */
export function readPageVideo(): Promise<PageVideo | null> {
  return new Promise((resolve) => {
    try {
      browser.devtools.inspectedWindow.eval(PAGE_VIDEO_EXPR, (result: unknown, error?: unknown) => {
        if (error || !result || typeof result !== 'object') return resolve(null);
        resolve(result as PageVideo);
      });
    } catch {
      resolve(null);
    }
  });
}

export type PageVideoState = 'none' | 'error' | 'ended' | 'stalled' | 'paused' | 'playing' | 'loading';

export function pageVideoState(v: PageVideo | null): PageVideoState {
  if (!v || v.count === 0) return 'none';
  if (v.error !== null) return 'error';
  if (v.ended) return 'ended';
  if (v.stalled) return 'stalled';
  if (v.paused) return 'paused';
  return v.readyState >= 3 ? 'playing' : 'loading';
}

/** Share of decoded frames dropped, 0 to 1; null before any frame. */
export function droppedShare(v: PageVideo): number | null {
  return v.totalFrames && v.droppedFrames !== null ? v.droppedFrames / v.totalFrames : null;
}

/** How much the picture is scaled up on screen; above 1.5 it looks soft. Null when unknown. */
export function upscale(v: PageVideo): number | null {
  if (!v.width || !v.height || !v.boxWidth || !v.boxHeight) return null;
  // The video is fitted inside its box, keeping its shape.
  return Math.min(v.boxWidth / v.width, v.boxHeight / v.height);
}
