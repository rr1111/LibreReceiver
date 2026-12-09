import * as Gtk from "@gtkx/gi/gtk";

import {
  GtkBox,
  GtkButton,
  GtkImage,
  GtkStack,
  GtkStackPage,
} from "@gtkx/jsx/gtk";
import { t } from "@gtkx/i18n";

export function SongControls({
  sensitive,
  paused,
  onPause,
  onNext,
  onPrev,
}: {
  sensitive: boolean;
  paused: boolean;
  onPause: () => void;
  onNext: () => void;
  onPrev: () => void;
}) {
  return (
    <GtkBox sensitive={sensitive} spacing={12}>
      <GtkButton
        hexpand={true}
        cssClasses={["pill"]}
        iconName={"media-skip-backward-symbolic"}
        tooltipText={t("Previous")}
        onClicked={onPrev}
      />
      <GtkButton
        widthRequest={128}
        hexpand={true}
        cssClasses={["pill", "accent"]}
        tooltipText={paused ? t("Play") : t("Pause")}
        onClicked={onPause}
      >
        <GtkStack
          transitionType={Gtk.StackTransitionType.CROSSFADE}
          transitionDuration={250}
          visibleChildName={paused ? "play" : "pause"}
        >
          <GtkStackPage name={"play"}>
            <GtkImage iconName={"media-playback-start-symbolic"} />
          </GtkStackPage>
          <GtkStackPage name={"pause"}>
            <GtkImage iconName={"media-playback-pause-symbolic"} />
          </GtkStackPage>
        </GtkStack>
      </GtkButton>
      <GtkButton
        hexpand={true}
        cssClasses={["pill"]}
        iconName={"media-skip-forward-symbolic"}
        tooltipText={t("Skip")}
        onClicked={onNext}
      />
    </GtkBox>
  );
}
