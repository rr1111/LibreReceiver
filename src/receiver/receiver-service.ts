import { randomBytes } from "node:crypto";
import { hostname } from "node:os";

import {
  startConnectDeviceWithCredentials,
  startZeroconfLogin,
  type ConnectEvent,
  type ConnectHandle,
} from "@lox-audioserver/node-librespot";

import { GStreamerSink, type AudioSink } from "../audio/gstreamer-sink.js";

export type ReceiverStatus =
  | "idle"
  | "waiting"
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
  deviceName: `LibreConnect on ${hostname()}`,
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
  private cancelled = false;

  getState(): ReceiverState {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  isAvailable(): boolean {
    return this.host !== null;
  }

  async start(): Promise<void> {
    this.cancelled = false;
    if (this.host || this.starting) return;

    this.starting = true;
    const generation = ++this.generation;

    this.update({
      status: "waiting",
      error: null,
    });

    try {
      const deviceId = randomBytes(20).toString("hex");

      const pairingResult = await startZeroconfLogin(
        deviceId,
        this.state.deviceName,
        300_000,
      );
      if (this.cancelled || generation !== this.generation) return;

      if (generation !== this.generation) return;

      const credentialsJson = pairingResult.credentialsJson;

      if (typeof credentialsJson !== "string" || !credentialsJson) {
        throw new Error("Pairing returned no credentials JSON.");
      }

      JSON.parse(credentialsJson);

      this.update({
        status: "starting",
        error: null,
      });

      const sink = new GStreamerSink((error) => {
        if (generation !== this.generation) return;
        void this.stopWithError(error);
      });

      this.sink = sink;
      sink.setGain(this.state.remoteVolume);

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

      if (generation !== this.generation) {
        void startedHost.shutdown();
        return;
      }

      this.host = startedHost;

      this.update(this.state.status === "starting" ? { status: "ready" } : {});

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

  async stop(): Promise<void> {
    ++this.generation;
    this.cancelled = true;
    await this.releaseResources();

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

  private async stopWithError(error: Error): Promise<void> {
    ++this.generation;
    this.cancelled = true;
    await this.releaseResources();

    this.update({
      status: "error",
      error: error.message,
    });
  }

  private async releaseResources(): Promise<void> {
    const host = this.host;
    const sink = this.sink;

    this.host = null;
    this.sink = null;

    try {
      await host?.shutdown();
    } catch (error) {
      console.error("[receiver] Host shutdown failed:", error);
    }

    try {
      sink?.close();
    } catch (error) {
      console.error("[receiver] Sink close failed:", error);
    }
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
          this.sink?.setGain(remoteVolume);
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
