import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { isStreamUrl, type PageStream } from '@segvue/core';
import { initLanguage, t, type MessageKey } from '@/src/lib/i18n';
import { Brand, Icon } from '@/src/components/Icon';
import { LanguageMenu } from '@/src/components/LanguageMenu';
import { playerUrl, removeRecent } from '@/src/lib/recent';
import { resumeWatch, scanTab, stopWatch, watchTab, type TabScan } from '@/src/lib/page-scan';
import { NET_WATCH_MESSAGE, type NetWatchMessage } from '@/src/lib/net-watch';
import { pageReportKey, sitePattern, type NetReport, type PageReport } from '@/src/lib/page-report';
import { cardMode, netStatus, parseRecord, tabKey, viewOf, type StopResult, type TabRecord } from '@/src/lib/tab-watch';
import { chipKey, lineText } from '@/src/components/Verdict';
import { formatBitrate, formatDuration, formatMs, formatPercent, formatResolution } from '@/src/lib/format';
import { recentStreams } from '@/src/lib/settings';
import { compareUrl } from '@/src/lib/saved-sessions';
import { AutoOpenToggle } from '@/src/components/AutoOpenToggle';
import { SaveFailedNote } from '@/src/components/SaveFailedNote';
import '@/src/styles.css';
import { initTheme } from '@/src/lib/theme';
import './popup.css';

initTheme();

async function openPlayer(url: string, protocol?: 'hls' | 'dash'): Promise<void> {
  await browser.tabs.create({ url: playerUrl(url, protocol) });
  window.close();
}

type Tab = { id?: number; url?: string };

/** The tab the popup was opened on; null while it is looked up. */
function useActiveTab(): Tab | null {
  const [tab, setTab] = useState<Tab | null>(null);
  useEffect(() => {
    void browser.tabs.query({ active: true, currentWindow: true }).then(([t]) => setTab(t ?? {}), () => setTab({}));
  }, []);
  return tab;
}

const STATE_TONE: Record<PageReport['state'], string> = { failed: 'danger', bad: 'danger', warn: 'warn', ok: 'ok', waiting: '', unknown: '' };

function Findings({ list }: { list: PageReport['findings'] }) {
  if (!list.length) return null;
  return (
    <ul class="page-watch-findings">
      {list.map((x) => (
        <li key={x.id} class={x.level}>
          {lineText(x.headline)}
        </li>
      ))}
    </ul>
  );
}

type NetWatch = 'off' | 'on' | 'denied';

const tellBackground = (m: NetWatchMessage) => void browser.runtime.sendMessage(m).catch(() => undefined);

/**
 * The tab's record and its last reading, as the background keeps them (the
 * popup only reads them). Null until both were read; a record that can't be
 * read is a fresh tab's.
 */
function useTabState(tabId: number | undefined): { rec: TabRecord; report: PageReport | null } | null {
  const [state, setState] = useState<{ rec: TabRecord; report: PageReport | null } | null>(null);
  useEffect(() => {
    if (tabId === undefined) return;
    const recKey = tabKey(tabId);
    const reportKey = pageReportKey(tabId);
    let rec: TabRecord | null = null;
    let report: PageReport | null = null;
    const readReport = (raw: unknown) => (raw && typeof raw === 'object' ? (raw as PageReport) : null);
    void browser.storage.session.get([recKey, reportKey]).then(
      (items) => {
        rec = parseRecord(items[recKey]);
        report = readReport(items[reportKey]);
        setState({ rec, report });
      },
      () => setState({ rec: parseRecord(null), report: null }),
    );
    const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area !== 'session' || !(recKey in changes || reportKey in changes)) return;
      if (recKey in changes) rec = parseRecord(changes[recKey]?.newValue);
      if (reportKey in changes) report = readReport(changes[reportKey]?.newValue);
      if (rec) setState({ rec, report });
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => browser.storage.onChanged.removeListener(onChanged);
  }, [tabId]);
  return state;
}

/**
 * Asks to watch the page's stream requests. They are only once the person
 * presses the button, even on sites Chrome already lets SegVue see, and only
 * those made after that. The background starts the watch when Chrome grants
 * the sites (also if the popup closed during the prompt) and ends it when a
 * grant is taken back.
 */
function askNetWatch(tab: Tab, origins: readonly string[] | null): void {
  const patterns = (origins ?? []).map(sitePattern).filter((p): p is string => p !== null);
  if (tab.id === undefined || !patterns.length) return;
  const tabId = tab.id;
  // Told first, so the background can follow Chrome's answer if the popup closes during the prompt.
  tellBackground({ type: NET_WATCH_MESSAGE, op: 'ask', tabId, patterns });
  browser.permissions.request({ origins: patterns }).then(
    (granted) => tellBackground({ type: NET_WATCH_MESSAGE, op: 'answer', tabId, granted }),
    () => tellBackground({ type: NET_WATCH_MESSAGE, op: 'answer', tabId, granted: false }),
  );
}

const hostOf = (origin: string): string => {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
};

function NetworkPart({ net, watch, origins, onAsk }: { net: NetReport | null | undefined; watch: NetWatch | null; origins: readonly string[]; onAsk: () => void }) {
  if (watch === null) return null;
  return (
    <div class="page-watch-net">
      <h3>{t('popupWatchNetwork')}</h3>
      {net && watch === 'on' ? (
        <>
          <p class="page-watch-state">
            <span class={`pill ${STATE_TONE[net.state]}`}>{t(chipKey(net.state, false))}</span>
          </p>
          <Findings list={net.findings} />
          <p class="page-watch-figures muted">
            {[
              t('popupNetFigures', [String(net.figures.requests), String(net.figures.failed)]),
              net.figures.medianTtfbMs !== null ? t('popupNetTtfb', [formatMs(net.figures.medianTtfbMs)]) : null,
              net.figures.hitRatio !== null ? t('popupNetHit', [formatPercent(net.figures.hitRatio)]) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {net.figures.received && (
            <p class="page-watch-figures muted">
              {t('popupNetReceived', [
                [net.figures.received.width && net.figures.received.height ? formatResolution(net.figures.received.width, net.figures.received.height) : null, net.figures.received.bitrate !== null ? formatBitrate(net.figures.received.bitrate) : null].filter(Boolean).join(' '),
                String(net.figures.received.switches),
              ])}
            </p>
          )}
        </>
      ) : watch === 'on' ? (
        <p class="muted">{t('popupNetWaiting')}</p>
      ) : (
        <>
          {watch === 'denied' && <p class="muted">{t('popupNetDenied')}</p>}
          {origins.length > 0 && (
            <>
              <button type="button" class="page-watch-ask" onClick={onAsk}>
                {t('popupNetAsk')}
              </button>
              <p class="page-watch-note muted">{t('popupNetAskSites', origins.map(hostOf).join(', '))}</p>
              <p class="page-watch-note muted">{t('popupNetAskWhat')}</p>
            </>
          )}
        </>
      )}
    </div>
  );
}

/**
 * How the site's own player plays, read from the page's video by the same
 * rules as the SegVue player, and, once the person asks, how its stream
 * requests go, by the DevTools panel's rules. Opening the popup starts the
 * watch, which goes on until the page goes away or the person stops it; the
 * toolbar badge shows when something is wrong.
 */
function PageWatchCard({ tab, origins }: { tab: Tab; origins: readonly string[] | null }) {
  const [started, setStarted] = useState<boolean | null>(null);
  // What came of the last press of "Stop watching this page" here, apart from what the record says.
  const [stopResult, setStopResult] = useState<StopResult | null>(null);
  const tabState = useTabState(tab.id);
  // The person stopped the watch on this page: it stays stopped until they start it again.
  const off = tabState ? tabState.rec.watch === 'off' : null;
  const mode = tabState ? cardMode(tabState.rec, stopResult) : null;
  const stop = () => void stopWatch(tab.id!).then(setStopResult);
  const report = tabState ? viewOf(tabState.rec, tabState.report) : null;
  const net: NetWatch | null = tabState && origins !== null ? netStatus(tabState.rec) : null;
  const askNet = () => askNetWatch(tab, origins);
  // Opening the popup starts the watch on the page, unless the person stopped it there.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || off === null) return;
    opened.current = true;
    if (!off) void watchTab(tab).then(setStarted);
    else setStarted(true);
  }, [off]);
  if (started === false) return null;
  if (mode === 'stopped' || mode === 'stopUnsaved') {
    return (
      <section class="page-watch" aria-label={t('popupPageWatch')}>
        <h2>{t('popupPageWatch')}</h2>
        <p class="muted">{t('popupWatchStopped')}</p>
        {mode === 'stopUnsaved' && (
          <>
            <p class="page-watch-note muted">{t('popupWatchStopUnsaved')}</p>
            <button type="button" class="link page-watch-stop" onClick={stop}>
              {t('popupWatchStopRetry')}
            </button>
          </>
        )}
        <button
          type="button"
          class="page-watch-ask"
          onClick={() => {
            setStopResult(null);
            void resumeWatch(tab).then(setStarted);
          }}
        >
          {t('popupWatchResume')}
        </button>
      </section>
    );
  }
  const f = report?.figures ?? null;
  return (
    <section class="page-watch" aria-label={t('popupPageWatch')}>
      <h2>{t('popupPageWatch')}</h2>
      {!report ? (
        <p class="muted">{t('popupScanning')}</p>
      ) : !report.video ? (
        <p class="muted">{t('popupWatchNoVideo')}</p>
      ) : (
        <>
          <p class="page-watch-state">
            <span class={`pill ${STATE_TONE[report.state]}`}>{t(chipKey(report.state, false))}</span>
            {report.findings.length === 0 && report.state === 'unknown' && <span class="muted">{t(net === 'on' ? 'popupWatchNoStalls' : 'popupWatchNoNetwork')}</span>}
          </p>
          <Findings list={report.findings} />
          {f && (
            <p class="page-watch-figures muted">
              {[
                t('popupWatchStalls', [String(f.stallCount), formatDuration(f.stallMs)]),
                f.dropShare !== null ? t('popupWatchDrops', [formatPercent(f.dropShare)]) : null,
                f.width && f.height ? formatResolution(f.width, f.height) : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
        </>
      )}
      {report && <NetworkPart net={report.network} watch={net} origins={origins ?? []} onAsk={askNet} />}
      {report && <p class="page-watch-note muted">{t('popupWatchSince')}</p>}
      {mode === 'stopFailed' && <p class="page-watch-note muted">{t('popupWatchStopFailed')}</p>}
      {off === false && tab.id !== undefined && (
        <button type="button" class="link page-watch-stop" onClick={stop}>
          {t('popupWatchStop')}
        </button>
      )}
    </section>
  );
}

/** The scan of the tab the popup was opened on; null while it runs. */
function useScan(tab: Tab): TabScan | null {
  const [scan, setScan] = useState<TabScan | null>(null);
  useEffect(() => {
    void scanTab(tab).then(setScan, () => setScan({ state: 'blocked' }));
  }, [tab.id]);
  return scan;
}

function StreamLinks({ streams }: { streams: readonly PageStream[] }) {
  return (
    <ul class="recent">
      {streams.map((s) => (
        <li key={s.url}>
          <span class="pill">{s.protocol === 'hls' ? 'HLS' : 'DASH'}</span>
          <a
            href={playerUrl(s.url, s.protocol)}
            title={s.url}
            onClick={(e) => {
              e.preventDefault();
              void openPlayer(s.url, s.protocol);
            }}
          >
            {s.url}
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * The HLS and DASH streams of the tab the popup was opened on, each one click
 * from the player. Playlists that may only be ones a multivariant playlist
 * lists are folded under "more", not hidden: a separate stream can share its folder.
 */
function PageStreamList({ scan }: { scan: TabScan | null }) {
  return (
    <section class="page-streams" aria-label={t('popupPageStreams')}>
      <h2>{t('popupPageStreams')}</h2>
      {scan === null ? (
        <p class="muted">{t('popupScanning')}</p>
      ) : scan.state === 'blocked' ? (
        <p class="muted">{t('popupPageBlocked')}</p>
      ) : scan.result.streams.length === 0 ? (
        <p class="muted">{t(scan.result.mseVideos > 0 ? 'popupPageMseOnly' : 'popupPageNone')}</p>
      ) : (
        <>
          <StreamLinks streams={scan.result.streams.filter((s) => s.under === undefined)} />
          {scan.result.streams.some((s) => s.under !== undefined) && (
            <details class="page-streams-more">
              <summary>{t('popupPageMore', String(scan.result.streams.filter((s) => s.under !== undefined).length))}</summary>
              <StreamLinks streams={scan.result.streams.filter((s) => s.under !== undefined)} />
            </details>
          )}
        </>
      )}
    </section>
  );
}

function PageParts({ tab }: { tab: Tab }) {
  const scan = useScan(tab);
  return (
    <>
      <PageWatchCard tab={tab} origins={scan === null ? null : scan.state === 'found' ? scan.result.origins : []} />
      <PageStreamList scan={scan} />
    </>
  );
}

function Popup() {
  const tab = useActiveTab();
  const [input, setInput] = useState('');
  // A message key, so the text follows a language change.
  const [error, setError] = useState<MessageKey | null>(null);
  const recent = recentStreams.value.value;

  return (
    <div class="popup">
      <div class="popup-head">
        <Brand compact />
        <LanguageMenu />
      </div>
      <SaveFailedNote />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const url = input.trim();
          if (!isStreamUrl(url)) {
            setError('invalidUrl');
            return;
          }
          void openPlayer(url);
        }}
      >
        <input
          type="url"
          value={input}
          placeholder={t('urlPlaceholder')}
          onInput={(e) => setInput(e.currentTarget.value)}
          autoFocus
        />
        <button class="primary" type="submit">
          <Icon name="play" size={14} />
          {t('popupOpen')}
        </button>
        {error && <p class="error">{t(error)}</p>}
      </form>

      {tab && <PageParts tab={tab} />}

      <AutoOpenToggle />

      <h2>{t('popupRecent')}</h2>
      {recent.length === 0 ? (
        <p class="muted">{t('popupRecentEmpty')}</p>
      ) : (
        <ul class="recent">
          {recent.map((item) => (
            <li key={item.url}>
              <a
                href={playerUrl(item.url)}
                title={item.url}
                onClick={(e) => {
                  e.preventDefault();
                  void openPlayer(item.url);
                }}
              >
                {item.url}
              </a>
              <button
                class="link"
                type="button"
                aria-label={t('remove')}
                title={t('remove')}
                onClick={() => void removeRecent(item.url)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <footer class="popup-footer">
        <a
          href={compareUrl()}
          onClick={(e) => {
            e.preventDefault();
            void browser.tabs.create({ url: compareUrl() });
            window.close();
          }}
        >
          {t('compareTitle')}
        </a>
        <a
          href={browser.runtime.getURL('/options.html')}
          onClick={(e) => {
            e.preventDefault();
            void browser.runtime.openOptionsPage();
            window.close();
          }}
        >
          {t('popupAbout')}
        </a>
      </footer>
    </div>
  );
}

// The recent list is read before the first render, so the popup doesn't open empty and then fill in.
void Promise.all([initLanguage(), recentStreams.load()]).then(() => render(<Popup />, document.getElementById('app')!));
