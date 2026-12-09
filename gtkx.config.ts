import { defineConfig } from "@gtkx/config";

export default defineConfig({
  libraries: ["Gst-1.0", "GstApp-1.0"],
  agents: {
    rules: false,
    reference: false,
  },
  applicationId: "eu.rr1111.libreconnect",
  applicationIcon: "data/icons",
  deploy: {
    name: "LibreConnect",
    summary: "A Linux application built with GTKX",
    description: [
      "LibreConnect is built with GTKX. Replace this paragraph with a description of what your application does.",
    ],
    categories: ["Utility"],
    extraFiles: {
      "lib/libreconnect/librespot_addon.node":
        "vendor/librespot/librespot_addon.node",
    },
    flatpak: {
      finishArgs: [
        "--filesystem=xdg-run/pipewire-0",
        "--share=network",
        "--socket=pulseaudio",
        "--env=LOX_LIBRESPOT_ADDON_PATH=/app/lib/libreconnect/librespot_addon.node",
      ],
    },
  },
});
