import { AdwAboutDialog } from "@gtkx/jsx/adw";
import * as Adw from "@gtkx/gi/adw";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { useTranslation } from "@gtkx/i18n";

interface Props {
  onClose: () => void;
}

const safe = (value: unknown) => {
  try {
    return String(value ?? "unknown");
  } catch {
    return "unknown";
  }
};

const version = (namespace: {
  getMajorVersion?: () => number;
  getMinorVersion?: () => number;
  getMicroVersion?: () => number;
}) =>
  [
    namespace.getMajorVersion?.(),
    namespace.getMinorVersion?.(),
    namespace.getMicroVersion?.(),
  ]
    .filter((value) => value !== undefined)
    .join(".") || "unknown";

export const getDebugInfo = (): string => {
  const osName = GLib.getOsInfo?.("NAME") ?? process.platform;
  const osVersion = GLib.getOsInfo?.("VERSION") ?? process.platform;

  const debugInfo = {
    app: {
      name: "LibreConnect",
      version: "0.0.1",
    },
    runtime: {
      node: safe(process.version),
      architecture: safe(process.arch),
    },
    system: {
      os: safe(osName),
      osVersion: safe(osVersion),
      desktop: safe(GLib.getenv("XDG_CURRENT_DESKTOP")),
      sessionType: safe(GLib.getenv("XDG_SESSION_TYPE")),
    },
    libs: {
      gtk: version(Gtk),
      libadwaita: version(Adw),
    },
    env: {
      locale: safe(GLib.getLanguageNames?.()[0]),
      timezone: safe(GLib.TimeZone.newLocal().getIdentifier()),
    },
  };

  return JSON.stringify(debugInfo, null, 2);
};

export const AboutDialog = ({ onClose }: Props) => {
  const { t } = useTranslation();

  return (
    <AdwAboutDialog
      applicationName="LibreConnect"
      applicationIcon="network-wireless-connected-symbolic"
      version="0.0.1"
      releaseNotes={`<p><em>${t("Initial Release of LibreConnect.")}</em></p>`}
      developerName="rr1111"
      website="https://github.com/rr1111/libreconnect"
      issueUrl={"https://github.com/rr1111/libreconnect/issues"}
      copyright="© 2026 rr1111"
      licenseType={Gtk.License.AGPL_3_0}
      debugInfoFilename={"libreconnect-debug.json"}
      debugInfo={getDebugInfo()}
      onClosed={onClose}
    />
  );
};
