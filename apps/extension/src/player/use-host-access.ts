import { useComputed } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { originPatterns } from '@segvue/core';
import type { PlayerState } from './use-player-session';

/**
 * When a stream fails to load, works out which hosts SegVue would need
 * access to, and asks for it. `retry` runs once access is granted.
 */
export function useHostAccess(state: PlayerState, retry: () => void) {
  const [missing, setMissing] = useState<string[]>([]);
  const [denied, setDenied] = useState(false);

  // A string, so the effect below runs only when the set of hosts changes.
  const failure = useComputed(() => {
    const url = state.active.value?.url;
    const { summary, log } = state.playback;
    if (!url || !summary.value) return null;
    const errors = log.value.filter((e) => e.kind === 'error');
    const blocked = state.fatal.value !== null || (summary.value.segmentCount === 0 && errors.length > 0);
    if (!blocked) return null;
    const urls = [url, ...errors.flatMap((e) => (e.kind === 'error' && e.url ? [e.url] : []))];
    return originPatterns(urls).join(' ');
  }).value;

  useEffect(() => {
    setDenied(false);
    if (!failure) {
      setMissing([]);
      return;
    }
    let cancelled = false;
    const patterns = failure.split(' ');
    void Promise.all(patterns.map((origin) => browser.permissions.contains({ origins: [origin] }))).then((has) => {
      if (!cancelled) setMissing(patterns.filter((_, i) => !has[i]));
    });
    return () => {
      cancelled = true;
    };
  }, [failure]);

  const allow = () => {
    // Must run straight from the click so Chrome shows the prompt.
    void browser.permissions.request({ origins: missing }).then((granted) => {
      if (granted) retry();
      else setDenied(true);
    });
  };

  const hosts = missing.map((m) => m.replace(/^https?:\/\//, '').replace(/\/\*$/, '')).join(', ');
  return { failed: failure !== null, missing, hosts, denied, allow };
}
