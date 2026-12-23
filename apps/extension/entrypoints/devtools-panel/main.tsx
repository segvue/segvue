import { useComputed, useSignal, type ReadonlySignal } from '@preact/signals';
import { render } from 'preact';
import { memo } from '@/src/lib/memo';
import { useCallback, useEffect } from 'preact/hooks';
import type { AlignedData } from 'uplot';
import type { RequestRow } from '@segvue/core';
import { ErrorBoundary } from '@/src/components/ErrorBoundary';
import { InspectionPanel } from '@/src/components/InspectionPanel';
import { Brand, Icon } from '@/src/components/Icon';
import { LanguageMenu } from '@/src/components/LanguageMenu';
import { ManifestTable } from '@/src/components/ManifestTable';
import { NetworkStats } from '@/src/components/NetworkStats';
import { RequestTable } from '@/src/components/RequestTable';
import { SegmentChart } from '@/src/components/SegmentChart';
import { useNetworkCapture } from '@/src/devtools/use-network-capture';
import { formatInt } from '@/src/lib/format';
import { currentLanguage, initLanguage, t } from '@/src/lib/i18n';
import { announcePanel } from '@/src/lib/panel-link';
import '@/src/styles.css';
import './panel.css';

/** Segment download chart; redraws only when requests change. */
const RequestChart = memo(function RequestChart({ requests }: { requests: ReadonlySignal<RequestRow[]> }) {
  const data = useComputed(() => {
    const rows = requests.value.filter((r) => r.status > 0 && r.status < 400);
    return [rows.map((r) => r.t / 1000), rows.map((r) => r.downloadMs), rows.map((r) => r.headroom)] as AlignedData;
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
  useEffect(() => announcePanel(browser.devtools.inspectedWindow.tabId, navigator.locks, (present) => (onPlayerTab.value = present)), [onPlayerTab]);

  const selectedManifest = useComputed(() => network.manifests.value.find((m) => m.url === selected.value)).value;
  const { check } = net;
  const rerun = useCallback(() => selectedManifest && check(selectedManifest), [selectedManifest, check]);

  return (
    <div class="dt">
      <header>
        <Brand compact />
        <span class="hint">{t('dtNavigateHint')}</span>
        <span class="spacer" />
        <button type="button" class="small" disabled={!hasData} onClick={net.exportCsv}>
          <Icon name="download" size={14} />
          {t('exportRequests')}
        </button>
        <button type="button" class="small" onClick={net.clear}>
          <Icon name="trash" size={14} />
          {t('dtClear')}
        </button>
        <LanguageMenu />
      </header>

      {net.state.coreError.value && <p class="hint">{t('coreError')}</p>}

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
            {onPlayerTab.value ? (
              <p class="notice">
                <Icon name="chart" size={16} />
                <span>{t('dtSummaryOnPlayer')}</span>
              </p>
            ) : (
              <ErrorBoundary>
                <NetworkStats summary={network.summary} />
              </ErrorBoundary>
            )}
          </div>

          <div class="grid">
            <div>
              <div class="panel">
                <h2>{t('dtManifests')}</h2>
                <ErrorBoundary>
                  <ManifestTable manifests={network.manifests} selected={selectedUrl} busy={inspecting.value} onCheck={check} />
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
                  <RequestChart requests={network.requests} />
                </ErrorBoundary>
                <p class="hint">{t('dtHeadroomHint')}</p>
              </div>
              <div class="panel">
                <div class="panel-head">
                  <h2>{t('dtRequests')}</h2>
                  <RequestCount requests={network.requests} />
                </div>
                <ErrorBoundary>
                  <RequestTable requests={network.requests} />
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
