import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";

import { GtkBox, GtkLabel, GtkProgressBar } from "@gtkx/jsx/gtk";

import { t } from "@gtkx/i18n";

import { Artwork } from "./artwork.js";
import { MarqueeLabel } from "./marquee-label.js";
import { SongControls } from "./song-controls.js";
import { ReceiverService, ReceiverState } from "./receiver/receiver-service.js";

function formatTime(ms: number): string {
  const totalSeconds = Math.floor(Math.max(0, ms) / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function Player({
  state,
  receiver,
}: {
  state: ReceiverState;
  receiver: ReceiverService;
}) {
  const isPlaying = state.status === "playing";
  const canControl =
    state.status === "ready" ||
    state.status === "loading" ||
    state.status === "playing" ||
    state.status === "paused" ||
    state.status === "stopped";

  const progress =
    state.durationMs != null && state.durationMs > 0
      ? Math.max(0, Math.min(1, state.positionMs / state.durationMs))
      : 0;

  return (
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
        <Artwork paused={!isPlaying} url={state.coverUrl} album={state.album} />
      </GtkBox>

      <GtkBox orientation={Gtk.Orientation.VERTICAL} spacing={8}>
        <MarqueeLabel
          text={state.title || t("Song title not available.")}
          cssClasses={["title-1"]}
        />

        <GtkLabel
          label={state.artist || t("Artist not available.")}
          cssClasses={["title-3"]}
          ellipsize={Pango.EllipsizeMode.END}
        />

        <GtkLabel
          label={state.album || t("Album not available.")}
          cssClasses={["dim-label"]}
          ellipsize={Pango.EllipsizeMode.END}
        />
      </GtkBox>

      {state.error ? (
        <GtkLabel label={t("Error: " + state.error)} wrap={true} />
      ) : null}

      <GtkBox orientation={Gtk.Orientation.VERTICAL} spacing={6} hexpand>
        <GtkProgressBar fraction={progress} hexpand />

        <GtkBox orientation={Gtk.Orientation.HORIZONTAL} hexpand>
          <GtkLabel label={formatTime(state.positionMs)} xalign={0} hexpand />

          <GtkLabel
            label={
              state.durationMs == null ? "--:--" : formatTime(state.durationMs)
            }
            xalign={1}
          />
        </GtkBox>
      </GtkBox>
      <SongControls
        sensitive={canControl}
        paused={!isPlaying}
        onPause={() => (isPlaying ? receiver.pause() : receiver.play())}
        onNext={() => receiver.next()}
        onPrev={() => receiver.previous()}
      />
    </GtkBox>
  );
}
