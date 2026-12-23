import { render } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { AlignedData } from 'uplot';
import { detectProtocol, isStreamUrl, originPatterns, type ExportKind, type Inspection, type Snapshot, type StreamProtocol } from '@segvue/core';
import { Chart } from '@/src/components/Chart';
import { EventLog } from '@/src/components/EventLog';
import { InspectionPanel } from '@/src/components/InspectionPanel';
import { Ladder } from '@/src/components/Ladder';
import { SummaryCards } from '@/src/components/SummaryCards';
import { SupportNote } from '@/src/components/SupportNote';
import { formatBitrate, formatMs, formatRatio, formatSeconds } from '@/src/lib/format';
import { currentLanguage, initLanguage, localizeDocument, t } from '@/src/lib/i18n';
import { Brand, Icon } from '@/src/components/Icon';
import { LanguageMenu, useLanguage } from '@/src/components/LanguageMenu';
import { addRecent } from '@/src/lib/recent';
import { positiveOrNull } from '@/src/lib/series';
import { exportFileName, saveFile } from '@/src/lib/download';
import { Session } from '@/src/player/session';
import { watchPanel } from '@/src/lib/panel-link';
import '@/src/styles.css';
import './player.css';

type ProtocolChoice = 'auto' | StreamProtocol;

const mbps = (bps: number | null) => (bps === null ? null : bps / 1_000_000);

function readParams(): { url: string; type: ProtocolChoice } {
  const params = new URLSearchParams(location.search);
  const type = params.get('type');
  // Auto-open redirects put the stream URL, unescaped, in the hash.
  const fromHash = location.hash.length > 1 ? location.hash.slice(1) : '';
  return {
    url: params.get('url') ?? fromHash,
    type: type === 'hls' || type === 'dash' ? type : 'auto',
  };
}

function App() {
  useLanguage();
  const lang = currentLanguage();
  const initial = useMemo(readParams, []);
  const [input, setInput] = useState(initial.url);
  const [choice, setChoice] = useState<ProtocolChoice>(initial.type);
  const [active, setActive] = useState<{ url: string; protocol: StreamProtocol; id: number } | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [locked, setLocked] = useState(-1);
  const [engineName, setEngineName] = useState('');
  // Host patterns SegVue has no access to but this stream seems to need.
  const [missing, setMissing] = useState<string[]>([]);
  const [accessDenied, setAccessDenied] = useState(false);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [exported, setExported] = useState(false);
  // True while SegVue's DevTools panel is open on this tab; the chart then shows there.
  const [panelOpen, setPanelOpen] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef<Session | null>(null);

  const play = useCallback(
    (url: string, type: ProtocolChoice) => {
      const trimmed = url.trim();
      if (!isStreamUrl(trimmed)) {
        setProblem(t('invalidUrl'));
        return;
      }
      const protocol = type === 'auto' ? detectProtocol(trimmed) : type;
      if (!protocol) {
        setProblem(t('unknownProtocol'));
        return;
      }
      setProblem(null);
      setFatal(null);
      setMissing([]);
      setAccessDenied(false);
      setInspection(null);
      setInspecting(false);
      setLocked(-1);
      setSnapshot(null);
      const params = new URLSearchParams({ url: trimmed });
      if (type !== 'auto') params.set('type', type);
      history.replaceState(null, '', `?${params.toString()}`);
      void addRecent(trimmed);
      setActive({ url: trimmed, protocol, id: Date.now() });
    },
    [],
  );

  // Start a new session whenever the active stream changes.
  useEffect(() => {
    if (!active || !video.current) return;
    const streamUrl = active.url;
    const s = new Session(video.current, active.url, active.protocol, {
      onSnapshot: setSnapshot,
      onFatal: (code) => setFatal(code),
      onInspecting: () => setInspecting(true),
      onInspection: (result) => {
        setInspecting(false);
        setInspection(result);
      },
      onExport: (file) => {
        saveFile(exportFileName(streamUrl, s.startedAt, file), file);
        setExported(true);
      },
    });
    session.current = s;
    s.start()
      .then(() => setEngineName(s.engineName))
      .catch((err: unknown) => setFatal(String(err)));
    return () => {
      s.dispose();
      session.current = null;
    };
  }, [active]);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void watchPanel(setPanelOpen)
      .then((fn) => (cancelled ? fn() : (stop = fn)))
      .catch(() => undefined);
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  useEffect(() => {
    localizeDocument();
    if (initial.url) play(initial.url, initial.type);
  }, [initial, play]);

  // When loading fails, work out which hosts would need access.
  const failure = useMemo(() => {
    if (!active || !snapshot) return null;
    const errors = snapshot.log.filter((e) => e.kind === 'error');
    const blocked = fatal !== null || (snapshot.summary.segmentCount === 0 && errors.length > 0);
    if (!blocked) return null;
    const urls = [active.url, ...errors.flatMap((e) => (e.kind === 'error' && e.url ? [e.url] : []))];
    return originPatterns(urls).join(' ');
  }, [active, snapshot, fatal]);

  useEffect(() => {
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

  const allowAccess = () => {
    // Must run straight from the click so Chrome shows the prompt.
    void browser.permissions.request({ origins: missing }).then((granted) => {
      if (!granted || !active) {
        setAccessDenied(true);
        return;
      }
      play(active.url, choice);
    });
  };

  const hosts = missing.map((m) => m.replace(/^https?:\/\//, '').replace(/\/\*$/, '')).join(', ');

  const exportAs = (kind: ExportKind) => session.current?.requestExport(kind);

  const onLock = (index: number) => {
    setLocked(index);
    session.current?.setLevel(index);
  };

  const charts = useMemo(() => {
    const samples = snapshot?.samples ?? [];
    const segments = (snapshot?.segments ?? []).filter((s) => s.kind !== 'audio' && s.kind !== 'subtitle');
    const xs = samples.map((s) => s.t / 1000);
    return {
      // Log scale: the estimate can be many times the rendition bitrate.
      bitrate: [
        xs,
        samples.map((s) => positiveOrNull(mbps(s.levelBitrate))),
        samples.map((s) => positiveOrNull(mbps(s.bwEstimate))),
      ] as const,
      buffer: [xs, samples.map((s) => s.bufferAhead)] as const,
      segments: [
        segments.map((s) => s.t / 1000),
        segments.map((s) => s.downloadMs),
        segments.map((s) => s.headroom),
      ] as const,
    };
  }, [snapshot]);

  const mbpsTick = (v: number) => formatBitrate(v * 1_000_000);

  return (
    <div class="player">
      <header class="top">
        <Brand />
        <form
          class="urlbar"
          onSubmit={(e) => {
            e.preventDefault();
            play(input, choice);
          }}
        >
          <input
            type="url"
            aria-label={t('urlPlaceholder')}
            spellcheck={false}
            value={input}
            placeholder={t('urlPlaceholder')}
            onInput={(e) => setInput(e.currentTarget.value)}
            autoFocus={!initial.url}
          />
          <select aria-label={t('protocolAuto')} value={choice} onChange={(e) => setChoice(e.currentTarget.value as ProtocolChoice)}>
            <option value="auto">{t('protocolAuto')}</option>
            <option value="hls">{t('protocolHls')}</option>
            <option value="dash">{t('protocolDash')}</option>
          </select>
          <button class="primary" type="submit">
            <Icon name="play" size={14} />
            {t('playerPlay')}
          </button>
        </form>
        <LanguageMenu />
      </header>
      {problem && <p class="error">{problem}</p>}

      <div class="layout">
        <div>
          <div class="panel video-panel">
            <div class="stage">
              <video ref={video} controls muted playsInline />
              {!active && (
                <div class="overlay">
                  <div class="empty-state">
                    <Icon name="play" size={28} />
                    <strong>{t('playerEmptyTitle')}</strong>
                    <p>{t('playerEmpty')}</p>
                  </div>
                </div>
              )}
              {active && !fatal && (snapshot?.summary.segmentCount ?? 0) === 0 && !failure && (
                <div class="overlay">
                  <span class="loading">
                    <span class="spinner" />
                    {t('playerLoading')}
                  </span>
                </div>
              )}
            </div>
            <div class="status">
              {active && !snapshot?.stalled && !fatal && (snapshot?.summary.segmentCount ?? 0) > 0 && (
                <span class="pill ok live">
                  {t('ladderPlaying')} · {active.protocol.toUpperCase()}
                </span>
              )}
              {snapshot?.stalled && <span class="pill danger live">{t('stalled')}</span>}
              {active && (
                <span class="stream-url" title={active.url}>
                  {active.url}
                </span>
              )}
              {engineName && <span class="engine">{engineName}</span>}
            </div>
            {fatal && <p class="error">{t('fatalError', fatal)}</p>}
            {failure && missing.length > 0 && (
              <div class="access">
                <p class="hint">{t('allowSiteHint')}</p>
                <button class="primary" type="button" onClick={allowAccess}>
                  {t('allowSite', hosts)}
                </button>
                {accessDenied && <p class="error">{t('allowSiteDenied')}</p>}
              </div>
            )}
            {failure && missing.length === 0 && <p class="hint">{t('corsHint')}</p>}
          </div>
          <div class="panel">
            <h2>{t('sectionLadder')}</h2>
            <Ladder ladder={snapshot?.ladder ?? []} currentLevel={snapshot?.currentLevel ?? {}} locked={locked} onLock={onLock} />
          </div>
          <div class="panel">
            <InspectionPanel
              inspection={inspection}
              running={inspecting}
              canRun={active !== null}
              onRun={() => session.current?.inspect()}
            />
          </div>
        </div>

        <div>
          {snapshot && (
            <div class="panel summary-panel">
              <div class="panel-head">
                <h2>{t('sectionSummary')}</h2>
                <div class="btn-group" role="group" aria-label={t('exportTitle')} title={t('exportTitle')}>
                  <button type="button" class="small" onClick={() => exportAs('json')}>
                    <Icon name="download" size={14} />
                    {t('exportJson')}
                  </button>
                  <button type="button" class="small" onClick={() => exportAs('segmentsCsv')}>
                    <Icon name="download" size={14} />
                    {t('exportSegments')}
                  </button>
                  <button type="button" class="small" onClick={() => exportAs('samplesCsv')}>
                    <Icon name="download" size={14} />
                    {t('exportSamples')}
                  </button>
                </div>
              </div>
              <SummaryCards summary={snapshot.summary} />
              <SupportNote visible={exported} />
            </div>
          )}
          <div class="panel" key={`${active?.id ?? 0}-${lang}`}>
            <Chart
              title={t('chartBitrate')}
              data={charts.bitrate as unknown as AlignedData}
              yLabel="Mbps"
              yLog
              yTick={mbpsTick}
              series={[
                { label: t('chartLevelBitrate'), color: 'var(--series-1)', scale: 'y', format: (v) => formatBitrate(v === null ? null : v * 1e6) },
                { label: t('chartBwEstimate'), color: 'var(--series-2)', scale: 'y', dash: [6, 4], format: (v) => formatBitrate(v === null ? null : v * 1e6) },
              ]}
            />
            <Chart
              title={t('chartBuffer')}
              data={charts.buffer as unknown as AlignedData}
              yLabel="s"
              yTick={(v) => formatSeconds(v)}
              series={[{ label: t('chartBuffer'), color: 'var(--series-1)', scale: 'y', format: (v) => formatSeconds(v) }]}
            />
            {panelOpen ? (
              <section class="chart">
                <h3>{t('chartSegments')}</h3>
                <p class="notice">
                  <Icon name="chart" size={16} />
                  <span>{t('playerChartInPanel')}</span>
                </p>
              </section>
            ) : (
            <Chart
              title={t('chartSegments')}
              data={charts.segments as unknown as AlignedData}
              yLabel="ms"
              y2Label="×"
              yTick={(v) => formatMs(v)}
              y2Tick={(v) => formatRatio(v)}
              series={[
                { label: t('chartDownloadTime'), color: 'var(--series-1)', scale: 'y', points: true, format: (v) => formatMs(v) },
                { label: t('chartHeadroom'), color: 'var(--series-3)', scale: 'y2', points: true, format: (v) => (v === null ? '–' : `${formatRatio(v)}×`) },
              ]}
            />
            )}
          </div>
          <div class="panel">
            <h2>{t('sectionLog')}</h2>
            <div class="log-wrap">
              <EventLog log={snapshot?.log ?? []} ladder={snapshot?.ladder ?? []} stalled={snapshot?.stalled ?? false} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

void initLanguage().then(() => render(<App />, document.getElementById('app')!));
