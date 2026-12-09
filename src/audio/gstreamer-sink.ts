import * as Gst from "@gtkx/gi/gst";
import * as GstApp from "@gtkx/gi/gstapp";

const SAMPLE_RATE = 44_100;
const CHANNELS = 2;
const BYTES_PER_SAMPLE = 2;
const BYTES_PER_FRAME = CHANNELS * BYTES_PER_SAMPLE;
const MAX_QUEUED_BYTES = SAMPLE_RATE * BYTES_PER_FRAME * 2;

export interface AudioSink {
  write(chunk: Buffer): void;
  setGain(gain: number): void;
  close(): void;
}

export class GStreamerSink implements AudioSink {
  private readonly pipeline: Gst.Pipeline;
  private readonly source: GstApp.AppSrc;
  private readonly volume: Gst.Element;
  private nextPtsNs = 0;
  private gain = 0.25;
  private closed = false;
  private readonly onError: (error: Error) => void;

  constructor(onError: (error: Error) => void) {
    this.onError = onError;

    // Gst.init() takes no argv in these bindings.
    Gst.init();

    this.pipeline = Gst.parseLaunch(`
      appsrc name=source
        is-live=true
        format=time
        block=true
        max-bytes=${MAX_QUEUED_BYTES}
        caps="audio/x-raw,format=S16LE,layout=interleaved,rate=${SAMPLE_RATE},channels=${CHANNELS}"
      ! volume name=gain volume=${this.gain}
      ! audioconvert
      ! audioresample
      ! autoaudiosink
    `) as Gst.Pipeline;

    const getByName = Gst.Bin.prototype.getByName;

    if (typeof getByName !== "function") {
      this.pipeline.setState(Gst.State.NULL);
      throw new Error("GTKX Gst.Bin.getByName binding is unavailable.");
    }

    const source = getByName.call(this.pipeline, "source");
    const volume = getByName.call(this.pipeline, "gain");

    if (!source || !volume) {
      this.pipeline.setState(Gst.State.NULL);
      throw new Error("Could not find the source or volume element.");
    }

    this.source = source as GstApp.AppSrc;
    this.volume = volume;

    const result = this.pipeline.setState(Gst.State.PLAYING);
    if (result === Gst.StateChangeReturn.FAILURE) {
      this.pipeline.setState(Gst.State.NULL);
      throw new Error("Could not start the GStreamer audio pipeline.");
    }
  }

  setGain(gain: number): void {
    if (!Number.isFinite(gain) || this.closed) return;

    this.gain = Math.max(0, Math.min(1, gain));
    this.volume.setProperty("volume", this.gain);
  }

  write(chunk: Buffer): void {
    if (this.closed || chunk.length === 0) return;

    if (chunk.length % BYTES_PER_FRAME !== 0) {
      this.fail(new Error("PCM chunk is not aligned to stereo frames."));
      return;
    }

    try {
      const buffer = Gst.Buffer.newAllocate(null, chunk.length, null);
      if (!buffer) {
        this.fail(new Error("Could not allocate a GStreamer buffer."));
        return;
      }

      buffer.fill(0, chunk);

      const clock = this.pipeline.getClock();
      if (!clock) {
        this.fail(new Error("GStreamer pipeline has no clock."));
        return;
      }

      const runningTimeNs =
        Number(clock.getTime()) - Number(this.pipeline.getBaseTime());

      const frames = chunk.length / BYTES_PER_FRAME;
      const durationNs = Math.round((frames * 1_000_000_000) / SAMPLE_RATE);

      const ptsNs = Math.max(0, runningTimeNs, this.nextPtsNs);

      buffer.pts = ptsNs;
      buffer.duration = durationNs;
      this.nextPtsNs = ptsNs + durationNs;

      const pushBuffer = GstApp.AppSrc.prototype.pushBuffer;

      if (typeof pushBuffer !== "function") {
        throw new Error("GTKX AppSrc.pushBuffer binding is unavailable.");
      }

      const flow = pushBuffer.call(this.source, buffer);
      if (flow !== Gst.FlowReturn.OK) {
        this.fail(new Error(`GStreamer rejected audio data: ${flow}`));
      }
    } catch (error) {
      this.fail(asError(error));
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.pipeline.setState(Gst.State.NULL);
  }

  private fail(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.pipeline.setState(Gst.State.NULL);
    this.onError(error);
  }
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
