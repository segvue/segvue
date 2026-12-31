import type { ReadonlySignal } from '@preact/signals';
import { memo } from '../lib/memo';
import { classifyResponse, RESPONSE_TONE, type ManifestRow, type Observed } from '@segvue/core';
import { formatClock, sinceStart } from '../lib/format';
import { t } from '../lib/i18n';
import { Icon } from './Icon';
import { StatusPill } from './StatusPill';
import { UrlCell } from './UrlCell';

interface Props {
  manifests: ReadonlySignal<ManifestRow[]>;
  /** The window the requests cover: times show from its start. */
  observed: ReadonlySignal<Observed | null>;
  selected: string | null;
  busy: boolean;
  onCheck(m: ManifestRow): void;
}

/**
 * Manifests and playlists the page loaded, newest first, each with a Check
 * button. Fixed column widths keep it inside a narrow docked panel: only the
 * URL shrinks, and the Check button drops its label when space is short.
 */
export const ManifestTable = memo(function ManifestTable({ manifests, observed, selected, busy, onCheck }: Props) {
  const rows = [...manifests.value].reverse();
  return (
    <div class="scroll manifests-wrap">
      <table class="manifests">
        <colgroup>
          <col class="c-time" />
          <col class="c-type" />
          <col />
          <col class="c-status" />
          <col class="c-action" />
        </colgroup>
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
          {rows.map((m) => (
            <tr key={m.id} class={m.url === selected ? 'selected' : RESPONSE_TONE[classifyResponse(m)] !== 'ok' ? 'warn' : ''}>
              <td class="time">{formatClock(sinceStart(m.at, observed.value))}</td>
              <td class="type">
                {m.kind === 'dashManifest' ? 'DASH' : 'HLS'}
                {m.playlistType && <span class="sub">{t(m.playlistType === 'master' ? 'dtMaster' : 'dtMedia')}</span>}
              </td>
              <UrlCell url={m.url} />
              <td>
                <StatusPill status={m.status} cancelled={m.cancelled} />
              </td>
              <td class="action">
                <button type="button" class="small" onClick={() => onCheck(m)} disabled={busy} title={t('dtCheck')}>
                  <Icon name="search" size={14} />
                  <span class="label">{t('dtCheck')}</span>
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});
