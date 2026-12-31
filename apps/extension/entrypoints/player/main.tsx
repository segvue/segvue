import { useComputed, useSignal } from '@preact/signals';
import { render } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { detectProtocol, hasRequestOptions, onlyTinyStalls, playbackReading, problemCount, readPlayer, shareReport, timelineProblems, isStreamUrl, KEY_SYSTEM_NAME, parseHeaderLines, type HeaderProblem, type LicenseOptions, type LicenseSystem, type RequestOptions, type StreamProtocol } from '@segvue/core';
import { ErrorBoundary } from '@/src/components/ErrorBoundary';
import { EventLog } from '@/src/components/EventLog';
import { ExportMenu } from '@/src/components/ExportMenu';
import { InspectionPanel } from '@/src/components/InspectionPanel';
import { Ladder } from '@/src/components/Ladder';
import { TrackPicker } from '@/src/components/TrackPicker';
import { PlayerCharts } from '@/src/components/PlayerCharts';
import { TimelinePanel } from '@/src/components/TimelinePanel';
import { SummaryCards } from '@/src/components/SummaryCards';
import { aboutToStall, playerFigures, reportText, VerdictBanner, ViewerKpis, viewerKpis } from '@/src/components/Verdict';
import { Waterfall } from '@/src/components/Waterfall';
import { fullUrlsSetting, goalSetting } from '@/src/lib/settings';
import { SupportNote } from '@/src/components/SupportNote';
import { Brand, Icon } from '@/src/components/Icon';
import { LanguageMenu } from '@/src/components/LanguageMenu';
import { currentLanguage, initLanguage, t } from '@/src/lib/i18n';
import { watchPanel } from '@/src/lib/panel-link';
import { useHostAccess } from '@/src/player/use-host-access';
import { usePlayerSession } from '@/src/player/use-player-session';
import { compareUrl } from '@/src/lib/saved-sessions';
import '@/src/styles.css';
import { initTheme } from '@/src/lib/theme';
import './player.css';
import { SaveFailedNote } from '@/src/components/SaveFailedNote';

initTheme();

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

function headerProblemText(p: HeaderProblem): string {
  return p.reason === 'forbidden' ? t('headerForbidden', [String(p.line), p.name]) : t('headerFormat', String(p.line));
}

const LICENSE_SYSTEMS: LicenseSystem[] = ['widevine', 'playready', 'clearkey'];

function App() {
  const initial = useMemo(readParams, []);
  const [input, setInput] = useState(initial.url);
  const [choice, setChoice] = useState<ProtocolChoice>(initial.type);
  // Kept as a function so the text follows a language change.
  const [problem, setProblemText] = useState<(() => string) | null>(null);
  const setProblem = (text: (() => string) | null) => setProblemText(() => text);
  // Request headers and cookies: typed here, held in memory, never saved or put in the address.
  const [showRequest, setShowRequest] = useState(false);
  const [headerText, setHeaderText] = useState('');
  const [cookies, setCookies] = useState(false);
  const [carry, setCarry] = useState(false);
  const parsedHeaders = useMemo(() => parseHeaderLines(headerText), [headerText]);
  // DRM license server: also kept in memory only.
  const [licenseSystem, setLicenseSystem] = useState<LicenseSystem | ''>('');
  const [licenseUrl, setLicenseUrl] = useState('');
  const [licenseHeaderText, setLicenseHeaderText] = useState('');
  const parsedLicenseHeaders = useMemo(() => parseHeaderLines(licenseHeaderText), [licenseHeaderText]);
  const [cmcd, setCmcd] = useState<'' | 'query' | 'header'>('');
  const requestCount = Object.keys(parsedHeaders.headers).length + (cookies ? 1 : 0) + (carry ? 1 : 0) + (licenseSystem ? 1 : 0) + (cmcd ? 1 : 0);
  // Read at Play time, so typing a header doesn't restart the stream that is playing.
  const requestInput = useRef({ parsed: parsedHeaders, cookies, carry, licenseSystem, licenseUrl, licenseHeaders: parsedLicenseHeaders, cmcd });
  requestInput.current = { parsed: parsedHeaders, cookies, carry, licenseSystem, licenseUrl, licenseHeaders: parsedLicenseHeaders, cmcd };
  const player = usePlayerSession();
  const { state } = player;
  const { playback } = state;
  // Read here only what the page itself shows; each part below reads its own signals.
  const active = state.active.value;
  const fatal = state.fatal.value;
  const started = useComputed(() => playback.segmentCount.value > 0).value;
  const panelOpen = usePanelOpen();
  const chartTab = useSignal<'charts' | 'timeline'>('charts');
  const logFocus = useSignal<{ t: number; n: number } | null>(null);
  const showLog = useCallback((at: number) => {
    logFocus.value = { t: at, n: (logFocus.value?.n ?? 0) + 1 };
    document.getElementById('event-log')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, []);
  // Shown on the timeline tab while the charts are open, so a new problem isn't missed.
  const tinyStalls = useComputed(() => {
    const s = playback.summary.value;
    return s !== null && onlyTinyStalls(s);
  }).value;
  // Reads the summary itself, so the count follows a change of the tiny-stall rule even when no segment or stall arrives.
  const problemTotal = useComputed(() => {
    const s = playback.summary.value;
    return problemCount(timelineProblems(playback.timeline.value, playback.stalls.value, { tinyStalls: s !== null && onlyTinyStalls(s) }));
  }).value;

  const play = useCallback(
    (url: string, type: ProtocolChoice) => {
      const trimmed = url.trim();
      if (!isStreamUrl(trimmed)) return setProblem(() => t('invalidUrl'));
      const protocol = type === 'auto' ? detectProtocol(trimmed) : type;
      if (!protocol) return setProblem(() => t('unknownProtocol'));
      const { parsed, cookies: withCookies, carry: carryQuery, licenseSystem: system, licenseUrl: serverUrl, licenseHeaders, cmcd: cmcdMode } = requestInput.current;
      const first = parsed.problems[0] ?? (system ? licenseHeaders.problems[0] : undefined);
      if (first) {
        setShowRequest(true);
        return setProblem(() => headerProblemText(first));
      }
      if (system && !isStreamUrl(serverUrl.trim())) {
        setShowRequest(true);
        return setProblem(() => t('licenseUrlInvalid'));
      }
      setProblem(null);
      const params = new URLSearchParams({ url: trimmed });
      if (type !== 'auto') params.set('type', type);
      history.replaceState(null, '', `?${params.toString()}`);
      const license: LicenseOptions | undefined = system ? { system, url: serverUrl.trim(), headers: licenseHeaders.headers } : undefined;
      const request: RequestOptions = { headers: parsed.headers, cookies: withCookies, ...(carryQuery ? { carryQuery } : {}), ...(license ? { license } : {}), ...(cmcdMode ? { cmcd: cmcdMode } : {}) };
      player.start(trimmed, protocol, request);
    },
    [player.start],
  );

  useEffect(() => {
    if (initial.url) play(initial.url, initial.type);
  }, [initial, play]);

  const access = useHostAccess(state, () => active && play(active.url, choice));
  const stalled = playback.stalled.value;
  // The verdict reads the whole summary; the figure-by-figure judgment below stays as the reasons.
  const judged = useComputed(() => {
    const s = playback.summary.value;
    if (!s) return null;
    const { goal, evaluation } = readPlayer(s, goalSetting.value.value);
    return { s, goal, ...evaluation };
  }).value;
  const [stepsOpen, setStepsOpen] = useState(false);
  const steps = playback.waterfall.value;
  const failedEmpty = judged?.verdict.state === 'failed' && judged.s.segmentCount === 0;
  // Asking for site access helps only when no HTTP answer came back; a 404 or 403 came from a server that was reached.
  const needsAccess = access.failed && access.missing.length > 0 && !judged?.s.fatalError?.status;
  const accessBox = needsAccess ? (
    <div class="access">
      <p class="hint">{t('allowSiteHint')}</p>
      <button class="primary" type="button" onClick={access.allow}>
        {t('allowSite', access.hosts)}
      </button>
      {access.denied && <p class="error">{t('allowSiteDenied')}</p>}
    </div>
  ) : undefined;
  const openTimeline = () => {
    chartTab.value = 'timeline';
    document.getElementById('charts-panel')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  const openFigures = () => document.querySelector('.summary-panel')?.scrollIntoView({ block: 'start', behavior: 'smooth' });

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
          <button
            type="button"
            class={`request-toggle${requestCount > 0 ? ' set' : ''}`}
            aria-expanded={showRequest}
            aria-controls="request-options"
            title={t('requestPanel')}
            onClick={() => setShowRequest((v) => !v)}
          >
            <Icon name="key" size={14} />
            {requestCount > 0 && <span class="count">{requestCount}</span>}
          </button>
          <button class="primary" type="submit">
            <Icon name="play" size={14} />
            {t('playerPlay')}
          </button>
        </form>
        <LanguageMenu />
      </header>
      <SaveFailedNote />

      {showRequest && (
        <section class="panel request-options" id="request-options" aria-label={t('requestPanel')}>
          <label class="request-headers">
            <span>{t('requestOptions')}</span>
            <textarea
              rows={3}
              spellcheck={false}
              placeholder={'Authorization: Bearer …\nX-Api-Key: …'}
              value={headerText}
              onInput={(e) => setHeaderText(e.currentTarget.value)}
            />
          </label>
          {parsedHeaders.problems.length > 0 && (
            <ul class="request-problems">
              {parsedHeaders.problems.map((p) => (
                <li key={p.line}>{headerProblemText(p)}</li>
              ))}
            </ul>
          )}
          <label class="request-cookies">
            <input type="checkbox" checked={cookies} onChange={(e) => setCookies(e.currentTarget.checked)} />
            {t('requestCookies')}
          </label>
          <label class="request-cookies">
            <input type="checkbox" checked={carry} onChange={(e) => setCarry(e.currentTarget.checked)} />
            {t('requestCarryQuery')}
          </label>
          <p class="hint">{t('requestHint')}</p>
          <div class="license-options">
            <label class="license-system">
              <span>{t('licenseServer')}</span>
              <select value={licenseSystem} onChange={(e) => setLicenseSystem(e.currentTarget.value as LicenseSystem | '')}>
                <option value="">{t('licenseNone')}</option>
                {LICENSE_SYSTEMS.map((sys) => (
                  <option key={sys} value={sys}>
                    {KEY_SYSTEM_NAME[sys]}
                  </option>
                ))}
              </select>
            </label>
            {licenseSystem && (
              <input
                type="url"
                class="license-url"
                aria-label={t('licenseServer')}
                spellcheck={false}
                placeholder="https://license.example.com/…"
                value={licenseUrl}
                onInput={(e) => setLicenseUrl(e.currentTarget.value)}
              />
            )}
          </div>
          {licenseSystem && (
            <label class="request-headers">
              <span>{t('licenseHeaders')}</span>
              <textarea rows={2} spellcheck={false} placeholder="X-Auth-Token: …" value={licenseHeaderText} onInput={(e) => setLicenseHeaderText(e.currentTarget.value)} />
            </label>
          )}
          {licenseSystem && parsedLicenseHeaders.problems.length > 0 && (
            <ul class="request-problems">
              {parsedLicenseHeaders.problems.map((p) => (
                <li key={p.line}>{headerProblemText(p)}</li>
              ))}
            </ul>
          )}
          <p class="hint">{t('licenseHint')}</p>
          <label class="cmcd-mode">
            <span>CMCD</span>
            <select value={cmcd} onChange={(e) => setCmcd(e.currentTarget.value as '' | 'query' | 'header')}>
              <option value="">{t('licenseNone')}</option>
              <option value="query">{t('cmcdQuery')}</option>
              <option value="header">{t('cmcdHeader')}</option>
            </select>
          </label>
          <p class="hint">{t('cmcdHint')}</p>
        </section>
      )}
      {problem && <p class="error">{problem()}</p>}

      {active && judged && (
        <div class="verdict-row">
          <VerdictBanner
            verdict={judged.verdict}
            copyText={() => {
              const startedAt = player.startedAt();
              const report = shareReport({
                source: 'player',
                engine: state.engineName.value,
                address: active.url,
                startedAt,
                spanMs: startedAt !== null ? Date.now() - startedAt : null,
                readings: [playbackReading(judged.s, judged.goal, judged.verdict)],
                inspection: state.inspection.value,
              });
              return reportText(report, playerFigures(judged.s));
            }}
            basis={t('vBasis', state.engineName.value || 'SegVue')}
            soon={aboutToStall(judged.verdict, judged.s)}
            access={accessBox}
            onTimeline={openTimeline}
            onFigures={failedEmpty ? undefined : openFigures}
          />
          {!failedEmpty && (
            <ViewerKpis
              items={viewerKpis(judged.s, judged.verdict, judged.assessment.levels)}
              startupAction={
                steps.length > 0 ? (
                  <button type="button" class="link" aria-expanded={stepsOpen} aria-controls="startup-steps" onClick={() => setStepsOpen(!stepsOpen)}>
                    {stepsOpen ? t('wfHide') : t('wfShow')} {stepsOpen ? '▲' : '▼'}
                  </button>
                ) : undefined
              }
            />
          )}
          {stepsOpen && steps.length > 0 && <Waterfall steps={steps} id="startup-steps" />}
        </div>
      )}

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
              {active?.request.license && <span class="pill accent">DRM · {KEY_SYSTEM_NAME[active.request.license.system]}</span>}
              {active?.request.cmcd && <span class="pill accent">CMCD · {active.request.cmcd === 'header' ? t('cmcdHeader') : t('cmcdQuery')}</span>}
              {active && hasRequestOptions(active.request) && (
                <span class="pill accent" title={t('requestOptions')}>
                  {[
                    Object.keys(active.request.headers).length > 0 ? t('requestActive', String(Object.keys(active.request.headers).length)) : null,
                    active.request.cookies ? t('requestActiveCookies') : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              )}
              {state.engineName.value && <span class="engine">{state.engineName.value}</span>}
            </div>
            <ErrorBoundary>
              <TrackPicker tracks={state.tracks} onPick={player.track} />
            </ErrorBoundary>
            {fatal && !judged && <p class="error">{t('fatalError', fatal)}</p>}
            {state.coreStopped.value ? <p class="error">{t('coreStopped')}</p> : state.coreError.value && <p class="hint">{t('coreError')}</p>}
            {!judged && accessBox}
          </div>
          <div class="panel" hidden={failedEmpty && playback.ladder.value.length === 0}>
            <h2>{t('sectionLadder')}</h2>
            <ErrorBoundary>
              <Ladder ladder={playback.ladder} currentLevel={playback.currentLevel} locked={state.locked} summary={playback.summary} onLock={player.lock} />
            </ErrorBoundary>
          </div>
          <div class="panel">
            <ErrorBoundary>
              <InspectionPanel
                inspection={state.inspection.value}
                extra={state.cors.value}
                running={state.inspecting.value}
                canRun={active !== null}
                onRun={player.inspect}
              />
            </ErrorBoundary>
          </div>
        </div>

        <div>
          {playback.hasData.value && !failedEmpty && (
            <div class="panel summary-panel">
              <div class="panel-head">
                <h2>{t('sectionSummary')}</h2>
                <div class="head-actions">
                  <button type="button" class="small save-session" disabled={state.saved.value === 'saving' || state.coreStopped.value} onClick={player.save}>
                    <Icon name="database" size={14} />
                    {state.saved.value === 'saved' ? t('sessionSaved') : state.saved.value === 'failed' ? t('sessionSaveFailed') : t('sessionSave')}
                  </button>
                  <a class="btn small" href={compareUrl()} target="_blank" rel="noopener">
                    {t('compareOpen')}
                  </a>
                <ExportMenu
                  disabled={state.coreStopped.value}
                  items={[
                    { id: 'json', label: 'exportJson', onSelect: () => player.exportAs('json') },
                    { id: 'segments', label: 'exportSegments', onSelect: () => player.exportAs('segmentsCsv') },
                    { id: 'samples', label: 'exportSamples', onSelect: () => player.exportAs('samplesCsv') },
                  ]}
                />
                </div>
              </div>
              <ErrorBoundary>
                <SummaryCards summary={playback.summary} engine={state.engineName} />
              </ErrorBoundary>
              <SupportNote visible={state.exported.value} />
            </div>
          )}
          {/* Charts are rebuilt for a new stream or language, since their labels are set when they are created. */}
          <div class="panel" id="charts-panel" hidden={failedEmpty} key={`${active?.id ?? 0}-${currentLanguage()}`}>
            <div class="chart-tabs" role="tablist" aria-label={t('tlViews')}>
              {(['charts', 'timeline'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  id={`tab-${tab}`}
                  aria-selected={chartTab.value === tab}
                  aria-controls={`tabpanel-${tab}`}
                  class={chartTab.value === tab ? 'on' : ''}
                  onClick={() => (chartTab.value = tab)}
                >
                  {tab === 'charts' ? t('tabCharts') : t('tabTimeline')}
                  {tab === 'timeline' && chartTab.value !== 'timeline' && problemTotal > 0 && <span class="pill danger tab-badge">{t('tabProblems', String(problemTotal))}</span>}
                </button>
              ))}
            </div>
            <div role="tabpanel" id={`tabpanel-${chartTab.value}`} aria-labelledby={`tab-${chartTab.value}`}>
              <ErrorBoundary>
                {chartTab.value === 'charts' ? (
                  <PlayerCharts samples={playback.samples} segments={playback.segments} panelOpen={panelOpen} />
                ) : (
                  <TimelinePanel
                    timeline={playback.timeline}
                    stalls={playback.stalls}
                    ladder={playback.ladder}
                    samples={playback.samples}
                    inspection={state.inspection.value}
                    live={playback.summary.value?.live === true}
                    tinyStalls={tinyStalls}
                    video={player.video}
                    onShowLog={showLog}
                    onExport={player.exportTimeline}
                  />
                )}
              </ErrorBoundary>
            </div>
          </div>
          <div class="panel" id="event-log">
            <h2>{t('sectionLog')}</h2>
            <div class="log-wrap">
              <ErrorBoundary>
                <EventLog log={playback.log} ladder={playback.ladder} stalled={playback.stalled} timeline={playback.timeline} focus={logFocus} />
              </ErrorBoundary>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

void initLanguage().then(() => render(<App />, document.getElementById('app')!));
