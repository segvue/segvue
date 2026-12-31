import { signal, useComputed, useSignal } from '@preact/signals';
import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { networkReading, playbackReading, readNetwork, readPlayer, shareReport, type Inspection, type NetworkView, type PlayerView, type ReportReading } from '@segvue/core';
import { ErrorBoundary } from '@/src/components/ErrorBoundary';
import { EventLog } from '@/src/components/EventLog';
import { Brand } from '@/src/components/Icon';
import { LanguageMenu } from '@/src/components/LanguageMenu';
import { NetworkVerdict, type RequestFilter } from '@/src/components/NetworkVerdict';
import { PlayerCharts } from '@/src/components/PlayerCharts';
import { RequestTable } from '@/src/components/RequestTable';
import { SummaryCards } from '@/src/components/SummaryCards';
import { aboutToStall, playerFigures, reportText, VerdictBanner, ViewerKpis, viewerKpis } from '@/src/components/Verdict';
import { NetworkStore } from '@/src/devtools/network-store';
import { currentLanguage, initLanguage, t } from '@/src/lib/i18n';
import { SESSION_PORT, type SessionToViewer } from '@/src/lib/net-watch';
import { goalSetting } from '@/src/lib/settings';
import { initTheme } from '@/src/lib/theme';
import { PlaybackStore } from '@/src/player/playback-store';
import '@/src/styles.css';
import './page-session.css';

initTheme();

/**
 * The session of a site's own player, opened from the popup in a window of its own (so the page stays visible and
 * its watch isn't slowed down): the page's watch sends the views of its core Session over a port, and this page
 * draws them with the player page's and the DevTools panel's parts. It holds nothing but what came over the port.
 */
const tabId = Number(new URLSearchParams(location.search).get('tab'));

type Link = 'connecting' | 'open' | 'ended';
const link = signal<Link>('connecting');
const page = signal<{ page: string; video: boolean; network: boolean } | null>(null);
const playback = new PlaybackStore();
const network = new NetworkStore();
const noEngine = signal('');

function connect(): void {
  if (!Number.isInteger(tabId) || tabId < 0) {
    link.value = 'ended';
    return;
  }
  let port: ReturnType<typeof browser.tabs.connect>;
  try {
    port = browser.tabs.connect(tabId, { name: SESSION_PORT, frameId: 0 });
  } catch {
    link.value = 'ended';
    return;
  }
  port.onMessage.addListener((message: SessionToViewer) => {
    link.value = message.type === 'ended' ? 'ended' : 'open';
    if (message.type === 'page') page.value = message;
    else if (message.type === 'view') playback.apply(message.view as PlayerView);
    else if (message.type === 'net') network.apply(message.view as NetworkView);
  });
  port.onDisconnect.addListener(() => (link.value = 'ended'));
}

function App() {
  const filter = useSignal<RequestFilter>('all');
  // No manifest check is made from this page.
  const inspection = useSignal<Inspection | null>(null);
  useEffect(() => {
    void goalSetting.load();
    connect();
    const hidden = () => playback.setHidden(document.hidden);
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, []);
  const p = page.value;
  const judged = useComputed(() => {
    const s = playback.summary.value;
    if (!s || !page.value?.video) return null;
    const { goal, evaluation } = readPlayer(s, goalSetting.value.value);
    return { s, goal, ...evaluation };
  }).value;
  const netOn = !!p?.network && network.hasData.value;
  // The report is built here from what came over the port, the same way the player page and the panel build theirs.
  const copy = () => {
    const now = page.value;
    const readings: ReportReading[] = [];
    if (judged) readings.push(playbackReading(judged.s, judged.goal, judged.verdict, playback.observed.value));
    const ns = network.summary.value;
    if (now?.network && ns && ns.requestCount > 0) {
      const { goal, evaluation } = readNetwork(ns, network.requests.value, goalSetting.value.value);
      readings.push(networkReading(ns, goal, evaluation.verdict, network.observed.value));
    }
    // When and how long come from the windows the page's session measured, so a copy after the watch ended says the same.
    return reportText(
      shareReport({ source: 'page', engine: 'page', address: now?.page || null, readings, inspection: null }),
      judged ? playerFigures(judged.s) : undefined,
    );
  };
  return (
    <div class="session-page">
      <header class="top">
        <Brand />
        <h1>{t('psTitle')}</h1>
        {p?.page && <span class="session-address" title={p.page}>{p.page}</span>}
        <span class="spacer" />
        <LanguageMenu />
      </header>
      {link.value === 'connecting' && <p class="muted">{t('psConnecting')}</p>}
      {link.value === 'ended' && <p class="note">{t('psEnded')}</p>}
      {link.value === 'open' && p && !p.video && <p class="muted">{t('popupWatchNoVideo')}</p>}
      {judged && (
        <div class="verdict-row">
          <VerdictBanner verdict={judged.verdict} copyText={copy} basis={t('psBasis')} soon={aboutToStall(judged.verdict, judged.s)} />
          <ViewerKpis items={viewerKpis(judged.s, judged.verdict, judged.assessment.levels)} />
        </div>
      )}
      {judged && (
        <div class="panel summary-panel">
          <h2>{t('sectionSummary')}</h2>
          <ErrorBoundary>
            <SummaryCards summary={playback.summary} engine={noEngine} />
          </ErrorBoundary>
        </div>
      )}
      {judged && (
        <div class="panel" key={currentLanguage()}>
          <h2>{t('tabCharts')}</h2>
          <ErrorBoundary>
            <PlayerCharts samples={playback.samples} segments={playback.segments} panelOpen={false} />
          </ErrorBoundary>
        </div>
      )}
      {p && link.value === 'open' && !netOn && <p class="muted">{t('psNetworkOff')}</p>}
      {netOn && (
        <>
          <ErrorBoundary>
            <NetworkVerdict summary={network.summary} requests={network.requests} manifests={network.manifests} filter={filter} inspection={inspection} observed={network.observed} onFigures={() => undefined} onRequests={() => undefined} onManifests={() => undefined} />
          </ErrorBoundary>
          <div class="panel">
            <h2>{t('psRequests')}</h2>
            <ErrorBoundary>
              <RequestTable requests={network.requests} observed={network.observed} />
            </ErrorBoundary>
          </div>
        </>
      )}
      {judged && (
        <div class="panel" id="event-log">
          <h2>{t('sectionLog')}</h2>
          <div class="log-wrap">
            <ErrorBoundary>
              <EventLog log={playback.log} ladder={playback.ladder} stalled={playback.stalled} />
            </ErrorBoundary>
          </div>
        </div>
      )}
    </div>
  );
}

void initLanguage().then(() => render(<App />, document.getElementById('app')!));
