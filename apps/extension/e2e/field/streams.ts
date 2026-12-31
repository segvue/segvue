/**
 * Public test streams for the field run. They belong to their publishers and
 * may change or go away: an unreachable stream is reported, never a failure.
 */
export interface FieldStream {
  id: string;
  url: string;
  /** What the stream is chosen to exercise. */
  covers: string;
  live?: boolean;
}

export const FIELD_STREAMS: FieldStream[] = [
  { id: 'apple-advanced-fmp4', url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8', covers: 'HLS fMP4 ladder, alternate audio, WebVTT subtitles, CEA-608 captions' },
  { id: 'apple-bipbop-ts', url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_16x9/bipbop_16x9_variant.m3u8', covers: 'HLS MPEG-TS, CEA-608 captions, subtitles' },
  { id: 'mux-bbb', url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8', covers: 'HLS VOD on a commercial CDN' },
  // A test channel that loops VOD as a live playlist with a moving window (published for player testing by iReplay.tv).
  { id: 'ireplay-hls-live', url: 'https://ireplay.tv/test/blender.m3u8', covers: 'HLS live (moving window, failover variants, I-frame playlist)', live: true },
  { id: 'akamai-live-hls', url: 'https://cph-p2p-msl.akamaized.net/hls/live/2000341/test/master.m3u8', covers: 'HLS live on Akamai', live: true },
  { id: 'unified-tos-hls', url: 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8', covers: 'HLS from Unified Origin (its master now lists only muxed-audio variants, no alternate audio or subtitles)' },
  { id: 'unified-tos-dash', url: 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.mpd', covers: 'DASH from Unified Origin (now one audio track and no text track)' },
  { id: 'dashif-multi-lang', url: 'https://dash.akamaized.net/dash264/TestCases/10a/1/iis_forest_short_poem_multi_lang_480p_single_adapt_aaclc_sidx.mpd', covers: 'DASH audio in several languages, sidx' },
  { id: 'akamai-bbb-dash', url: 'https://dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd', covers: 'DASH VOD ladder on Akamai' },
  { id: 'shaka-angel-one', url: 'https://storage.googleapis.com/shaka-demo-assets/angel-one/dash.mpd', covers: 'DASH with several audio and text tracks on Google Cloud Storage' },
  { id: 'dashif-livesim', url: 'https://livesim2.dashif.org/livesim2/testpic_2s/Manifest.mpd', covers: 'DASH live (SegmentTemplate)', live: true },
  // The DASH-IF simulator's own low-latency settings: segments offered 1 s early, sent in 0.5 s chunks.
  { id: 'dashif-livesim-ll', url: 'https://livesim2.dashif.org/livesim2/ato_1/chunkdur_0.5/testpic_2s/Manifest.mpd', covers: 'DASH low-latency live (chunked, availabilityTimeOffset)', live: true },
];
