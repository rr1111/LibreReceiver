import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import { GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { useReducedMotion } from "@gtkx/animated";
import { useEffect, useState } from "react";

const SPEED = 30;
const END_PAUSE = 1.5;

export function MarqueeLabel({
  text,
  cssClasses,
}: {
  text: string;
  cssClasses?: string[];
}) {
  const [scroller, setScroller] = useState<Gtk.ScrolledWindow | null>(null);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (!scroller) return;

    const adjustment = scroller.getHadjustment();
    adjustment.setValue(adjustment.getLower());

    if (reducedMotion) return;

    let previousTime: number | null = null;
    let direction = 1;
    let pauseRemaining = END_PAUSE;

    const tickId = scroller.addTickCallback((_widget, clock) => {
      const now = Number(clock.getFrameTime()) / 1_000_000;
      const delta =
        previousTime === null ? 0 : Math.min(now - previousTime, 0.1);
      previousTime = now;

      const start = adjustment.getLower();
      const end = Math.max(
        start,
        adjustment.getUpper() - adjustment.getPageSize(),
      );

      if (end - start < 1) {
        adjustment.setValue(start);
        direction = 1;
        pauseRemaining = END_PAUSE;
        return true;
      }

      if (pauseRemaining > 0) {
        pauseRemaining = Math.max(0, pauseRemaining - delta);
        return true;
      }

      const next = adjustment.getValue() + direction * SPEED * delta;

      if (next >= end) {
        adjustment.setValue(end);
        direction = -1;
        pauseRemaining = END_PAUSE;
      } else if (next <= start) {
        adjustment.setValue(start);
        direction = 1;
        pauseRemaining = END_PAUSE;
      } else {
        adjustment.setValue(next);
      }

      return true;
    });

    return () => {
      scroller.removeTickCallback(tickId);
      adjustment.setValue(adjustment.getLower());
    };
  }, [scroller, text, reducedMotion]);

  return (
    <GtkScrolledWindow
      ref={setScroller}
      hscrollbarPolicy={Gtk.PolicyType.EXTERNAL}
      vscrollbarPolicy={Gtk.PolicyType.NEVER}
      propagateNaturalWidth={false}
      propagateNaturalHeight={true}
      hexpand
      tooltipText={text}
    >
      <GtkLabel
        cssClasses={cssClasses}
        label={text}
        singleLineMode
        xalign={0.5}
        ellipsize={
          reducedMotion ? Pango.EllipsizeMode.END : Pango.EllipsizeMode.NONE
        }
      />
    </GtkScrolledWindow>
  );
}
