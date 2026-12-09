import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as Gdk from "@gtkx/gi/gdk";
import * as GdkPixbuf from "@gtkx/gi/gdkpixbuf";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkLabel, GtkPicture } from "@gtkx/jsx/gtk";
import { useEffect, useState } from "react";

import { animated, useReducedMotion, useSpring } from "@gtkx/animated";

const AnimatedPicture = animated(GtkPicture);

const ARTWORK_SIZE = 180;
const MAX_ARTWORK_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;

type LoadedArtwork = {
  url: string;
  texture: Gdk.Texture;
};

async function readBoundedBody(response: Response): Promise<Uint8Array> {
  const lengthHeader = response.headers.get("content-length");
  if (lengthHeader !== null) {
    const length = Number(lengthHeader);
    if (Number.isFinite(length) && length > MAX_ARTWORK_BYTES) {
      await response.body?.cancel();
      throw new Error("Artwork exceeds the download size limit.");
    }
  }

  if (!response.body) {
    throw new Error("Artwork response has no body.");
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      total += value.byteLength;
      if (total > MAX_ARTWORK_BYTES) {
        await reader.cancel();
        throw new Error("Artwork exceeds the download size limit.");
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (total === 0) {
    throw new Error("Artwork response was empty.");
  }

  const bytes = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return bytes;
}

async function fetchArtwork(
  url: string,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const parsed = new URL(url);

  if (parsed.protocol !== "https:") {
    throw new Error("Artwork URL must use HTTPS.");
  }

  const response = await fetch(parsed, {
    signal,
    // Avoid following a redirect to an unexpected destination.
    redirect: "error",
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Artwork request failed: HTTP ${response.status}.`);
  }

  return readBoundedBody(response);
}

async function decodeArtwork(
  bytes: Uint8Array,
  cancellable: Gio.Cancellable,
): Promise<Gdk.Texture> {
  const directory = await mkdtemp(join(tmpdir(), "libreconnect-artwork-"));
  const filename = join(directory, "cover");

  try {
    await writeFile(filename, bytes);

    const stream = await Gio.File.newForPath(filename).readAsync(
      0,
      cancellable,
    );

    try {
      const pixbuf = await GdkPixbuf.Pixbuf.newFromStreamAtScaleAsync(
        stream,
        ARTWORK_SIZE,
        ARTWORK_SIZE,
        true,
        cancellable,
      );

      if (pixbuf === null) {
        throw new Error("Could not decode artwork.");
      }

      return Gdk.MemoryTexture.new(
        pixbuf.getWidth(),
        pixbuf.getHeight(),
        pixbuf.getHasAlpha()
          ? Gdk.MemoryFormat.R8G8B8A8
          : Gdk.MemoryFormat.R8G8B8,
        pixbuf.readPixelBytes(),
        pixbuf.getRowstride(),
      );
    } finally {
      // Close even if decoding was cancelled.
      stream.close(null);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function useArtwork(url: string | null): Gdk.Texture | null {
  const [loaded, setLoaded] = useState<LoadedArtwork | null>(null);

  useEffect(() => {
    setLoaded(null);

    if (!url) return;

    const controller = new AbortController();
    const cancellable = new Gio.Cancellable();
    let active = true;

    const timeout = setTimeout(() => {
      controller.abort();
      cancellable.cancel();
    }, FETCH_TIMEOUT_MS);

    void (async () => {
      try {
        const bytes = await fetchArtwork(url, controller.signal);

        if (!active || controller.signal.aborted) return;

        const texture = await decodeArtwork(bytes, cancellable);

        if (active && !controller.signal.aborted) {
          setLoaded({ url, texture });
        }
      } catch (error) {
        if (active) {
          console.warn("[artwork] Could not load cover:", error);
        }
      } finally {
        clearTimeout(timeout);
      }
    })();

    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
      cancellable.cancel();
    };
  }, [url]);

  return loaded?.url === url ? loaded.texture : null;
}

export function Artwork({
  paused,
  url,
  album,
}: {
  paused: boolean;
  url: string | null;
  album: string;
}) {
  const texture = useArtwork(url);
  const reducedMotion = useReducedMotion();

  const { scale, brightness, glow } = useSpring({
    scale: paused ? 0.88 : 1,
    brightness: paused ? 0.5 : 1,
    glow: paused ? 0 : 1,
    config: {
      tension: 240,
      friction: 28,
      clamp: true,
    },
    immediate: reducedMotion === true,
  });

  return (
    <GtkBox
      widthRequest={ARTWORK_SIZE}
      heightRequest={ARTWORK_SIZE}
      halign={Gtk.Align.CENTER}
      valign={Gtk.Align.CENTER}
    >
      {texture ? (
        <AnimatedPicture
          paintable={texture}
          widthRequest={ARTWORK_SIZE}
          heightRequest={ARTWORK_SIZE}
          canShrink={true}
          contentFit={Gtk.ContentFit.CONTAIN}
          alternativeText={album ? `Artwork for ${album}` : "Album artwork"}
          style={{
            borderRadius: "16px",
            boxShadow: glow.to(
              (value) =>
                "inset 0 0 0 1px rgba(255, 255, 255, 0.08), " +
                "0 2px 6px rgba(0, 0, 0, 0.18), " +
                "0 12px 28px rgba(0, 0, 0, 0.22), " +
                `0 0 24px 4px alpha(var(--accent-bg-color), ${value * 0.35}), ` +
                `0 0 48px 8px alpha(var(--accent-bg-color), ${value * 0.18})`,
            ),
            transform: scale.to((value) => `scale(${value})`),
            filter: brightness.to((value) => `brightness(${value})`),
          }}
        />
      ) : (
        <GtkLabel
          label="No artwork"
          cssClasses={["dim-label"]}
          hexpand={true}
          vexpand={true}
        />
      )}
    </GtkBox>
  );
}
