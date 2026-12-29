import { render } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { compareSessions, savedFromExport, sessionIssues, stripQueries, type CompareFormat, type CompareRow, type SavedSession } from '@segvue/core';
import { Brand, Icon } from '@/src/components/Icon';
import { LanguageMenu } from '@/src/components/LanguageMenu';
import { ErrorBoundary } from '@/src/components/ErrorBoundary';
import { DASH, formatBitrate, formatBytes, formatDuration, formatInt, formatNumber1, formatPercent, formatSeconds, formatTimes } from '@/src/lib/format';
import { initLanguage, t, uiLocale, type MessageKey } from '@/src/lib/i18n';
import { keepExisting, listSaved, newSessionId, onSavedChange, removeSaved, storeSaved } from '@/src/lib/saved-sessions';
import { fullUrlsSetting, goalSetting } from '@/src/lib/settings';
import '@/src/styles.css';
import { initTheme } from '@/src/lib/theme';
import './compare.css';
import { SaveFailedNote } from '@/src/components/SaveFailedNote';

initTheme();

/** More columns than this don't fit side by side. */
const MAX_COMPARE = 4;

function formatValue(format: CompareFormat, value: number | null): string {
  if (value === null) return DASH;
  switch (format) {
    case 'duration':
      return formatDuration(value);
    case 'seconds':
      return formatSeconds(value);
    case 'bitrate':
      return formatBitrate(value);
    case 'ratio':
      return formatTimes(value);
    case 'share':
      return formatPercent(value);
    case 'count':
      return formatInt(value);
    case 'bytes':
      return formatBytes(value);
    case 'height':
      return `${formatInt(value)}p`;
  }
}

/** A change smaller than this share of the first column is shown without colour. */
const NOTABLE_CHANGE = 0.1;

/** The change from the first column, as a share, when it means anything. */
function change(row: CompareRow, index: number): { text: string; tone: 'ok' | 'danger' | '' } | null {
  const base = row.values[0];
  const value = row.values[index];
  if (index === 0 || base === null || base === undefined || value === null || value === undefined || base === value) return null;
  // Values that read the same once rounded (0.2 ms and 0.4 ms both show 0 ms) are no change.
  if (formatValue(row.format, base) === formatValue(row.format, value)) return null;
  if (base === 0) return null;
  const ratio = (value - base) / Math.abs(base);
  const better = row.better === null ? null : row.better === 'lower' ? value < base : value > base;
  // Small changes are noise between two runs of one stream: show them, but don't colour them.
  const tone = better === null || Math.abs(ratio) < NOTABLE_CHANGE ? '' : better ? 'ok' : 'danger';
  return { text: `${ratio > 0 ? '+' : ''}${formatNumber1(ratio * 100)}%`, tone };
}

/** Host and the end of the path, enough to tell streams apart in a narrow column. */
function shortUrl(url: string | null): string {
  if (!url) return DASH;
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    return `${u.host}/…/${parts.slice(-2).join('/')}`;
  } catch {
    return url;
  }
}

const when = (ms: number) => new Date(ms).toLocaleString(uiLocale(), { dateStyle: 'short', timeStyle: 'short' });

function Compare() {
  const [sessions, setSessions] = useState<SavedSession[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [importError, setImportError] = useState<number>(0);

  useEffect(() => {
    const load = () => void listSaved().then(setSessions);
    load();
    return onSavedChange(load);
  }, []);

  // Start with the two newest, the usual "before and after"; later, forget picks whose session was removed,
  // here or in another tab, so they don't count against the limit.
  const started = useRef(false);
  useEffect(() => {
    if (!sessions) return;
    if (!started.current) {
      started.current = true;
      setPicked(sessions.slice(0, 2).map((s) => s.id));
      return;
    }
    setPicked((now) => keepExisting(now, sessions));
  }, [sessions]);

  const chosen = useMemo(() => picked.map((id) => sessions?.find((s) => s.id === id)).filter((s): s is SavedSession => !!s), [picked, sessions]);
  const rows = useMemo(() => compareSessions(chosen), [chosen]);

  const toggle = (id: string) => setPicked((now) => (now.includes(id) ? now.filter((x) => x !== id) : now.length >= MAX_COMPARE ? now : [...now, id]));

  const importFiles = async (files: FileList | null) => {
    let failed = 0;
    for (const file of Array.from(files ?? [])) {
      const saved = savedFromExport(await file.text(), { id: newSessionId(), savedAt: Date.now(), source: 'imported' });
      // An imported file is kept like a saved session: without its address's token unless the setting keeps them.
      if (saved && saved.url && !fullUrlsSetting.value.value) saved.url = stripQueries(saved.url);
      if (saved) await storeSaved(saved);
      else failed += 1;
    }
    setImportError(failed);
  };

  return (
    <div class="compare-page">
      <header class="top">
        <Brand />
        <h1>{t('compareTitle')}</h1>
        <span class="spacer" />
        <LanguageMenu />
      </header>
      <SaveFailedNote />

      <section class="panel">
        <div class="panel-head">
          <h2>{t('compareSaved')}</h2>
          <label class="btn small import">
            <Icon name="download" size={14} />
            {t('compareImport')}
            <input type="file" accept=".json,application/json" multiple onChange={(e) => void importFiles(e.currentTarget.files)} />
          </label>
        </div>
        <p class="hint">{t('compareHint', String(MAX_COMPARE))}</p>
        {importError > 0 && <p class="error">{t('compareImportFailed', String(importError))}</p>}
        {sessions === null ? null : sessions.length === 0 ? (
          <p class="muted">{t('compareEmpty')}</p>
        ) : (
          <div class="table-wrap">
            <table class="saved-list">
              <tbody>
                {sessions.map((s) => {
                  const issues = sessionIssues(s, goalSetting.value.value);
                  const on = picked.includes(s.id);
                  return (
                    <tr key={s.id} class={on ? 'picked' : ''}>
                      <td>
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={!on && picked.length >= MAX_COMPARE}
                          aria-label={s.url ?? s.id}
                          onChange={() => toggle(s.id)}
                        />
                      </td>
                      <td class="url" title={s.url ?? ''}>
                        {shortUrl(s.url)}
                      </td>
                      <td>{when(s.startedAt)}</td>
                      <td class="muted">{[s.protocol?.toUpperCase(), s.engine].filter(Boolean).join(' · ')}</td>
                      <td>
                        {issues.bad > 0 && <span class="pill danger">{t('compareBad', String(issues.bad))}</span>}
                        {issues.warn > 0 && <span class="pill warn">{t('compareWarn', String(issues.warn))}</span>}
                        {s.source === 'imported' && <span class="pill">{t('compareImported')}</span>}
                      </td>
                      <td>
                        <button class="link" type="button" aria-label={t('remove')} title={t('remove')} onClick={() => void removeSaved(s.id)}>
                          ×
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {chosen.length > 0 && (
        <section class="panel">
          <h2>{t('compareFigures')}</h2>
          {chosen.length > 1 && <p class="hint">{t('compareBaseline')}</p>}
          <div class="table-wrap">
            <table class="compare">
              <thead>
                <tr>
                  <th />
                  {chosen.map((s, i) => (
                    <th key={s.id} class="num" title={s.url ?? ''}>
                      <span class="col-index">{i + 1}</span> {shortUrl(s.url)}
                      <span class="col-when">{when(s.startedAt)}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  // Best and worst mean nothing when every column shows the same rounded value.
                  const alike = new Set(row.values.map((v) => formatValue(row.format, v))).size === 1;
                  return (
                    <tr key={row.key}>
                      <th scope="row">{t(row.label as MessageKey)}</th>
                      {row.values.map((value, i) => {
                        const diff = change(row, i);
                        const mark = alike ? '' : row.best === i ? ' best' : row.worst === i ? ' worst' : '';
                        return (
                          <td key={i} class={`num${mark}`}>
                            {formatValue(row.format, value)}
                            {mark && <span class="rank">{t(mark === ' best' ? 'compareBest' : 'compareWorst')}</span>}
                            {diff && <span class={`diff ${diff.tone}`}>{diff.text}</span>}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

void Promise.all([initLanguage(), fullUrlsSetting.load(), goalSetting.load()]).then(() =>
  render(
    <ErrorBoundary>
      <Compare />
    </ErrorBoundary>,
    document.getElementById('app')!,
  ),
);
