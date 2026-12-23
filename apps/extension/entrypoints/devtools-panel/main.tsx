import { render } from 'preact';
import { useCallback, useEffect, useMemo } from 'preact/hooks';
import type { AlignedData } from 'uplot';
import { InspectionPanel } from '@/src/components/InspectionPanel';
import { Brand, Icon } from '@/src/components/Icon';
import { LanguageMenu, useLanguage } from '@/src/components/LanguageMenu';
import { ManifestTable } from '@/src/components/ManifestTable';
import { NetworkStats } from '@/src/components/NetworkStats';
import { RequestTable } from '@/src/components/RequestTable';
import { SegmentChart } from '@/src/components/SegmentChart';
import { useNetworkCapture } from '@/src/devtools/use-network-capture';
import { formatInt } from '@/src/lib/format';
import { currentLanguage, initLanguage, localizeDocument, t } from '@/src/lib/i18n';
import { announcePanel } from '@/src/lib/panel-link';
import '@/src/styles.css';
import './panel.css';

function Panel() {
  useLanguage();
  const lang = currentLanguage();
  const net = useNetworkCapture();
  const { snap, selected } = net;

  useEffect(() => localizeDocument(), []);
  // Lets a SegVue player page on this tab hide its segment chart while the panel shows it.
  useEffect(() => announcePanel(browser.devtools.inspectedWindow.tabId), []);

  const requests = snap?.requests;
  const chart = useMemo(() => {
    const rows = (requests ?? []).filter((r) => r.status > 0 && r.status < 400);
    return [rows.map((r) => r.t / 1000), rows.map((r) => r.downloadMs), rows.map((r) => r.headroom)] as AlignedData;
  }, [requests]);

  const manifests = snap?.manifests ?? [];
  const selectedManifest = manifests.find((m) => m.url === selected);
  const hasData = (snap?.summary.requestCount ?? 0) > 0;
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

      {!hasData && (
        <div class="panel">
          <div class="empty-state">
            <span class="spinner" />
            <strong>{t('dtEmptyTitle')}</strong>
            <p>{t('dtEmpty')}</p>
          </div>
        </div>
      )}

      {hasData && snap && (
        <div class="stack">
          <div class="panel">
            <NetworkStats summary={snap.summary} lang={lang} />
          </div>

          <div class="grid">
            <div>
              <div class="panel">
                <h2>{t('dtManifests')}</h2>
                <ManifestTable manifests={snap.manifests} selected={selected} busy={net.inspecting} onCheck={net.check} lang={lang} />
              </div>
              {(selected || net.inspection) && (
                <div class="panel">
                  <InspectionPanel
                    inspection={net.inspection}
                    running={net.inspecting}
                    canRun={selectedManifest !== undefined}
                    onRun={rerun}
                    lang={lang}
                  />
                </div>
              )}
            </div>

            <div>
              {/* Rebuilt on language change, since chart labels are set when it is created. */}
              <div class="panel" key={lang}>
                <SegmentChart data={chart} />
                <p class="hint">{t('dtHeadroomHint')}</p>
              </div>
              <div class="panel">
                <div class="panel-head">
                  <h2>{t('dtRequests')}</h2>
                  <span class="hint">{t('dtRequestCount', formatInt(snap.requests.length))}</span>
                </div>
                <RequestTable requests={snap.requests} lang={lang} />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

void initLanguage().then(() => render(<Panel />, document.getElementById('app')!));
