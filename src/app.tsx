import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";

import {
  AdwApplication,
  AdwApplicationWindow,
  AdwHeaderBar,
  AdwToolbarView,
} from "@gtkx/jsx/adw";

import {
  GtkBox,
  GtkButton,
  GtkLabel,
  GtkProgressBar,
  GtkImage,
} from "@gtkx/jsx/gtk";

import { quit } from "@gtkx/react";
import { useEffect, useState } from "react";

import {
  ReceiverService,
  type ReceiverState,
} from "./receiver/receiver-service.js";
import { Artwork } from "./artwork.js";
import { SongControls } from "./song-controls.js";
import { MarqueeLabel } from "./marquee-label.js";

const receiver = new ReceiverService();

function formatTime(ms: number): string {
  const totalSeconds = Math.floor(Math.max(0, ms) / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

const MainWindow = () => {
  const [state, setState] = useState<ReceiverState>(receiver.getState());

  useEffect(() => {
    return receiver.subscribe(setState);
  }, []);

  useEffect(() => {
    void receiver.start();
    return () => receiver.stop();
  }, []);

  const canControl =
    state.status === "ready" ||
    state.status === "loading" ||
    state.status === "playing" ||
    state.status === "paused" ||
    state.status === "stopped";

  const isPlaying = state.status === "playing";

  const progress =
    state.durationMs != null && state.durationMs > 0
      ? Math.max(0, Math.min(1, state.positionMs / state.durationMs))
      : 0;

  return (
    <AdwApplicationWindow
      title="SimpleSpot"
      defaultWidth={460}
      defaultHeight={380}
      onCloseRequest={() => {
        receiver.stop();
        quit();
      }}
    >
      <AdwToolbarView
        top={
          <AdwHeaderBar
            end={
              <GtkBox
                spacing={8}
                valign={Gtk.Align.CENTER}
                halign={Gtk.Align.CENTER}
              >
                <GtkImage
                  valign={Gtk.Align.CENTER}
                  iconName={
                    state.remoteVolume <= 0
                      ? "audio-volume-muted-symbolic"
                      : state.remoteVolume <= 0.25
                        ? "audio-volume-low-symbolic"
                        : state.remoteVolume <= 0.75
                          ? "audio-volume-medium-symbolic"
                          : "audio-volume-high-symbolic"
                  }
                />
                <GtkProgressBar
                  style={{
                    "& trough": {
                      minWidth: "64px",
                    },
                  }}
                  valign={Gtk.Align.CENTER}
                  halign={Gtk.Align.CENTER}
                  fraction={state.remoteVolume}
                />
              </GtkBox>
            }
          />
        }
      >
        <GtkBox
          orientation={Gtk.Orientation.VERTICAL}
          spacing={16}
          marginTop={30}
          marginBottom={30}
          marginStart={30}
          marginEnd={30}
          valign={Gtk.Align.CENTER}
          halign={Gtk.Align.CENTER}
          hexpand={true}
        >
          <GtkBox halign={Gtk.Align.CENTER} marginBottom={16}>
            <Artwork
              paused={!isPlaying}
              url={state.coverUrl}
              album={state.album}
            />
          </GtkBox>

          <MarqueeLabel
            text={state.title || "Ready for Spotify"}
            cssClasses={["title-1"]}
          />

          {state.artist ? (
            <GtkLabel
              label={state.artist}
              cssClasses={["title-3"]}
              ellipsize={Pango.EllipsizeMode.END}
            />
          ) : null}

          {state.album ? (
            <GtkLabel
              label={state.album}
              cssClasses={["dim-label"]}
              ellipsize={Pango.EllipsizeMode.END}
            />
          ) : null}

          {state.error ? (
            <GtkLabel wrap>{`Error: ${state.error}`}</GtkLabel>
          ) : null}

          <SongControls
            sensitive={canControl}
            paused={!isPlaying}
            onPause={() => (isPlaying ? receiver.pause() : receiver.play())}
            onNext={() => receiver.next()}
            onPrev={() => receiver.previous()}
          />

          <GtkBox orientation={Gtk.Orientation.VERTICAL} spacing={6} hexpand>
            <GtkProgressBar fraction={progress} hexpand />

            <GtkBox orientation={Gtk.Orientation.HORIZONTAL} hexpand>
              <GtkLabel
                label={formatTime(state.positionMs)}
                xalign={0}
                hexpand
              />

              <GtkLabel
                label={
                  state.durationMs == null
                    ? "--:--"
                    : formatTime(state.durationMs)
                }
                xalign={1}
              />
            </GtkBox>
          </GtkBox>
        </GtkBox>
      </AdwToolbarView>
    </AdwApplicationWindow>
  );
};

export const App = () => (
  <AdwApplication>
    <MainWindow />
  </AdwApplication>
);

export default App;
