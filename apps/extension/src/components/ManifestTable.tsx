import type { ReadonlySignal } from '@preact/signals';
import { memo } from 'preact/compat';
import type { ManifestRow } from '@segvue/core';
import { formatClock } from '../lib/format';
import { t } from '../lib/i18n';
import { Icon } from './Icon';
import { StatusPill } from './StatusPill';
import { UrlCell } from './UrlCell';

interface Props {
  manifests: ReadonlySignal<ManifestRow[]>;
  selected: string | null;
  busy: boolean;
  onCheck(m: ManifestRow): void;
}

/** Manifests and playlists the page loaded, newest first, each with a Check button. */
export const ManifestTable = memo(function ManifestTable({ manifests, selected, busy, onCheck }: Props) {
  const rows = [...manifests.value].reverse();
  return (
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
          {rows.map((m) => (
            <tr key={m.id} class={m.url === selected ? 'selected' : m.status >= 400 || m.status === 0 ? 'warn' : ''}>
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
                <button type="button" class="small" onClick={() => onCheck(m)} disabled={busy}>
                  <Icon name="search" size={14} />
                  {t('dtCheck')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});
