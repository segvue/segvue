import { emeSystemName, type DeliveryFigures, type NetworkSummary, type Summary } from '@segvue/core';
import type { StatGroup, StatItem } from '../components/Metric';
import { countTone, headroomTone } from '../components/Metric';
import { DASH, formatBitrate, formatBytes, formatDuration, formatInt, formatNumber1, formatPercent, formatResolution, formatSeconds, formatSignedSeconds, formatSpan, formatTimes } from './format';
import type { Goal } from '@segvue/core';
import { t } from './i18n';

/**
 * Summary figures shared by the player page and the DevTools panel, so each
 * figure has one label, one format and one explanation.
 */
export const stat = {
  ttfb: (ms: number | null): StatItem => ({ stat: 'ttfb', label: t('summaryTtfb'), value: formatDuration(ms), tip: t('tipTtfb') }),
  ttfbP95: (ms: number | null): StatItem => ({ stat: 'ttfbP95', label: t('summaryTtfbP95'), value: formatDuration(ms), tip: t('tipTtfbP95') }),
  p95: (ms: number | null): StatItem => ({ stat: 'p95', label: t('summaryP95Download'), value: formatDuration(ms), tip: t('tipP95') }),
  throughput: (bps: number | null): StatItem => ({ stat: 'throughput', label: t('summaryThroughput'), value: formatBitrate(bps), tip: t('tipThroughput') }),
  headroom: (p10: number | null, min: number | null): StatItem => ({
    stat: 'headroom',
    label: t('summaryHeadroomP10'),
    value: formatTimes(p10),
    tone: headroomTone(p10),
    sub: min !== null ? `${t('summaryMinHeadroom')} ${formatNumber1(min)}` : undefined,
    tip: p10 === null ? t('tipHeadroomNone') : t('tipHeadroomP10'),
  }),
  slowShare: (share: number | null, slow: number, total: number): StatItem => ({
    stat: 'slowShare',
    label: t('summarySlowShare'),
    value: formatPercent(share),
    // Above zero, the reading guide decides whether the share matters for the goal.
    tone: share === 0 ? 'ok' : undefined,
    sub: share === null ? undefined : t('ofCount', [formatInt(slow), formatInt(total)]),
    tip: share === null ? t('tipHeadroomNone') : t('tipSlowShare'),
  }),
  segments: (n: number): StatItem => ({ stat: 'segments', label: t('summarySegments'), value: formatInt(n), tip: t('tipSegments') }),
  data: (bytes: number): StatItem => ({ stat: 'data', label: t('summaryData'), value: formatBytes(bytes), tip: t('tipData') }),
};

function startupValue(s: Summary): string {
  switch (s.startupState) {
    case 'waiting':
      return t('startupWaiting');
    case 'loading':
      return t('startupLoading');
    case 'failed':
      return t('startupFailed');
    case 'started':
      return formatDuration(s.startupMs);
  }
}


function perMinute(value: number | null): string {
  return value === null ? DASH : t('perMinute', formatSignedSeconds(value));
}

/** Figures shown large on the player page for each goal, after any outside their limits. */
export const PLAYER_HERO: Record<Goal, string[]> = {
  live: ['latency', 'buffer', 'stalls', 'headroom', 'playedBitrate'],
  vod: ['startup', 'stalls', 'buffer', 'headroom', 'playedBitrate'],
  general: ['startup', 'stalls', 'buffer', 'throughput', 'playedBitrate'],
};

/** Figures shown large in the DevTools panel, after any outside their limits. */
export const NETWORK_HERO: string[] = ['ttfb', 'throughput', 'headroom', 'failed', 'cacheHit'];

/** On SegVue's own player tab the panel shows delivery only. */
export const DELIVERY_HERO: string[] = ['cacheHit', 'missTtfb', 'connections', 'playlistCache'];

type GroupId = 'timing' | 'throughput' | 'buffer' | 'stability' | 'quality' | 'live' | 'data';

/** The groups that matter most for each goal come first. */
const ORDER: Record<Goal, GroupId[]> = {
  live: ['live', 'buffer', 'stability', 'throughput', 'timing', 'quality', 'data'],
  vod: ['stability', 'buffer', 'throughput', 'timing', 'quality', 'live', 'data'],
  general: ['timing', 'stability', 'throughput', 'buffer', 'quality', 'live', 'data'],
};

/** Player page figures, ordered for the goal. Live figures show only for a live stream. */
export function playerGroups(s: Summary, goal: Goal): StatGroup[] {
  const timing: StatItem[] = [
    {
      stat: 'startup',
      label: t('summaryStartup'),
      value: startupValue(s),
      tone: s.startupState === 'failed' ? 'danger' : undefined,
      tip: t('tipStartup'),
    },
    stat.ttfb(s.medianTtfbMs),
    stat.ttfbP95(s.p95TtfbMs),
  ];
  if (s.keySystem) {
    timing.push({
      stat: 'license',
      label: t('summaryLicense'),
      value: s.licenseFailCount > 0 && s.licenseMs === null ? t('startupFailed') : formatDuration(s.licenseMs),
      tone: s.licenseFailCount > 0 || s.keyIssue ? 'danger' : undefined,
      sub: [emeSystemName(s.keySystem), s.licenseCount > 1 ? t('summaryLicenseCount', formatInt(s.licenseCount)) : null].filter(Boolean).join(' · '),
      tip: t('tipLicense'),
    });
  }
  if (s.keyFileCount > 0 || s.keyFileFailCount > 0) {
    timing.push({
      stat: 'keyFile',
      label: t('summaryKeyFile'),
      value: s.keyFileMs === null ? t('startupFailed') : formatDuration(s.keyFileMs),
      tone: s.keyFileFailCount > 0 ? 'danger' : undefined,
      sub: [
        s.keyFileCount > 1 ? t('summaryKeyFileCount', formatInt(s.keyFileCount)) : null,
        s.keyFileFailCount > 0 ? t('summaryKeyFileFails', formatInt(s.keyFileFailCount)) : null,
      ]
        .filter(Boolean)
        .join(' · '),
      tip: t('tipKeyFile'),
    });
  }
  if (s.tokenExpiresAt !== null || s.authFailCount > 0) {
    const left = s.tokenExpiresAt === null ? null : s.tokenExpiresAt - Date.now();
    timing.push({
      stat: 'access',
      label: t('summaryAccess'),
      value: s.tokenExpired ? t('tokenExpiredShort') : left !== null ? t('tokenLeft', formatSpan(left)) : `HTTP ${s.authFailStatus ?? ''}`.trim(),
      tone: s.authFailCount > 0 || s.tokenExpired ? 'danger' : undefined,
      sub: [s.tokenSource, s.authFailCount > 0 ? t('summaryAuthFails', [formatInt(s.authFailCount), String(s.authFailStatus ?? '')]) : null]
        .filter(Boolean)
        .join(' · '),
      tip: t('tipAccess'),
    });
  }
  if (s.seekCount > 0) {
    timing.push({ stat: 'seek', label: t('summarySeekWait'), value: formatDuration(s.totalSeekMs / s.seekCount), tip: t('tipSeekWait') });
  }

  const quality: StatItem[] = [
    { stat: 'playedBitrate', label: t('summaryPlayedBitrate'), value: formatBitrate(s.avgPlayedBitrate), tip: t('tipPlayedBitrate') },
    { stat: 'resolution', label: t('summaryResolution'), value: formatResolution(s.videoWidth, s.videoHeight), tip: t('tipResolution') },
    { stat: 'switches', label: t('summarySwitches'), value: formatInt(s.switchCount), tip: t('tipSwitches') },
    { stat: 'downswitches', label: t('summaryDownswitches'), value: formatInt(s.downswitchCount), tip: t('tipDownswitches') },
  ];
  if (s.audioTrackCount > 1 || s.subtitleTrackCount > 0 || s.trackFailCount > 0) {
    quality.push({
      stat: 'tracks',
      label: t('summaryTracks'),
      value: s.audioTrack ?? DASH,
      tone: s.trackFailCount > 0 ? 'danger' : undefined,
      sub: s.subtitleTrackCount > 0 ? `${t('trackSubtitles')} ${s.subtitleTrack ?? t('subtitlesOff')}` : undefined,
      tip: t('tipTracks'),
    });
  }
  if (s.trackSwitchCount > 0) {
    quality.push({
      stat: 'trackSwitch',
      label: t('summaryTrackSwitch'),
      value: formatDuration(s.maxTrackSwitchMs),
      sub: t('summaryTrackSwitchCount', formatInt(s.trackSwitchCount)),
      tip: t('tipTrackSwitch'),
    });
  }
  if (s.manualSwitchCount > 0) {
    quality.push({ stat: 'manual', label: t('summaryManualSwitches'), value: formatInt(s.manualSwitchCount), tip: t('tipManualSwitches') });
  }

  const groups: Record<GroupId, StatGroup | null> = {
    timing: { title: t('statGroupTiming'), icon: 'clock', items: timing },
    throughput: {
      title: t('statGroupThroughput'),
      icon: 'gauge',
      items: [
        stat.throughput(s.avgThroughputBps),
        stat.headroom(s.p10Headroom, s.minHeadroom),
        stat.slowShare(s.slowShare, s.slowCount, s.segmentCount),
        {
          stat: 'bitrateRatio',
          label: t('summaryBitrateRatio'),
          value: formatTimes(s.bitrateRatio),
          sub: s.peakBitrateRatio !== null ? t('summaryPeak', formatNumber1(s.peakBitrateRatio)) : undefined,
          tip: t('tipBitrateRatio'),
        },
      ],
    },
    buffer: {
      title: t('statGroupBuffer'),
      icon: 'database',
      items: [
        { stat: 'buffer', label: t('summaryBuffer'), value: formatSeconds(s.bufferAhead), tip: t('tipBuffer') },
        { stat: 'bufferTrend', label: t('summaryBufferTrend'), value: perMinute(s.bufferTrend === null ? null : s.bufferTrend * 60), tip: t('tipBufferTrend') },
      ],
    },
    stability: {
      title: t('statGroupStability'),
      icon: 'shield',
      items: [
        {
          stat: 'stalls',
          label: t('summaryStalls'),
          value: formatInt(s.stallCount),
          tone: countTone(s.stallCount + (s.currentStallMs > 0 ? 1 : 0)),
          tip: t('tipStalls'),
        },
        { stat: 'stallTime', label: t('summaryStallTime'), value: formatDuration(s.totalStallMs), tone: countTone(s.totalStallMs), tip: t('tipStallTime') },
        {
          stat: 'errors',
          label: t('summaryErrors'),
          value: `${formatInt(s.errorCount)}${s.fatalErrorCount ? ` (${formatInt(s.fatalErrorCount)})` : ''}`,
          tone: countTone(s.errorCount),
          tip: t('tipErrors'),
        },
        {
          stat: 'drops',
          label: t('summaryDropRate'),
          value: formatPercent(s.recentDropRate),
          sub: s.droppedFrames !== null && s.totalFrames ? t('ofCount', [formatInt(s.droppedFrames), formatInt(s.totalFrames)]) : undefined,
          tip: t('tipDropRate'),
        },
        {
          stat: 'abandoned',
          label: t('summaryAbandoned'),
          value: formatInt(s.abandonedCount),
          sub: s.abandonedCount > 0 ? `${formatBytes(s.abandonedBytes)} · ${formatDuration(s.abandonedMs)}` : undefined,
          tip: t('tipAbandoned'),
        },
        ...(s.adBreakCount > 0
          ? [
              {
                stat: 'ads' as const,
                label: t('summaryAdBreaks'),
                value: formatInt(s.adBreakCount),
                tone: s.adBoundaryStallCount > 0 ? ('danger' as const) : undefined,
                sub: s.adBoundaryStallCount > 0 ? t('summaryAdBoundaryStalls', formatInt(s.adBoundaryStallCount)) : undefined,
                tip: t('tipAdBreaks'),
              },
            ]
          : []),
      ],
    },
    quality: { title: t('statGroupQuality'), icon: 'chart', items: quality },
    live: s.live
      ? {
          title: t('statGroupLive'),
          icon: 'play',
          items: [
            {
              stat: 'latency',
              // hls.js measures from the playlist's newest segment, which is not the delay from capture to screen.
              label: s.latencyBasis === 'edge' ? t('summaryBehindEdge') : t('summaryLatency'),
              value: formatSeconds(s.liveLatency),
              sub: s.targetLatency !== null ? t('withTarget', formatNumber1(s.targetLatency)) : undefined,
              tip: s.latencyBasis === 'edge' ? t('tipBehindEdge') : t('tipLatency'),
            },
            ...(s.clockLatency !== null
              ? [
                  {
                    stat: 'clockLatency' as const,
                    label: t('summaryLatency'),
                    value: formatSeconds(s.clockLatency),
                    sub: t('fromProgramDate'),
                    tip: t('tipClockLatency'),
                  },
                ]
              : []),
            { stat: 'latencyTrend', label: t('summaryLatencyTrend'), value: perMinute(s.latencyTrend), tip: t('tipLatencyTrend') },
            { stat: 'playbackRate', label: t('summaryPlaybackRate'), value: formatTimes(s.playbackRate), tip: t('tipPlaybackRate') },
            ...(s.partTarget !== null
              ? [
                  {
                    stat: 'parts' as const,
                    label: t('summaryLowLatency'),
                    value: s.lowLatencyMode === false ? t('llOff') : 'LL-HLS',
                    tone: s.lowLatencyMode === false ? ('warn' as const) : undefined,
                    sub: t('summaryParts', [formatNumber1(s.partTarget), formatInt(s.partCount)]),
                    tip: t('tipLowLatency'),
                  },
                ]
              : (s.chunkedCount ?? 0) > 0
                ? [
                    {
                      stat: 'parts' as const,
                      label: t('summaryLowLatency'),
                      value: 'LL-DASH',
                      sub: t('summaryChunked', formatInt(s.chunkedCount)),
                      tip: t('tipLowLatencyDash'),
                    },
                  ]
                : []),
            {
              stat: 'playlistLate',
              label: t('summaryPlaylistLate'),
              value: formatInt(s.playlistLateCount),
              sub: s.maxPlaylistGapMs !== null ? t('tipLongestGap', formatDuration(s.maxPlaylistGapMs)) : undefined,
              tip: t('tipPlaylistLate'),
            },
            liveChangesItem(s),
          ],
        }
      : null,
    data: { title: t('statGroupData'), icon: 'database', items: [stat.segments(s.segmentCount), stat.data(s.totalBytes)] },
  };
  return ORDER[goal].flatMap((id) => {
    const g = groups[id];
    return g ? [g] : [];
  });
}

/** DevTools panel figures. */
export function networkGroups(s: NetworkSummary): StatGroup[] {
  return [
    {
      title: t('statGroupTiming'),
      icon: 'clock',
      items: [
        stat.ttfb(s.medianTtfbMs),
        stat.ttfbP95(s.p95TtfbMs),
        { stat: 'queued', label: t('dtQueued'), value: formatDuration(s.medianQueuedMs), tip: t('tipQueued') },
        stat.p95(s.p95DownloadMs),
      ],
    },
    {
      title: t('statGroupThroughput'),
      icon: 'gauge',
      items: [
        stat.throughput(s.avgThroughputBps),
        stat.headroom(s.p10Headroom, s.minHeadroom),
        stat.slowShare(s.slowShare, s.slowCount, s.segmentCount - s.cachedCount),
      ],
    },
    {
      title: t('statGroupStability'),
      icon: 'shield',
      items: [
        { stat: 'failed', label: t('dtFailed'), value: formatInt(s.failedCount), tone: countTone(s.failedCount), tip: t('tipFailed') },
        { stat: 'cached', label: t('dtCached'), value: formatInt(s.cachedCount), tip: t('tipCached') },
        ...(s.keyCount > 0
          ? [
              {
                stat: 'keyFile' as const,
                label: t('dtKeys'),
                value: formatInt(s.keyCount),
                tone: s.keyFailCount > 0 ? ('danger' as const) : undefined,
                sub: s.keyFailCount > 0 ? t('summaryKeyFileFails', formatInt(s.keyFailCount)) : undefined,
                tip: t('tipDtKeys'),
              },
            ]
          : []),
        ...(s.authFailCount > 0
          ? [{ stat: 'access' as const, label: t('dtRefused'), value: formatInt(s.authFailCount), tone: 'danger' as const, tip: t('tipDtRefused') }]
          : []),
        ...(s.maxNoNewSegmentMs !== null ? [liveChangesItem(s)] : []),
      ],
    },
    ...(s.cmcd
      ? [
          {
            title: 'CMCD',
            icon: 'gauge' as const,
            items: [
              {
                stat: 'cmcdShare' as const,
                label: t('cmcdSent'),
                value: formatPercent(s.cmcd.requests ? s.cmcd.withCmcd / s.cmcd.requests : null),
                sub: [s.cmcd.mode === 'header' ? t('cmcdHeader') : s.cmcd.mode === 'query' ? t('cmcdQuery') : t('cmcdMixed'), t('ofCount', [formatInt(s.cmcd.withCmcd), formatInt(s.cmcd.requests)])].join(' · '),
                tip: t('tipCmcdSent', s.cmcd.keys.join(', ')),
              },
              {
                stat: 'cmcdStarvation' as const,
                label: t('cmcdStarvation'),
                value: formatInt(s.cmcd.starvation),
                tone: countTone(s.cmcd.starvation),
                tip: t('tipCmcdStarvation'),
              },
              {
                stat: 'cmcdInvalid' as const,
                label: t('cmcdInvalid'),
                value: formatInt(s.cmcd.invalid),
                tone: s.cmcd.invalid ? ('warn' as const) : ('ok' as const),
                tip: t('tipCmcdInvalid'),
              },
              { stat: 'cmcdSessions' as const, label: t('cmcdSessions'), value: formatInt(s.cmcd.sessions), tip: t('tipCmcdSessions') },
            ],
          },
        ]
      : []),
    ...deliveryGroups(s.delivery),
    {
      title: t('statGroupData'),
      icon: 'database',
      items: [
        { stat: 'requests', label: t('dtRequestsTotal'), value: formatInt(s.requestCount), tip: t('tipRequests') },
        stat.segments(s.segmentCount),
        stat.data(s.totalBytes),
      ],
    },
  ];
}

/**
 * What only the browser's network log shows: the CDN and its cache, and the
 * phases of each request. Shown in the DevTools panel, also on SegVue's own
 * player tab, where the page already shows the download figures.
 */
export function deliveryGroups(d: DeliveryFigures | null): StatGroup[] {
  if (!d) return [];
  const known = d.hit + d.miss + d.stale;
  const http = d.http.map((h) => h.version).join(' · ');
  return [
    {
      title: t('statGroupDelivery'),
      icon: 'globe',
      items: [
        {
          label: t('dtCdn'),
          value: d.cdns.length ? d.cdns.slice(0, 2).join(', ') : t('dtCdnUnknown'),
          sub: http || undefined,
          tip: t('tipCdn'),
        },
        {
          stat: 'cacheHit',
          label: t('dtCacheHit'),
          value: formatPercent(d.hitRatio),
          sub: known ? t('dtHitMiss', [formatInt(d.hit + d.stale), formatInt(d.miss)]) : undefined,
          tip: known ? t('tipCacheHit') : t('tipCacheHitNone'),
        },
        {
          stat: 'missTtfb',
          label: t('dtMissTtfb'),
          value: formatDuration(d.medianMissTtfbMs),
          sub: d.medianHitTtfbMs !== null ? t('dtHitTtfb', formatDuration(d.medianHitTtfbMs)) : undefined,
          tip: t('tipMissTtfb'),
        },
        {
          stat: 'playlistCache',
          label: t('dtPlaylistCache'),
          value: d.playlistMaxAge === null ? DASH : formatSeconds(d.playlistMaxAge),
          sub: d.playlistTarget !== null ? t('dtTargetDuration', formatSeconds(d.playlistTarget)) : undefined,
          tip: t('tipPlaylistCache'),
        },
      ],
    },
    {
      title: t('statGroupConnection'),
      icon: 'link',
      items: [
        {
          stat: 'connections',
          label: t('dtNewConnections'),
          value: formatInt(d.newConnections),
          sub: t('ofCount', [formatInt(d.newConnections), formatInt(d.networkRequests)]),
          tip: t('tipNewConnections'),
        },
        { label: 'DNS', value: formatDuration(d.medianDnsMs), tip: t('tipPhaseDns') },
        { label: t('dtPhaseConnect'), value: formatDuration(d.medianConnectMs), tip: t('tipPhaseConnect') },
        { label: 'TLS', value: formatDuration(d.medianTlsMs), tip: t('tipPhaseTls') },
        { label: t('dtPhaseWait'), value: formatDuration(d.medianWaitMs), tip: t('tipPhaseWait') },
        { label: t('dtPhaseReceive'), value: formatDuration(d.medianReceiveMs), tip: t('tipPhaseReceive') },
      ],
    },
  ];
}

/** Live playlist changes: stalls as the value; skipped segments, resets or the longest wait under it. */
function liveChangesItem(s: { playlistStallCount: number; maxNoNewSegmentMs: number | null; playlistSkippedSegments: number; playlistResetCount: number }) {
  const sub = [
    s.playlistSkippedSegments > 0 ? t('summaryPlaylistSkipped', formatInt(s.playlistSkippedSegments)) : null,
    s.playlistResetCount > 0 ? t('summaryPlaylistResets', formatInt(s.playlistResetCount)) : null,
  ].filter((x): x is string => x !== null);
  if (!sub.length && s.maxNoNewSegmentMs !== null) sub.push(t('summaryLongestNoNew', formatDuration(s.maxNoNewSegmentMs)));
  return {
    stat: 'liveChanges' as const,
    label: t('summaryPlaylistStalls'),
    value: formatInt(s.playlistStallCount),
    tone: s.playlistStallCount > 0 || s.playlistSkippedSegments > 0 ? ('warn' as const) : undefined,
    sub: sub.length ? sub.join(' · ') : undefined,
    tip: t('tipPlaylistStalls'),
  };
}
