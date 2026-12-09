import Speaker from "speaker";

export const PIPEWIRE_NODE_NAME = "libreconnect";

process.env["PULSE_PROP_node.name"] = PIPEWIRE_NODE_NAME;
process.env["PULSE_PROP_node.description"] = "LibreConnect";
process.env["PULSE_PROP_application.id"] = "eu.rr1111.libreconnect";
process.env["PULSE_PROP_application.icon_name"] = "eu.rr1111.libreconnect";

process.env.PIPEWIRE_ALSA = `{
  node.name = "${PIPEWIRE_NODE_NAME}"
  node.description = "LibreConnect"
  application.name = "LibreConnect"
  application.id = "eu.rr1111.libreconnect"
}`;

const SAMPLE_RATE = 44_100;
const CHANNELS = 2;
const BYTES_PER_SAMPLE = 2;
const BYTES_PER_FRAME = CHANNELS * BYTES_PER_SAMPLE;

// Approximately two seconds in Node's writable queue.
// The OS/audio backend can buffer additional audio.
const MAX_QUEUED_BYTES = SAMPLE_RATE * BYTES_PER_FRAME * 2;

export interface AudioSink {
  write(chunk: Buffer): void;
  setGain(gain: number): void;
  close(): void;
}

export class SpeakerSink implements AudioSink {
  private readonly speaker: Speaker;
  private gain = 0.25;
  private closed = false;
  private warnedBackpressure = false;
  private readonly onError: (error: Error) => void;

  constructor(onError: (error: Error) => void) {
    this.onError = onError;

    this.speaker = new Speaker({
      channels: CHANNELS,
      bitDepth: 16,
      sampleRate: SAMPLE_RATE,
    });

    this.speaker.on("error", (error: Error) => {
      if (this.closed) return;
      this.closed = true;
      this.onError(error);
    });
  }

  setGain(gain: number): void {
    if (!Number.isFinite(gain)) return;
    this.gain = Math.max(0, Math.min(1, gain));
  }

  write(chunk: Buffer): void {
    if (this.closed || chunk.length === 0) return;

    if (chunk.length % BYTES_PER_FRAME !== 0) {
      this.fail(new Error("PCM chunk is not aligned to stereo frames."));
      return;
    }

    if (this.speaker.writableLength + chunk.length > MAX_QUEUED_BYTES) {
      this.fail(
        new Error("Audio output fell behind: speaker queue limit exceeded."),
      );
      return;
    }

    // Copy and apply gain. Do not modify the addon's callback buffer.
    const output = Buffer.allocUnsafe(chunk.length);

    for (let offset = 0; offset < chunk.length; offset += 2) {
      const sample = chunk.readInt16LE(offset);
      output.writeInt16LE(Math.round(sample * this.gain), offset);
    }

    try {
      const accepted = this.speaker.write(output);

      if (!accepted && !this.warnedBackpressure) {
        this.warnedBackpressure = true;
        console.warn("[audio] Speaker is applying backpressure.");
      }
    } catch (error) {
      this.fail(asError(error));
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;

    this.speaker.removeAllListeners("error");
    this.speaker.end();
    this.speaker.destroy();
  }

  private fail(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.speaker.destroy();
    this.onError(error);
  }
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
