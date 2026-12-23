import type { StatItem } from '../components/Metric';
import { countTone, headroomTone } from '../components/Metric';
import { formatBitrate, formatBytes, formatDuration, formatInt, formatTimes } from './format';
import { t } from './i18n';

/**
 * Summary figures shared by the player page and the DevTools panel, so each
 * figure has one label, one format and one explanation.
 */
export const stat = {
  startup: (ms: number | null): StatItem => ({ label: t('summaryStartup'), value: formatDuration(ms), tip: t('tipStartup') }),
  ttfb: (ms: number | null): StatItem => ({ label: t('summaryTtfb'), value: formatDuration(ms), tip: t('tipTtfb') }),
  p95: (ms: number | null): StatItem => ({ label: t('summaryP95Download'), value: formatDuration(ms), tip: t('tipP95') }),
  throughput: (bps: number | null): StatItem => ({ label: t('summaryThroughput'), value: formatBitrate(bps), tip: t('tipThroughput') }),
  headroom: (h: number | null): StatItem => ({
    label: t('summaryMinHeadroom'),
    value: formatTimes(h),
    tone: headroomTone(h),
    tip: h === null ? t('tipHeadroomNone') : t('tipHeadroom'),
  }),
  segments: (n: number): StatItem => ({ label: t('summarySegments'), value: formatInt(n), tip: t('tipSegments') }),
  data: (bytes: number): StatItem => ({ label: t('summaryData'), value: formatBytes(bytes), tip: t('tipData') }),
  count: (label: string, n: number, tip: string): StatItem => ({ label, value: formatInt(n), tone: countTone(n), tip }),
};
