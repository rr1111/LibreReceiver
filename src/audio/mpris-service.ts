import { createHash } from "node:crypto";

import * as Gio from "@gtkx/gi/gio";
import { Variant } from "@gtkx/gi/glib";

import {
  ReceiverService,
  type ReceiverState,
} from "../receiver/receiver-service.js";

const BUS_NAME = "org.mpris.MediaPlayer2.eu.rr1111.libreconnect";
const OBJECT_PATH = "/org/mpris/MediaPlayer2";
const ROOT_INTERFACE = "org.mpris.MediaPlayer2";
const PLAYER_INTERFACE = "org.mpris.MediaPlayer2.Player";
const PROPERTIES_INTERFACE = "org.freedesktop.DBus.Properties";

const XML = `
<node>
  <interface name="org.mpris.MediaPlayer2">
    <method name="Raise"/>
    <method name="Quit"/>

    <property name="CanQuit" type="b" access="read"/>
    <property name="CanRaise" type="b" access="read"/>
    <property name="HasTrackList" type="b" access="read"/>
    <property name="Identity" type="s" access="read"/>
    <property name="SupportedUriSchemes" type="as" access="read"/>
    <property name="SupportedMimeTypes" type="as" access="read"/>
  </interface>

  <interface name="org.mpris.MediaPlayer2.Player">
    <method name="Next"/>
    <method name="Previous"/>
    <method name="Pause"/>
    <method name="PlayPause"/>
    <method name="Stop"/>
    <method name="Play"/>
    <method name="Seek">
      <arg name="Offset" type="x" direction="in"/>
    </method>
    <method name="SetPosition">
      <arg name="TrackId" type="o" direction="in"/>
      <arg name="Position" type="x" direction="in"/>
    </method>
    <method name="OpenUri">
      <arg name="Uri" type="s" direction="in"/>
    </method>

    <signal name="Seeked">
      <arg name="Position" type="x"/>
    </signal>

    <property name="PlaybackStatus" type="s" access="read"/>
    <property name="Rate" type="d" access="readwrite"/>
    <property name="Metadata" type="a{sv}" access="read"/>
    <property name="Volume" type="d" access="readwrite"/>
    <property name="Position" type="x" access="read">
      <annotation
        name="org.freedesktop.DBus.Property.EmitsChangedSignal"
        value="false"/>
    </property>
    <property name="MinimumRate" type="d" access="read"/>
    <property name="MaximumRate" type="d" access="read"/>
    <property name="CanGoNext" type="b" access="read"/>
    <property name="CanGoPrevious" type="b" access="read"/>
    <property name="CanPlay" type="b" access="read"/>
    <property name="CanPause" type="b" access="read"/>
    <property name="CanSeek" type="b" access="read"/>
    <property name="CanControl" type="b" access="read"/>
  </interface>
</node>
`;

function playbackStatus(state: ReceiverState): string {
  if (state.status === "playing") return "Playing";
  if (state.status === "paused") return "Paused";
  return "Stopped";
}

function trackPath(trackId: string): string {
  const hash = createHash("sha256").update(trackId).digest("hex");
  return `${OBJECT_PATH}/track/${hash}`;
}

function metadata(state: ReceiverState): Record<string, Variant> {
  if (!state.trackId) return {};

  const result: Record<string, Variant> = {
    "mpris:trackid": new Variant("o", trackPath(state.trackId)),
  };

  if (state.title) {
    result["xesam:title"] = new Variant("s", state.title);
  }

  if (state.artist) {
    result["xesam:artist"] = new Variant("as", [state.artist]);
  }

  if (state.album) {
    result["xesam:album"] = new Variant("s", state.album);
  }

  if (state.coverUrl) {
    result["mpris:artUrl"] = new Variant("s", state.coverUrl);
  }

  if (
    state.durationMs !== null &&
    Number.isFinite(state.durationMs) &&
    state.durationMs >= 0
  ) {
    result["mpris:length"] = new Variant(
      "x",
      BigInt(Math.round(state.durationMs * 1_000)),
    );
  }

  return result;
}

function metadataKey(state: ReceiverState): string {
  return JSON.stringify([
    state.trackId,
    state.title,
    state.artist,
    state.album,
    state.coverUrl,
    state.durationMs,
  ]);
}

function boundedPositionMs(state: ReceiverState, positionMs: number): number {
  const nonnegative = Math.max(0, Number.isFinite(positionMs) ? positionMs : 0);

  if (
    state.durationMs !== null &&
    Number.isFinite(state.durationMs) &&
    state.durationMs >= 0
  ) {
    return Math.min(nonnegative, state.durationMs);
  }

  return nonnegative;
}

function positionUs(state: ReceiverState, positionMs: number): bigint {
  return BigInt(Math.round(boundedPositionMs(state, positionMs) * 1_000));
}

export function startMpris(receiver: ReceiverService): () => void {
  const nodeInfo = Gio.DBusNodeInfo.newForXml(XML);
  const rootInfo = nodeInfo.lookupInterface(ROOT_INTERFACE);
  const playerInfo = nodeInfo.lookupInterface(PLAYER_INTERFACE);

  if (!rootInfo || !playerInfo) {
    throw new Error("MPRIS interface definitions are missing.");
  }

  let state = receiver.getState();
  let available = receiver.isAvailable();

  let anchorMs = state.positionMs;
  let anchorTime = performance.now();

  let connection: Gio.DBusConnection | null = null;
  let rootRegistration = 0;
  let playerRegistration = 0;
  let disposed = false;

  const currentPositionMs = (): number => {
    const elapsed =
      state.status === "playing"
        ? Math.max(0, performance.now() - anchorTime)
        : 0;

    return boundedPositionMs(state, anchorMs + elapsed);
  };

  const canControlTrack = (): boolean => available && state.trackId !== null;

  const emitChanged = (changed: Record<string, Variant>): void => {
    if (!connection || Object.keys(changed).length === 0) return;

    connection.emitSignal(
      null,
      OBJECT_PATH,
      PROPERTIES_INTERFACE,
      "PropertiesChanged",
      new Variant("(sa{sv}as)", [PLAYER_INTERFACE, changed, []]),
    );
  };

  const emitSeeked = (positionMs: number): void => {
    if (!connection) return;

    connection.emitSignal(
      null,
      OBJECT_PATH,
      PLAYER_INTERFACE,
      "Seeked",
      new Variant("(x)", [positionUs(state, positionMs)]),
    );
  };

  const unsubscribe = receiver.subscribe((next) => {
    const previous = state;
    const wasAvailable = available;
    const previousPosition = currentPositionMs();
    const now = performance.now();

    state = next;
    available = receiver.isAvailable();

    const positionUpdated =
      next.positionMs !== previous.positionMs ||
      next.trackId !== previous.trackId ||
      next.status !== previous.status;

    if (positionUpdated) {
      anchorMs = next.positionMs;
      anchorTime = now;
    }

    const changed: Record<string, Variant> = {};

    if (playbackStatus(next) !== playbackStatus(previous)) {
      changed.PlaybackStatus = new Variant("s", playbackStatus(next));
    }

    if (metadataKey(next) !== metadataKey(previous)) {
      changed.Metadata = new Variant("a{sv}", metadata(next));
    }

    if (next.remoteVolume !== previous.remoteVolume) {
      changed.Volume = new Variant("d", next.remoteVolume);
    }

    const hadTrack = wasAvailable && previous.trackId !== null;
    const hasTrack = available && next.trackId !== null;

    if (hadTrack !== hasTrack) {
      changed.CanGoNext = new Variant("b", hasTrack);
      changed.CanGoPrevious = new Variant("b", hasTrack);
      changed.CanPlay = new Variant("b", hasTrack);
      changed.CanPause = new Variant("b", hasTrack);
    }

    emitChanged(changed);

    if (
      next.trackId !== null &&
      next.trackId === previous.trackId &&
      next.positionMs !== previous.positionMs &&
      Math.abs(next.positionMs - previousPosition) > 1_500
    ) {
      emitSeeked(next.positionMs);
    }
  });

  const methodCall = (
    _connection: Gio.DBusConnection,
    _sender: string,
    _path: string,
    interfaceName: string,
    method: string,
    _parameters: Variant,
    invocation: Gio.DBusMethodInvocation,
  ): void => {
    if (!(invocation instanceof Gio.DBusMethodInvocation)) {
      throw new TypeError("Expected a D-Bus method invocation");
    }

    try {
      if (interfaceName === ROOT_INTERFACE) {
        if (method === "Raise" || method === "Quit") {
          invocation.returnDbusError(
            "org.freedesktop.DBus.Error.NotSupported",
            `${method} is not supported.`,
          );
          return;
        }
      }

      if (interfaceName === PLAYER_INTERFACE) {
        switch (method) {
          case "Play":
            if (canControlTrack() && state.status !== "playing") {
              receiver.play();
            }
            break;

          case "Pause":
            if (canControlTrack() && state.status === "playing") {
              receiver.pause();
            }
            break;

          case "PlayPause":
            if (canControlTrack()) {
              if (state.status === "playing") {
                receiver.pause();
              } else {
                receiver.play();
              }
            }
            break;

          case "Next":
            if (canControlTrack()) receiver.next();
            break;

          case "Previous":
            if (canControlTrack()) receiver.previous();
            break;

          case "Seek":
          case "SetPosition":
            break;

          case "Stop":
          case "OpenUri":
            invocation.returnDbusError(
              "org.freedesktop.DBus.Error.NotSupported",
              `${method} is not supported.`,
            );
            return;

          default:
            invocation.returnDbusError(
              "org.freedesktop.DBus.Error.UnknownMethod",
              `Unknown method: ${method}`,
            );
            return;
        }

        invocation.returnValue(null);
        return;
      }

      invocation.returnDbusError(
        "org.freedesktop.DBus.Error.UnknownMethod",
        `Unknown method: ${method}`,
      );
    } catch (error) {
      invocation.returnDbusError(
        "org.freedesktop.DBus.Error.Failed",
        error instanceof Error ? error.message : String(error),
      );
    }
  };

  const getProperty = (
    _connection: Gio.DBusConnection,
    _sender: string,
    _path: string,
    interfaceName: string,
    property: string,
  ): Variant | null => {
    if (interfaceName === ROOT_INTERFACE) {
      switch (property) {
        case "CanQuit":
        case "CanRaise":
        case "HasTrackList":
          return new Variant("b", false);
        case "Identity":
          return new Variant("s", "LibreConnect");
        case "SupportedUriSchemes":
        case "SupportedMimeTypes":
          return new Variant("as", []);
        default:
          return null;
      }
    }

    if (interfaceName === PLAYER_INTERFACE) {
      switch (property) {
        case "PlaybackStatus":
          return new Variant("s", playbackStatus(state));
        case "Rate":
        case "MinimumRate":
        case "MaximumRate":
          return new Variant("d", 1);
        case "Metadata":
          return new Variant("a{sv}", metadata(state));
        case "Volume":
          return new Variant("d", state.remoteVolume);
        case "Position":
          return new Variant("x", positionUs(state, currentPositionMs()));
        case "CanGoNext":
        case "CanGoPrevious":
        case "CanPlay":
        case "CanPause":
          return new Variant("b", canControlTrack());
        case "CanSeek":
          return new Variant("b", false);
        case "CanControl":
          return new Variant("b", true);
        default:
          return null;
      }
    }

    return null;
  };

  const setProperty = (
    _connection: Gio.DBusConnection,
    _sender: string,
    _path: string,
    interfaceName: string,
    property: string,
    value: Variant,
  ): boolean => {
    if (interfaceName !== PLAYER_INTERFACE) return false;

    if (property === "Rate") {
      return value.getDouble() === 1;
    }

    return false;
  };

  const ownerId = Gio.busOwnName(
    Gio.BusType.SESSION,
    BUS_NAME,
    Gio.BusNameOwnerFlags.NONE,
    (bus: Gio.DBusConnection) => {
      if (disposed) return;

      connection = bus;

      try {
        rootRegistration = bus.registerObjectWithClosures2(
          OBJECT_PATH,
          rootInfo,
          methodCall,
          getProperty,
          null,
        );

        playerRegistration = bus.registerObjectWithClosures2(
          OBJECT_PATH,
          playerInfo,
          methodCall,
          getProperty,
          setProperty,
        );
      } catch (error) {
        console.error("[mpris] Could not export interfaces:", error);

        if (rootRegistration) bus.unregisterObject(rootRegistration);
        if (playerRegistration) bus.unregisterObject(playerRegistration);

        rootRegistration = 0;
        playerRegistration = 0;
        connection = null;
      }
    },
    (_bus: Gio.DBusConnection, name: string) => {
      console.log(`[mpris] Acquired ${name}`);
    },
    (_bus: Gio.DBusConnection | null, name: string) => {
      if (!disposed) {
        console.warn(`[mpris] Lost or could not acquire ${name}`);
      }
    },
  );

  return () => {
    disposed = true;
    unsubscribe();

    if (connection) {
      if (playerRegistration) {
        connection.unregisterObject(playerRegistration);
      }

      if (rootRegistration) {
        connection.unregisterObject(rootRegistration);
      }
    }

    playerRegistration = 0;
    rootRegistration = 0;
    connection = null;

    Gio.busUnownName(ownerId);
  };
}
