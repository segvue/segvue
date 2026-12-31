import { describe, expect, it } from 'vitest';
import { Aggregator, evaluateNetwork, evaluatePlayback, NetworkModel, resolveGoal, resolveNetworkGoal, Session, type Inspection, type NetRequest, type RawEvent } from '../src';
import { syntheticCases } from './captures/synthetic';

const inspection = (url: string): Inspection => ({ url, protocol: 'hls', checkedAt: 0, findings: [], variants: [], renditions: [], raw: [] }) as Inspection;
const start = (url: string): RawEvent => ({ type: 'session', t: 0, url, protocol: 'hls', engine: 'hls.js' }) as RawEvent;
const req = (url: string, startedAt = 1_000_000): NetRequest => ({
  url,
  status: 200,
  mimeType: '',
  startedAt,
  time: 100,
  timings: { blocked: -1, dns: -1, connect: -1, ssl: -1, send: 1, wait: 40, receive: 59 },
  bytes: 1000,
});

describe('Session', () => {
  it('reads every capture exactly as the core parts read it on their own', () => {
    for (const capture of Object.values(syntheticCases())) {
      const c = { capture };
      const session = new Session();
      if (c.capture.source === 'player') {
        session.addEvents(c.capture.events);
        const agg = new Aggregator();
        agg.push(c.capture.events);
        const s = agg.summary();
        expect(session.readPlayer(c.capture.goal).evaluation).toEqual(evaluatePlayback(s, resolveGoal(c.capture.goal, s.live)));
      } else {
        session.addRequests(c.capture.requests);
        const model = new NetworkModel();
        model.push(c.capture.requests);
        const { summary, requests } = model.snapshot();
        expect(session.readNetwork(c.capture.goal).evaluation).toEqual(evaluateNetwork(summary, resolveNetworkGoal(c.capture.goal, summary.streamLive), requests));
      }
    }
  });

  it('drops the check with every new reading, and takes no check that began before one', () => {
    for (const next of [(s: Session) => s.resetPlayer(), (s: Session) => s.resetNetwork(), (s: Session) => s.addEvents([start('https://a/2.m3u8')]), (s: Session) => s.checkBegins()]) {
      const s = new Session();
      s.addEvents([start('https://a/1.m3u8')]);
      const first = s.checkBegins();
      expect(s.checkDone(first, inspection('https://a/1.m3u8'))).toBe(true);
      expect(s.inspection?.url).toBe('https://a/1.m3u8');
      const late = s.checkBegins();
      next(s);
      expect(s.inspection).toBeNull();
      expect(s.checkDone(late, inspection('https://a/late.m3u8'))).toBe(false);
      expect(s.inspection).toBeNull();
      expect(s.exportFile('json', { app: 'SegVue', appVersion: 't', engine: 'hls.js', startedAt: 0, exportedAt: 0 }).text).not.toContain('late.m3u8');
    }
  });

  it('keeps the check through events of the same playback and through requests', () => {
    const s = new Session();
    s.addEvents([start('https://a/1.m3u8')]);
    s.checkDone(s.checkBegins(), inspection('https://a/1.m3u8'));
    expect(s.addEvents([{ type: 'track', t: 1, phase: 'list', kind: 'audio', count: 2 }])).toBe(false);
    s.addRequests([req('https://a/1.m3u8')]);
    expect(s.inspection?.url).toBe('https://a/1.m3u8');
  });

  it('sends everything again in the next view after a new reading, and only changes otherwise', () => {
    const s = new Session();
    s.addRequests([req('https://a/1.ts'), req('https://a/2.ts')]);
    expect(s.networkView()).toMatchObject({ replace: true, added: [{}, {}] });
    s.addRequests([req('https://a/3.ts')]);
    expect(s.networkView()).toMatchObject({ replace: false, added: [{ url: 'https://a/3.ts' }] });
    s.resetNetwork();
    expect(s.networkView()).toMatchObject({ replace: true, added: [] });
    s.addEvents([start('https://a/1.m3u8')]);
    expect(s.playerView().log).toBeDefined();
    expect(s.playerView().log).toBeUndefined();
    s.addEvents([start('https://a/2.m3u8')]);
    expect(s.playerView().log).toBeDefined();
  });

  it('says that no request came yet, rather than reading nothing', () => {
    expect(new Session().readNetwork('auto').summary.requestCount).toBe(0);
  });
});
