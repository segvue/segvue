import { useComputed } from '@preact/signals';
import { render } from 'preact';
import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import { detectProtocol, isStreamUrl, type StreamProtocol } from '@segvue/core';
import { ErrorBoundary } from '@/src/components/ErrorBoundary';
import { EventLog } from '@/src/components/EventLog';
import { InspectionPanel } from '@/src/components/InspectionPanel';
import { Ladder } from '@/src/components/Ladder';
import { PlayerCharts } from '@/src/components/PlayerCharts';
import { SummaryCards } from '@/src/components/SummaryCards';
import { SupportNote } from '@/src/components/SupportNote';
import { Brand, Icon } from '@/src/components/Icon';
import { LanguageMenu } from '@/src/components/LanguageMenu';
import { currentLanguage, initLanguage, t } from '@/src/lib/i18n';
import { watchPanel } from '@/src/lib/panel-link';
import { useHostAccess } from '@/src/player/use-host-access';
import { usePlayerSession } from '@/src/player/use-player-session';
import '@/src/styles.css';
import './player.css';

type ProtocolChoice = 'auto' | StreamProtocol;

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

/** True while SegVue's DevTools panel is open on this tab. */
function usePanelOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void watchPanel(setOpen)
      .then((fn) => (cancelled ? fn() : (stop = fn)))
      .catch(() => undefined);
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);
  return open;
}

function App() {
  const initial = useMemo(readParams, []);
  const [input, setInput] = useState(initial.url);
  const [choice, setChoice] = useState<ProtocolChoice>(initial.type);
  const [problem, setProblem] = useState<string | null>(null);
  const player = usePlayerSession();
  const { state } = player;
  const { playback } = state;
  // Read here only what the page itself shows; each part below reads its own signals.
  const active = state.active.value;
  const fatal = state.fatal.value;
  const started = useComputed(() => playback.segmentCount.value > 0).value;
  const panelOpen = usePanelOpen();

  const play = useCallback(
    (url: string, type: ProtocolChoice) => {
      const trimmed = url.trim();
      if (!isStreamUrl(trimmed)) return setProblem(t('invalidUrl'));
      const protocol = type === 'auto' ? detectProtocol(trimmed) : type;
      if (!protocol) return setProblem(t('unknownProtocol'));
      setProblem(null);
      const params = new URLSearchParams({ url: trimmed });
      if (type !== 'auto') params.set('type', type);
      history.replaceState(null, '', `?${params.toString()}`);
      player.start(trimmed, protocol);
    },
    [player.start],
  );

  useEffect(() => {
    if (initial.url) play(initial.url, initial.type);
  }, [initial, play]);

  const access = useHostAccess(state, () => active && play(active.url, choice));
  const stalled = playback.stalled.value;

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
              <video ref={player.video} controls muted playsInline />
              {!active && (
                <div class="overlay">
                  <div class="empty-state">
                    <Icon name="play" size={28} />
                    <strong>{t('playerEmptyTitle')}</strong>
                    <p>{t('playerEmpty')}</p>
                  </div>
                </div>
              )}
              {active && !fatal && !started && !access.failed && (
                <div class="overlay">
                  <span class="loading">
                    <span class="spinner" />
                    {t('playerLoading')}
                  </span>
                </div>
              )}
            </div>
            <div class="status">
              {active && !stalled && !fatal && started && (
                <span class="pill ok live">
                  {t('ladderPlaying')} · {active.protocol.toUpperCase()}
                </span>
              )}
              {stalled && <span class="pill danger live">{t('stalled')}</span>}
              {active && (
                <span class="stream-url" title={active.url}>
                  {active.url}
                </span>
              )}
              {state.engineName.value && <span class="engine">{state.engineName.value}</span>}
            </div>
            {fatal && <p class="error">{t('fatalError', fatal)}</p>}
            {state.coreError.value && <p class="hint">{t('coreError')}</p>}
            {access.failed && access.missing.length > 0 && (
              <div class="access">
                <p class="hint">{t('allowSiteHint')}</p>
                <button class="primary" type="button" onClick={access.allow}>
                  {t('allowSite', access.hosts)}
                </button>
                {access.denied && <p class="error">{t('allowSiteDenied')}</p>}
              </div>
            )}
            {access.failed && access.missing.length === 0 && <p class="hint">{t('corsHint')}</p>}
          </div>
          <div class="panel">
            <h2>{t('sectionLadder')}</h2>
            <ErrorBoundary>
              <Ladder ladder={playback.ladder} currentLevel={playback.currentLevel} locked={state.locked} summary={playback.summary} onLock={player.lock} />
            </ErrorBoundary>
          </div>
          <div class="panel">
            <ErrorBoundary>
              <InspectionPanel inspection={state.inspection.value} running={state.inspecting.value} canRun={active !== null} onRun={player.inspect} />
            </ErrorBoundary>
          </div>
        </div>

        <div>
          {playback.hasData.value && (
            <div class="panel summary-panel">
              <div class="panel-head">
                <h2>{t('sectionSummary')}</h2>
                <div class="btn-group" role="group" aria-label={t('exportTitle')} title={t('exportTitle')}>
                  <button type="button" class="small" onClick={() => player.exportAs('json')}>
                    <Icon name="download" size={14} />
                    {t('exportJson')}
                  </button>
                  <button type="button" class="small" onClick={() => player.exportAs('segmentsCsv')}>
                    <Icon name="download" size={14} />
                    {t('exportSegments')}
                  </button>
                  <button type="button" class="small" onClick={() => player.exportAs('samplesCsv')}>
                    <Icon name="download" size={14} />
                    {t('exportSamples')}
                  </button>
                </div>
              </div>
              <ErrorBoundary>
                <SummaryCards summary={playback.summary} />
              </ErrorBoundary>
              <SupportNote visible={state.exported.value} />
            </div>
          )}
          {/* Charts are rebuilt for a new stream or language, since their labels are set when they are created. */}
          <div class="panel" key={`${active?.id ?? 0}-${currentLanguage()}`}>
            <ErrorBoundary>
              <PlayerCharts samples={playback.samples} segments={playback.segments} panelOpen={panelOpen} />
            </ErrorBoundary>
          </div>
          <div class="panel">
            <h2>{t('sectionLog')}</h2>
            <div class="log-wrap">
              <ErrorBoundary>
                <EventLog log={playback.log} ladder={playback.ladder} stalled={playback.stalled} />
              </ErrorBoundary>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

void initLanguage().then(() => render(<App />, document.getElementById('app')!));
