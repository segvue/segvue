/** Room the URL column keeps before figures are hidden; below it the address can't be read. */
export const URL_MIN_WIDTH = 220;
/** Columns that are always shown, in px, as set in panel.css: time, status, size, time to first byte. */
const CORE_WIDTH = 62 + 144 + 66 + 70;
/**
 * The table never gets narrower than this: on a panel narrower still, the
 * table scrolls sideways inside its box so the URL keeps its room.
 */
export const TABLE_MIN_WIDTH = CORE_WIDTH + URL_MIN_WIDTH;

export type OptionalColumn = 'download' | 'rate' | 'ratio' | 'phase';
/** Optional columns with their width, in the order they are hidden when the panel gets narrow. */
const OPTIONAL: Array<[OptionalColumn, number]> = [
  ['phase', 84],
  ['ratio', 62],
  ['rate', 78],
  ['download', 70],
];

/**
 * The optional request-table columns that fit beside a URL column of at least
 * URL_MIN_WIDTH in a table `width` px wide. Narrow panels lose the phase bar
 * first and the download time last.
 */
export function fitColumns(width: number): ReadonlySet<OptionalColumn> {
  let used = CORE_WIDTH + OPTIONAL.reduce((sum, [, w]) => sum + w, 0);
  const shown = new Set(OPTIONAL.map(([key]) => key));
  for (const [key, w] of OPTIONAL) {
    if (width - used >= URL_MIN_WIDTH) break;
    shown.delete(key);
    used -= w;
  }
  return shown;
}
