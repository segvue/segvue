import { render } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { AlignedData } from 'uplot';
import { classifyRequest, type Inspection, type ManifestRow, type NetRequest, type NetworkSnapshot } from '@segvue/core';
import type { Browser } from 'wxt/browser';
import { Chart } from '@/src/components/Chart';
import { InspectionPanel } from '@/src/components/InspectionPanel';
import { exportFileName, saveFile } from '@/src/lib/download';
import { formatBitrate, formatBytes, formatClock, formatDuration, formatInt, formatMs, formatRatio, formatTimes, DASH } from '@/src/lib/format';
import { currentLanguage, initLanguage, localizeDocument, t } from '@/src/lib/i18n';
import { Brand, Icon } from '@/src/components/Icon';
import { LanguageMenu, useLanguage } from '@/src/components/LanguageMenu';
import { countTone, headroomTone, StatGroups, type StatGroup } from '@/src/components/Metric';
import { CoreClient } from '@/src/player/core-client';
import { announcePanel } from '@/src/lib/panel-link';
import '@/src/styles.css';
import './panel.css';

type HarEntry = Browser.devtools.network.Request;

const SHOW_ROWS = 200;

function getContent(entry: HarEntry): Promise<string | undefined> {
  return new Promise((resolve) => {
    entry.getContent((content: string, encoding: string) => {
      if (!content) return resolve(undefined);
      if (encoding === 'base64') {
        try {
          const bytes = Uint8Array.from(atob(content), (c) => c.charCodeAt(0));
          return resolve(new TextDecoder().decode(bytes));
        } catch {
          return resolve(undefined);
        }
      }
      resolve(content);
    });
  });
}

/** Keeps only stream requests; captures the body of manifests. */
async function toNetRequest(entry: HarEntry): Promise<NetRequest | null> {
  const url = entry.request.url;
  const mimeType = entry.response.content?.mimeType ?? '';
  const kind = classifyRequest(url, mimeType);
  if (!kind) return null;
  const size = entry.response.content?.size ?? -1;
  return {
    url,
    status: entry.response.status,
    mimeType,
    startedAt: Date.parse(entry.startedDateTime),
    time: entry.time,
    timings: entry.timings,
    bytes: size > 0 ? size : Math.max(0, entry.response.bodySize),
    content: kind === 'segment' ? undefined : await getContent(entry),
  };
}

/** Status code as a pill: green for 2xx/3xx, red for errors and failed requests. */
function StatusPill({ status }: { status: number }) {
  const tone = status === 0 || status >= 400 ? 'danger' : 'ok';
  return <span class={`pill ${tone}`}>{status || DASH}</span>;
}

/** Splits a URL into "host/…/" and its file name, so the file name stays visible when space runs out. */
function urlParts(url: string): { head: string; tail: string } {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    const tail = parts.pop() ?? '';
    return { head: `${u.hostname}/${parts.length ? '…/' : ''}`, tail };
  } catch {
    return { head: '', tail: url };
  }
}

/** URL cell: the host shortens first, then the file name; the full URL is in the tooltip. */
function UrlCell({ url }: { url: string }) {
  const { head, tail } = urlParts(url);
  return (
    <td class="url" title={url}>
      <span class="url-cell">
        <span class="url-head">{head}</span>
        <span class="url-tail">{tail}</span>
      </span>
    </td>
  );
}

function Panel() {
  useLanguage();
  const lang = currentLanguage();
  const [snap, setSnap] = useState<NetworkSnapshot | null>(null);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  // Lets a SegVue player page on this tab hide its segment chart while the panel shows it.
  useEffect(() => announcePanel(browser.devtools.inspectedWindow.tabId), []);
  const core = useRef<CoreClient | null>(null);
  // Names export files after the first manifest seen.
  const firstManifest = useRef<string>('');

  useEffect(() => {
    localizeDocument();
    const client = new CoreClient({
      onNetwork: (next) => {
        firstManifest.current = next.manifests[0]?.url ?? '';
        setSnap(next);
      },
      onInspecting: () => setInspecting(true),
      onInspection: (result) => {
        setInspecting(false);
        setInspection(result);
      },
      onExport: (file) => saveFile(exportFileName(firstManifest.current, Date.now(), file), file),
    });
    core.current = client;

    const send = async (entries: HarEntry[]) => {
      const rows = (await Promise.all(entries.map(toNetRequest))).filter((r): r is NetRequest => r !== null);
      if (rows.length) client.sendNetwork(rows);
    };

    // Requests made before the panel opened, when Chrome kept them.
    browser.devtools.network.getHAR((log) => void send((log.entries ?? []) as HarEntry[]));
    const onFinished = (entry: HarEntry) => void send([entry]);
    const onNavigated = () => {
      client.resetNetwork();
      setInspection(null);
      setSelected(null);
    };
    browser.devtools.network.onRequestFinished.addListener(onFinished);
    browser.devtools.network.onNavigated.addListener(onNavigated);
    return () => {
      browser.devtools.network.onRequestFinished.removeListener(onFinished);
      browser.devtools.network.onNavigated.removeListener(onNavigated);
      client.terminate();
    };
    // The worker lives for the panel's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clear = () => {
    core.current?.resetNetwork();
    setInspection(null);
    setSelected(null);
  };

  const check = (m: ManifestRow) => {
    setSelected(m.url);
    setInspection(null);
    core.current?.inspect(m.url, m.kind === 'dashManifest' ? 'dash' : 'hls');
  };

  const chart = useMemo(() => {
    const rows = (snap?.requests ?? []).filter((r) => r.status > 0 && r.status < 400);
    return [rows.map((r) => r.t / 1000), rows.map((r) => r.downloadMs), rows.map((r) => r.headroom)] as unknown as AlignedData;
  }, [snap]);

  const s = snap?.summary;
  const manifests = snap?.manifests ?? [];
  const requests = [...(snap?.requests ?? [])].reverse().slice(0, SHOW_ROWS);
  const hasData = (s?.requestCount ?? 0) > 0;

  const groups: StatGroup[] = s
    ? [
        {
          title: t('statGroupTiming'),
          icon: 'clock',
          items: [
            { label: t('summaryTtfb'), value: formatDuration(s.medianTtfbMs), tip: t('tipTtfb') },
            { label: t('summaryP95Download'), value: formatDuration(s.p95DownloadMs), tip: t('tipP95') },
          ],
        },
        {
          title: t('statGroupThroughput'),
          icon: 'gauge',
          items: [
            { label: t('summaryThroughput'), value: formatBitrate(s.avgThroughputBps), tip: t('tipThroughput') },
            {
              label: t('summaryMinHeadroom'),
              value: formatTimes(s.minHeadroom),
              tone: headroomTone(s.minHeadroom),
              tip: s.minHeadroom === null ? t('tipHeadroomNone') : t('tipHeadroom'),
            },
          ],
        },
        {
          title: t('statGroupStability'),
          icon: 'shield',
          items: [
            { label: t('dtFailed'), value: formatInt(s.failedCount), tone: countTone(s.failedCount), tip: t('tipFailed') },
            { label: t('dtSlow'), value: formatInt(s.slowCount), tone: countTone(s.slowCount), tip: t('tipSlow') },
          ],
        },
        {
          title: t('statGroupData'),
          icon: 'database',
          items: [
            { label: t('dtRequestsTotal'), value: formatInt(s.requestCount), tip: t('tipRequests') },
            { label: t('summarySegments'), value: formatInt(s.segmentCount), tip: t('tipSegments') },
            { label: t('summaryData'), value: formatBytes(s.totalBytes), tip: t('tipData') },
          ],
        },
      ]
    : [];

  return (
    <div class="dt">
      <header>
        <Brand compact />
        <span class="hint">{t('dtNavigateHint')}</span>
        <span class="spacer" />
        <button type="button" class="small" disabled={!hasData} onClick={() => core.current?.exportNetwork()}>
          <Icon name="download" size={14} />
          {t('exportRequests')}
        </button>
        <button type="button" class="small" onClick={clear}>
          <Icon name="trash" size={14} />
          {t('dtClear')}
        </button>
        <LanguageMenu />
      </header>

      {!hasData && (
        <div class="panel">
          <div class="empty-state">
            <span class="spinner" />
            <strong>{t('dtEmptyTitle')}</strong>
            <p>{t('dtEmpty')}</p>
          </div>
        </div>
      )}

      {hasData && (
        <div class="stack">
          <div class="panel">
            <StatGroups groups={groups} />
          </div>

          <div class="grid">
            <div>
              <div class="panel">
                <h2>{t('dtManifests')}</h2>
                <div class="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>{t('logTime')}</th>
                        <th>{t('dtType')}</th>
                        <th>URL</th>
                        <th>{t('dtStatus')}</th>
                        <th class="action">
                          <span class="sr-only">{t('dtCheck')}</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...manifests].reverse().map((m, i) => (
                        <tr key={`${m.url}-${i}`} class={m.url === selected ? 'selected' : m.status >= 400 || m.status === 0 ? 'warn' : ''}>
                          <td class="time">{formatClock(m.t)}</td>
                          <td class="nowrap">
                            {m.kind === 'dashManifest' ? 'DASH' : 'HLS'}
                            {m.playlistType ? ` · ${t(m.playlistType === 'master' ? 'dtMaster' : 'dtMedia')}` : ''}
                          </td>
                          <UrlCell url={m.url} />
                          <td>
                            <StatusPill status={m.status} />
                          </td>
                          <td class="action">
                            <button type="button" class="small" onClick={() => check(m)} disabled={inspecting}>
                              <Icon name="search" size={14} />
                              {t('dtCheck')}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              {(selected || inspection) && (
                <div class="panel">
                  <InspectionPanel
                    inspection={inspection}
                    running={inspecting}
                    canRun={selected !== null}
                    onRun={() => {
                      const m = manifests.find((x) => x.url === selected);
                      if (m) check(m);
                    }}
                  />
                </div>
              )}
            </div>

            <div>
              <div class="panel" key={lang}>
                <Chart
                  title={t('chartSegments')}
                  data={chart}
                  yLabel="ms"
                  y2Label="×"
                  yTick={(v) => formatMs(v)}
                  y2Tick={(v) => formatRatio(v)}
                  series={[
                    { label: t('chartDownloadTime'), color: 'var(--series-1)', scale: 'y', points: true, format: (v) => formatMs(v) },
                    { label: t('chartHeadroom'), color: 'var(--series-3)', scale: 'y2', points: true, format: (v) => (v === null ? DASH : `${formatRatio(v)}×`) },
                  ]}
                />
                <p class="hint">{t('dtHeadroomHint')}</p>
              </div>
              <div class="panel">
                <div class="panel-head">
                  <h2>{t('dtRequests')}</h2>
                  {(snap?.requests.length ?? 0) > SHOW_ROWS && <span class="hint">{t('dtShowing', String(SHOW_ROWS))}</span>}
                </div>
                <div class="scroll">
                  <table class="requests">
                    {/* Fixed widths for the figures; the URL takes what is left, so the table never scrolls sideways. */}
                    <colgroup>
                      <col class="c-time" />
                      <col />
                      <col class="c-status" />
                      <col class="c-size" />
                      <col class="c-ms" />
                      <col class="c-ms" />
                      <col class="c-rate" />
                      <col class="c-ratio" />
                    </colgroup>
                    <thead>
                      <tr>
                        <th>{t('logTime')}</th>
                        <th>URL</th>
                        <th>{t('dtStatus')}</th>
                        <th class="num">{t('dtSize')}</th>
                        <th class="num">{t('dtTtfb')}</th>
                        <th class="num">{t('dtDownload')}</th>
                        <th class="num">{t('dtThroughput')}</th>
                        <th class="num">{t('chartHeadroom')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {requests.map((r, i) => (
                        <tr key={`${r.t}-${i}`} class={r.status === 0 || r.status >= 400 || (r.headroom ?? 2) < 1 ? 'warn' : ''}>
                          <td class="time">{formatClock(r.t)}</td>
                          <UrlCell url={r.url} />
                          <td>
                            <StatusPill status={r.status} />
                          </td>
                          <td class="num">{formatBytes(r.bytes)}</td>
                          <td class="num">{formatMs(r.ttfbMs)}</td>
                          <td class="num">{formatMs(r.downloadMs)}</td>
                          <td class="num">{formatBitrate(r.throughputBps)}</td>
                          <td class="num">{r.headroom === null ? DASH : `${formatRatio(r.headroom)}×`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

void initLanguage().then(() => render(<Panel />, document.getElementById('app')!));
