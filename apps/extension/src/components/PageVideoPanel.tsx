import { useEffect, useState } from 'preact/hooks';
import { formatDuration, formatInt, formatPercent, formatResolution, formatSeconds, formatTimes } from '../lib/format';
import { t, type MessageKey } from '../lib/i18n';
import { droppedShare, pageVideoState, readPageVideo, upscale, type PageVideo, type PageVideoState } from '../devtools/page-video';
import { itemKey, StatSummary, type StatItem, type Tone } from './Metric';

const POLL_MS = 1000;

const STATE: Record<PageVideoState, MessageKey> = {
  none: 'pvNone',
  error: 'pvError',
  ended: 'pvEnded',
  stalled: 'pvStalled',
  paused: 'pvPaused',
  playing: 'pvPlaying',
  loading: 'pvLoading',
};

const STATE_TONE: Partial<Record<PageVideoState, Tone>> = { error: 'danger', stalled: 'danger', playing: 'ok' };

/** Reads the page's video every second while the panel shows. */
function usePageVideo(active: boolean): PageVideo | null {
  const [video, setVideo] = useState<PageVideo | null>(null);
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      if (!document.hidden) {
        const next = await readPageVideo();
        if (stopped) return;
        setVideo(next);
      }
      if (!stopped) timer = setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, [active]);
  return active ? video : null;
}

function items(v: PageVideo): StatItem[] {
  const state = pageVideoState(v);
  const dropped = droppedShare(v);
  const scale = upscale(v);
  const playing = state === 'playing' || state === 'stalled';
  return [
    {
      label: t('pvState'),
      value: t(STATE[state]),
      tone: STATE_TONE[state],
      sub: v.live ? t('pvLive') : v.duration !== null ? `${formatSeconds(v.currentTime)} / ${formatSeconds(v.duration)}` : undefined,
      tip: t('tipPvState'),
    },
    {
      label: t('pvBuffer'),
      value: formatSeconds(v.bufferAhead),
      tone: playing && v.bufferAhead < 2 ? 'warn' : undefined,
      tip: t('tipPvBuffer'),
    },
    {
      label: t('pvStalls'),
      value: formatInt(v.stalls),
      tone: v.stalls > 0 ? 'danger' : 'ok',
      sub: v.stalls > 0 ? formatDuration(v.stallMs) : undefined,
      tip: t('tipPvStalls'),
    },
    {
      label: t('pvResolution'),
      value: formatResolution(v.width || null, v.height || null),
      tone: scale !== null && scale > 1.5 ? 'warn' : undefined,
      sub: scale !== null ? t('pvOnScreen', [formatResolution(v.boxWidth, v.boxHeight), formatTimes(scale)]) : undefined,
      tip: t('tipPvResolution'),
    },
    {
      label: t('pvDropped'),
      value: v.droppedFrames === null ? formatPercent(null) : formatInt(v.droppedFrames),
      tone: dropped !== null && dropped > 0.01 ? 'warn' : undefined,
      sub: dropped !== null && v.totalFrames ? `${formatPercent(dropped)} · ${t('ofCount', [formatInt(v.droppedFrames ?? 0), formatInt(v.totalFrames)])}` : undefined,
      tip: t('tipPvDropped'),
    },
  ];
}

/**
 * The page's own player as the viewer sees it, next to the requests: buffer,
 * stalls, picture size and dropped frames from its <video> element.
 */
export function PageVideoPanel({ active }: { active: boolean }) {
  const video = usePageVideo(active);
  if (!active || video === null) return null;
  return (
    <div class="panel page-video">
      {video.count === 0 ? (
        <p class="hint">{t('pvNotFound')}</p>
      ) : (
        <>
          <h3 class="page-video-title">{t('statGroupPageVideo')}</h3>
          <StatSummary groups={[{ title: t('statGroupPageVideo'), icon: 'video', items: items(video) }]} hero={items(video).map(itemKey)} />
          <p class="hint">{video.mse ? t('pvHint') : t('pvHintFile')}</p>
        </>
      )}
    </div>
  );
}
