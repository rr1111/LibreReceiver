import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";

import {
  startConnectDeviceWithCredentials,
  type ConnectEvent,
  type ConnectHandle,
} from "@lox-audioserver/node-librespot";

import { SpeakerSink, type AudioSink } from "../audio/speaker-sink.js";
import { VolumeController } from "../audio/volume-controller.js";

export type ReceiverStatus =
  | "idle"
  | "starting"
  | "ready"
  | "loading"
  | "playing"
  | "paused"
  | "stopped"
  | "error";

export interface ReceiverState {
  status: ReceiverStatus;
  deviceName: string;
  title: string;
  artist: string;
  album: string;
  remoteVolume: number;
  error: string | null;
  coverUrl: string | null;
  trackId: string | null;
  positionMs: number;
  durationMs: number | null;
}

type Listener = (state: ReceiverState) => void;

const initialState = (): ReceiverState => ({
  status: "idle",
  deviceName: `SimpleSpot on ${hostname()}`,
  title: "",
  artist: "",
  album: "",
  remoteVolume: 0.2,
  error: null,
  coverUrl: null,
  trackId: null,
  durationMs: null,
  positionMs: 0,
});

export class ReceiverService {
  private state = initialState();
  private listeners = new Set<Listener>();
  private host: ConnectHandle | null = null;
  private sink: AudioSink | null = null;
  private generation = 0;
  private starting = false;

  private streamVolume: VolumeController | null = null;

  getState(): ReceiverState {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  async start(): Promise<void> {
    if (this.host || this.starting) return;

    this.starting = true;
    const generation = ++this.generation;

    const streamNodeName = `simplespot-${process.pid}`;
    process.env.PIPEWIRE_ALSA = `{ application.name = SimpleSpot node.name = ${streamNodeName} }`;

    this.update({
      status: "starting",
      error: null,
    });

    try {
      const stateDir = path.join(process.cwd(), ".receiver-state");

      const deviceId = readFileSync(
        path.join(stateDir, "device-id"),
        "utf8",
      ).trim();

      if (!deviceId) throw new Error("Saved device ID is empty.");

      const saved: unknown = JSON.parse(
        readFileSync(path.join(stateDir, "credentials.json"), "utf8"),
      );

      if (
        typeof saved !== "object" ||
        saved === null ||
        !("credentialsJson" in saved) ||
        typeof saved.credentialsJson !== "string"
      ) {
        throw new Error("Saved pairing result has no credentialsJson string.");
      }

      const credentialsJson = saved.credentialsJson;
      JSON.parse(credentialsJson);

      const sink = new SpeakerSink((error) => {
        if (generation !== this.generation) return;
        this.stopWithError(error);
      });

      this.streamVolume = new VolumeController(streamNodeName);

      this.sink = sink;

      this.streamVolume.setVolume(this.state.remoteVolume);

      const startedHost = await startConnectDeviceWithCredentials(
        credentialsJson,
        this.state.deviceName,
        deviceId,
        (chunk) => {
          if (generation !== this.generation) return;
          sink.write(chunk);
        },
        (event) => {
          if (generation !== this.generation) return;
          this.handleEvent(event);
        },
        (log) => {
          if (log.level === "error" || log.level === "warn") {
            console.warn("[librespot]", log.level, log.message);
          }
        },
      );

      // The window may have closed or the sink may have failed while
      // native host startup was pending.
      if (generation !== this.generation) {
        startedHost.shutdown();
        return;
      }

      this.host = startedHost;

      // Don't overwrite a playback event that arrived during startup.
      if (this.state.status === "starting") {
        this.update({ status: "ready" });
      }
    } catch (error) {
      if (generation === this.generation) {
        this.stopWithError(asError(error));
      }
    } finally {
      this.starting = false;
    }
  }

  play(): void {
    this.command(() => this.host?.play());
  }

  pause(): void {
    this.command(() => this.host?.pause());
  }

  next(): void {
    this.command(() => this.host?.next());
  }

  previous(): void {
    this.command(() => this.host?.prev());
  }

  stop(): void {
    ++this.generation;
    this.releaseResources();

    this.update({
      status: "stopped",
      trackId: null,
      title: "",
      artist: "",
      album: "",
      coverUrl: null,
      positionMs: 0,
      durationMs: null,
    });
  }

  private stopWithError(error: Error): void {
    ++this.generation;
    this.releaseResources();

    this.update({
      status: "error",
      error: error.message,
    });
  }

  private releaseResources(): void {
    const host = this.host;
    const sink = this.sink;
    const streamVolume = this.streamVolume;

    this.host = null;
    this.sink = null;
    this.streamVolume = null;

    streamVolume?.close();

    try {
      host?.shutdown();
    } catch (error) {
      console.error("[receiver] Host shutdown failed:", error);
    }

    sink?.close();
  }

  private command(fn: () => void): void {
    try {
      fn();
    } catch (error) {
      this.update({ error: asError(error).message });
    }
  }

  private handleEvent(event: ConnectEvent): void {
    switch (event.type) {
      case "volume":
        if (typeof event.volume === "number" && Number.isFinite(event.volume)) {
          const remoteVolume = Math.max(0, Math.min(1, event.volume / 65_535));

          this.update({ remoteVolume });
          this.streamVolume?.setVolume(remoteVolume);
        }
        break;
      case "loading":
      case "playing":
      case "paused": {
        const trackChanged =
          event.trackId != null && event.trackId !== this.state.trackId;

        this.update({
          status: event.type,
          trackId: event.trackId ?? this.state.trackId,
          positionMs: validMs(event.positionMs)
            ? event.positionMs
            : trackChanged
              ? 0
              : this.state.positionMs,
          durationMs: validMs(event.durationMs)
            ? event.durationMs
            : trackChanged
              ? null
              : this.state.durationMs,
          title: event.title ?? (trackChanged ? "" : this.state.title),
          artist: event.artist ?? (trackChanged ? "" : this.state.artist),
          album: event.album ?? (trackChanged ? "" : this.state.album),
          coverUrl:
            event.coverUrl ?? (trackChanged ? null : this.state.coverUrl),
          error: null,
        });
        break;
      }

      case "position_changed":
      case "position_correction": {
        // Ignore late events from another track.
        if (event.trackId == null || event.trackId !== this.state.trackId) {
          break;
        }

        const patch: Partial<ReceiverState> = {};

        if (validMs(event.positionMs)) {
          patch.positionMs = event.positionMs;
        }
        if (validMs(event.durationMs)) {
          patch.durationMs = event.durationMs;
        }

        if (Object.keys(patch).length > 0) {
          this.update(patch);
        }
        break;
      }

      case "stopped":
        this.update({
          status: "stopped",
          trackId: null,
          title: "",
          artist: "",
          album: "",
          coverUrl: null,
          positionMs: 0,
          durationMs: null,
        });
        break;

      case "error":
        this.update({
          status: "error",
          error: event.errorMessage ?? "Playback error.",
        });
        break;

      case "health":
        if (
          event.errorCode === "pcm_stalled" &&
          this.state.status === "playing"
        ) {
          console.warn("[receiver] PCM stalled during playback.");
        }
        break;

      default:
        break;
    }
  }

  private update(patch: Partial<ReceiverState>): void {
    this.state = { ...this.state, ...patch };

    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

function validMs(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
