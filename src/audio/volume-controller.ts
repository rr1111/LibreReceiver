import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

type PipeWireObject = {
  id?: unknown;
  type?: unknown;
  info?: {
    props?: Record<string, unknown>;
  };
};

async function run(command: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync(command, args, {
    encoding: "utf8",
    timeout: 3_000,
    maxBuffer: 8 * 1024 * 1024,
  });

  return stdout;
}

async function findStream(nodeName: string): Promise<number | null> {
  const output = await run("pw-dump");
  const objects: unknown = JSON.parse(output);

  if (!Array.isArray(objects)) {
    throw new Error("Unexpected pw-dump output.");
  }

  const matches = (objects as PipeWireObject[]).filter((object) => {
    const props = object.info?.props;

    return (
      object.type === "PipeWire:Interface:Node" &&
      Number.isSafeInteger(object.id) &&
      props?.["media.class"] === "Stream/Output/Audio" &&
      props?.["application.name"] === "SimpleSpot" &&
      props?.["node.name"] === nodeName
    );
  });

  if (matches.length > 1) {
    throw new Error(`Multiple PipeWire nodes match ${nodeName}.`);
  }

  return matches.length === 1 ? (matches[0].id as number) : null;
}

export class VolumeController {
  private targetVolume: number | null = null;
  private running = false;
  private closed = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private warnedMissing = false;

  constructor(private readonly nodeName: string) {}

  setVolume(volume: number): void {
    if (this.closed || !Number.isFinite(volume)) return;

    this.targetVolume = Math.max(0, Math.min(1, volume));

    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }

    void this.flush();
  }

  close(): void {
    this.closed = true;

    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private async flush(): Promise<void> {
    if (this.closed || this.running || this.targetVolume === null) return;

    this.running = true;
    let retry = false;

    try {
      const id = await findStream(this.nodeName);

      if (this.closed) return;

      if (id === null) {
        if (!this.warnedMissing) {
          console.warn(
            `[volume] PipeWire stream ${this.nodeName} not found; retrying.`,
          );
          this.warnedMissing = true;
        }

        retry = true;
        return;
      }

      this.warnedMissing = false;

      // Pick up any newer request that arrived during discovery.
      const requested = this.targetVolume;

      await run("wpctl", "set-volume", String(id), requested.toFixed(4));

      if (this.closed) return;

      if (this.targetVolume === requested) {
        this.targetVolume = null;
      }
    } catch (error) {
      if (!this.closed) {
        console.warn("[volume] Could not set stream volume:", error);
        retry = true;
      }
    } finally {
      this.running = false;

      if (!this.closed && this.targetVolume !== null) {
        if (retry) {
          this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            void this.flush();
          }, 1_000);
        } else {
          void this.flush();
        }
      }
    }
  }
}
