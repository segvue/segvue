import { render } from 'preact';
import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import { detectProtocol, isStreamUrl, type StreamProtocol } from '@segvue/core';
import { EventLog } from '@/src/components/EventLog';
import { InspectionPanel } from '@/src/components/InspectionPanel';
import { Ladder } from '@/src/components/Ladder';
import { PlayerCharts } from '@/src/components/PlayerCharts';
import { SummaryCards } from '@/src/components/SummaryCards';
import { SupportNote } from '@/src/components/SupportNote';
import { Brand, Icon } from '@/src/components/Icon';
import { LanguageMenu, useLanguage } from '@/src/components/LanguageMenu';
import { currentLanguage, initLanguage, localizeDocument, t } from '@/src/lib/i18n';
import { watchPanel } from '@/src/lib/panel-link';
import { useVersioned } from '@/src/lib/use-versioned';
import { useHostAccess } from '@/src/player/use-host-access';
import { usePlayerSession } from '@/src/player/use-player-session';
import '@/src/styles.css';
import './player.css';

type ProtocolChoice = 'auto' | StreamProtocol;

const EMPTY: never[] = [];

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
  useLanguage();
  const lang = currentLanguage();
  const initial = useMemo(readParams, []);
  const [input, setInput] = useState(initial.url);
  const [choice, setChoice] = useState<ProtocolChoice>(initial.type);
  const [problem, setProblem] = useState<string | null>(null);
  const player = usePlayerSession();
  const { active, snapshot, fatal } = player;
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
    localizeDocument();
    if (initial.url) play(initial.url, initial.type);
  }, [initial, play]);

  const access = useHostAccess(active?.url ?? null, snapshot, fatal, () => active && play(active.url, choice));

  // Snapshots arrive as fresh copies; keep a part's old object while it hasn't changed so memoised parts skip rendering.
  const versions = snapshot?.versions;
  const ladder = useVersioned(snapshot?.ladder ?? EMPTY, versions?.ladder);
  const currentLevel = useVersioned(snapshot?.currentLevel ?? {}, versions?.ladder);
  const log = useVersioned(snapshot?.log ?? EMPTY, versions?.log);
  const samples = useVersioned(snapshot?.samples ?? EMPTY, versions?.samples);
  const segments = useVersioned(snapshot?.segments ?? EMPTY, versions?.segments);
  const segmentCount = snapshot?.summary.segmentCount ?? 0;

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
              {active && !fatal && segmentCount === 0 && !access.failed && (
                <div class="overlay">
                  <span class="loading">
                    <span class="spinner" />
                    {t('playerLoading')}
                  </span>
                </div>
              )}
            </div>
            <div class="status">
              {active && !snapshot?.stalled && !fatal && segmentCount > 0 && (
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
              {player.engineName && <span class="engine">{player.engineName}</span>}
            </div>
            {fatal && <p class="error">{t('fatalError', fatal)}</p>}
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
            <Ladder ladder={ladder} currentLevel={currentLevel} locked={player.locked} onLock={player.lock} lang={lang} />
          </div>
          <div class="panel">
            <InspectionPanel inspection={player.inspection} running={player.inspecting} canRun={active !== null} onRun={player.inspect} lang={lang} />
          </div>
        </div>

        <div>
          {snapshot && (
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
              <SummaryCards summary={snapshot.summary} lang={lang} />
              <SupportNote visible={player.exported} />
            </div>
          )}
          {/* Charts are rebuilt for a new stream or language, since their labels are set when they are created. */}
          <div class="panel" key={`${active?.id ?? 0}-${lang}`}>
            <PlayerCharts samples={samples} segments={segments} panelOpen={panelOpen} />
          </div>
          <div class="panel">
            <h2>{t('sectionLog')}</h2>
            <div class="log-wrap">
              <EventLog log={log} ladder={ladder} stalled={snapshot?.stalled ?? false} lang={lang} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

void initLanguage().then(() => render(<App />, document.getElementById('app')!));
