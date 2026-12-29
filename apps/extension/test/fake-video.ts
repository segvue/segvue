/** A stand-in <video> for tests: an EventTarget with the fields VideoWatch and the page watch read. */
export class FakeVideo extends EventTarget {
  currentTime = 0;
  duration = NaN;
  paused = true;
  ended = false;
  seeking = false;
  readyState = 0;
  playbackRate = 1;
  videoWidth = 0;
  videoHeight = 0;
  clientWidth = 640;
  clientHeight = 360;
  isConnected = true;
  currentSrc = '';
  src = '';
  played = { length: 0 };
  bufferEnd = 0;
  dropped = 0;
  total = 0;
  get buffered() {
    const end = this.bufferEnd;
    return { length: end > 0 ? 1 : 0, start: () => 0, end: () => end };
  }
  getVideoPlaybackQuality() {
    return { droppedVideoFrames: this.dropped, totalVideoFrames: this.total };
  }
  fire(type: string) {
    this.dispatchEvent(new Event(type));
  }
  /** Starts playing the way a browser reports it. */
  play() {
    this.paused = false;
    this.readyState = 4;
    this.played = { length: 1 };
    this.fire('play');
    this.fire('playing');
  }
}

export const asVideo = (v: FakeVideo): HTMLVideoElement => v as unknown as HTMLVideoElement;

/** A document holding these videos and nothing else. */
export function fakeDocument(videos: FakeVideo[]): Document {
  return {
    querySelectorAll: (sel: string) => (sel === 'video' ? videos : []),
  } as unknown as Document;
}
