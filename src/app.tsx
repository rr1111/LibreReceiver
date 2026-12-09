import * as Gtk from "@gtkx/gi/gtk";

import {
  AdwApplication,
  AdwApplicationWindow,
  AdwHeaderBar,
  AdwToolbarView,
  AdwStatusPage,
} from "@gtkx/jsx/adw";

import {
  GtkBox,
  GtkButton,
  GtkProgressBar,
  GtkImage,
  GtkStack,
  GtkStackPage,
} from "@gtkx/jsx/gtk";

import { quit } from "@gtkx/react";
import { t } from "@gtkx/i18n";
import { useEffect, useState } from "react";

import {
  ReceiverService,
  type ReceiverState,
} from "./receiver/receiver-service.js";
import { Player } from "./player.js";
import { AboutDialog } from "./about-dialog.js";
import { startMpris } from "./audio/mpris-service.js";

const receiver = new ReceiverService();

const MainWindow = () => {
  const [state, setState] = useState<ReceiverState>(receiver.getState());
  const [showAbout, setShowAbout] = useState(false);

  useEffect(() => {
    return receiver.subscribe(setState);
  }, []);

  useEffect(() => {
    void receiver.start();
    return () => {
      void receiver.stop();
    };
  }, []);

  useEffect(() => {
    return startMpris(receiver);
  }, []);

  return (
    <AdwApplicationWindow
      title="LibreConnect"
      defaultWidth={400}
      defaultHeight={380}
      onCloseRequest={() => {
        void receiver.stop().finally(() => process.exit(0));
        quit();
        return true;
      }}
    >
      <AdwToolbarView
        top={
          <AdwHeaderBar
            start={
              <GtkButton
                iconName={"help-about-symbolic"}
                onClicked={() => setShowAbout(true)}
              />
            }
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
        {showAbout ? <AboutDialog onClose={() => setShowAbout(false)} /> : null}
        <GtkStack
          visibleChildName={
            state.status === "waiting" || state.status === "stopped"
              ? "waiting"
              : "player"
          }
          transitionType={Gtk.StackTransitionType.CROSSFADE}
          transitionDuration={250}
          marginTop={16}
        >
          <GtkStackPage name="waiting">
            <AdwStatusPage
              title={t("Waiting for connection")}
              description={t("Connect to: ") + state.deviceName}
              iconName={"network-wireless-connected-symbolic"}
            />
          </GtkStackPage>
          <GtkStackPage name="player">
            <Player state={state} receiver={receiver} />
          </GtkStackPage>
        </GtkStack>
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
