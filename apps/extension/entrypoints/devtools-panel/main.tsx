import { useComputed, useSignal, type ReadonlySignal } from '@preact/signals';
import { render } from 'preact';
import { memo } from '@/src/lib/memo';
import { useCallback, useEffect } from 'preact/hooks';
import type { AlignedData } from 'uplot';
import type { ChartColumns } from '@/src/lib/panel-link';
import { classifyResponse, type Observed, type RequestRow } from '@segvue/core';
import { ErrorBoundary } from '@/src/components/ErrorBoundary';
import { InspectionPanel } from '@/src/components/InspectionPanel';
import { Brand, Icon } from '@/src/components/Icon';
import { LanguageMenu } from '@/src/components/LanguageMenu';
import { ManifestTable } from '@/src/components/ManifestTable';
import { DeliveryStats, NetworkStats } from '@/src/components/NetworkStats';
import { PageVideoPanel } from '@/src/components/PageVideoPanel';
import { RequestTable } from '@/src/components/RequestTable';
import { FILTERS, FilterChips, NetworkVerdict, type RequestFilter } from '@/src/components/NetworkVerdict';
import { SegmentChart } from '@/src/components/SegmentChart';
import { useNetworkCapture } from '@/src/devtools/use-network-capture';
import { formatInt, sinceStart } from '@/src/lib/format';
import { currentLanguage, initLanguage, t } from '@/src/lib/i18n';
import { announcePanel } from '@/src/lib/panel-link';
import '@/src/styles.css';
import { initTheme } from '@/src/lib/theme';
import './panel.css';
import { SaveFailedNote } from '@/src/components/SaveFailedNote';

// DevTools has its own light/dark setting; "System" follows it here.
initTheme({ devtoolsTheme: browser.devtools?.panels?.themeName });

/** Segment download chart; redraws only when requests change. */
const RequestChart = memo(function RequestChart({ requests, observed }: { requests: ReadonlySignal<RequestRow[]>; observed: ReadonlySignal<Observed | null> }) {
  const data = useComputed(() => {
    // By when each began, from the window's start: requests made side by side may have arrived in another order.
    const rows = requests.value.filter((r) => classifyResponse(r) === 'media').sort((a, b) => a.at - b.at);
    return [rows.map((r) => sinceStart(r.at, observed.value) / 1000), rows.map((r) => r.downloadMs), rows.map((r) => r.headroom)] as AlignedData;
  });
  return <SegmentChart data={data.value} />;
});

function RequestCount({ requests }: { requests: ReadonlySignal<RequestRow[]> }) {
  return <span class="hint">{t('dtRequestCount', formatInt(requests.value.length))}</span>;
}

function Panel() {
  const net = useNetworkCapture();
  const { network, selected, inspection, inspecting } = net.state;
  // Read here only what the panel itself shows; each part below reads its own signals.
  const hasData = network.hasData.value;
  const selectedUrl = selected.value;

  // Lets a SegVue player page on this tab hide its segment chart while the panel shows it,
  // and tells the panel when the tab is that player, whose page already shows the summary.
  const onPlayerTab = useSignal(false);
  // That player's own segment history: complete, also before DevTools opened.
  const playerSegments = useSignal<ChartColumns | null>(null);
  useEffect(
    () =>
      announcePanel(
        browser.devtools.inspectedWindow.tabId,
        navigator.locks,
        (present) => {
          onPlayerTab.value = present;
          if (!present) playerSegments.value = null;
        },
        (data) => (playerSegments.value = data),
      ),
    [onPlayerTab, playerSegments],
  );
  const playerChart = onPlayerTab.value ? playerSegments.value : null;

  // The request list's filter, also set from the verdict's own button.
  const filter = useSignal<RequestFilter>('all');
  const shown = useComputed(() => (filter.value === 'all' ? network.requests.value : network.requests.value.filter(FILTERS[filter.value])));
  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });

  const selectedManifest = useComputed(() => network.manifests.value.find((m) => m.url === selected.value)).value;
  const { check } = net;
  const rerun = useCallback(() => selectedManifest && check(selectedManifest), [selectedManifest, check]);

  return (
    <div class="dt">
      <header>
        <Brand compact />
        <span class="hint">{t('dtNavigateHint')}</span>
        <span class="spacer" />
        <button type="button" class="small" disabled={!hasData || net.state.coreStopped.value} onClick={net.exportCsv} title={t('exportRequests')}>
          <Icon name="download" size={14} />
          <span class="label">{t('exportRequests')}</span>
        </button>
        <button type="button" class="small" onClick={net.clear} title={t('dtClear')}>
          <Icon name="trash" size={14} />
          <span class="label">{t('dtClear')}</span>
        </button>
        <LanguageMenu />
      </header>
      <SaveFailedNote />

      {net.state.coreStopped.value ? <p class="error">{t('coreStopped')}</p> : net.state.coreError.value && <p class="hint">{t('coreError')}</p>}

      {/* The site's own player, as the viewer sees it; SegVue's player page shows its own. */}
      <ErrorBoundary>
        <PageVideoPanel active={!onPlayerTab.value} />
      </ErrorBoundary>

      {!hasData && playerChart && (
        <div class="panel" key={currentLanguage()}>
          <ErrorBoundary>
            <SegmentChart data={playerChart as unknown as AlignedData} />
          </ErrorBoundary>
          <p class="hint">{t('dtPlayerHistory')}</p>
        </div>
      )}

      {!hasData && !playerChart && (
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
          <ErrorBoundary>
            <NetworkVerdict
              summary={network.summary}
              requests={network.requests}
              manifests={network.manifests}
              filter={filter}
              inspection={inspection}
              observed={network.observed}
              onFigures={() => scrollTo('dt-figures')}
              onRequests={() => scrollTo('dt-requests')}
              onManifests={() => scrollTo('dt-manifests')}
            />
          </ErrorBoundary>
          {/* On SegVue's own player tab the page already shows the summary and diagnosis: show only what the network log adds. */}
          <div class="panel" id="dt-figures">
            <ErrorBoundary>{onPlayerTab.value ? <DeliveryStats summary={network.summary} /> : <NetworkStats summary={network.summary} requests={network.requests} />}</ErrorBoundary>
          </div>

          <div class="grid">
            <div>
              <div class="panel" id="dt-manifests">
                <h2>{t('dtManifests')}</h2>
                <ErrorBoundary>
                  <ManifestTable manifests={network.manifests} observed={network.observed} selected={selectedUrl} busy={inspecting.value} onCheck={check} />
                </ErrorBoundary>
              </div>
              {(selectedUrl || inspection.value) && (
                <div class="panel">
                  <ErrorBoundary>
                    <InspectionPanel
                      inspection={inspection.value}
                      running={inspecting.value}
                      canRun={selectedManifest !== undefined}
                      onRun={rerun}
                    />
                  </ErrorBoundary>
                </div>
              )}
            </div>

            <div>
              {/* Rebuilt on language change, since chart labels are set when it is created. */}
              <div class="panel" key={currentLanguage()}>
                <ErrorBoundary>
                  {playerChart ? <SegmentChart data={playerChart as unknown as AlignedData} /> : <RequestChart requests={network.requests} observed={network.observed} />}
                </ErrorBoundary>
                <p class="hint">{playerChart ? t('dtPlayerHistory') : t('dtHeadroomHint')}</p>
              </div>
              <div class="panel" id="dt-requests">
                <div class="panel-head">
                  <h2>{t('dtRequests')}</h2>
                  <RequestCount requests={network.requests} />
                </div>
                <FilterChips requests={network.requests} filter={filter} />
                <ErrorBoundary>
                  {shown.value.length > 0 || filter.value === 'all' ? <RequestTable requests={shown} observed={network.observed} /> : <p class="hint">{t('fNone')}</p>}
                </ErrorBoundary>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

void initLanguage().then(() => render(<Panel />, document.getElementById('app')!));
