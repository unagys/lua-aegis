"use client";

import { MagniferZoomIn, MagniferZoomOut, Restart } from "@solar-icons/react";
import { cn } from "@/lib/utils";
import { useChoroplethZoom } from "./choropleth-context";

/** Multiplier applied per zoom-in click (inverse for zoom-out). */
const ZOOM_STEP = 1.4;

export interface ChoroplethZoomControlsProps {
  /** Corner placement. Default: bottom-right. */
  position?: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  /** Hide the reset button. Default: false. */
  hideReset?: boolean;
  /** Additional class name for the control group. */
  className?: string;
}

const POSITION_CLASS: Record<
  NonNullable<ChoroplethZoomControlsProps["position"]>,
  string
> = {
  "top-left": "top-3 left-3",
  "top-right": "top-3 right-3",
  "bottom-left": "bottom-3 left-3",
  "bottom-right": "bottom-3 right-3",
};

const BUTTON_CLASS =
  "flex h-8 w-8 items-center justify-center text-foreground/55 transition-colors hover:bg-foreground/5 hover:text-foreground active:bg-foreground/10";

// Overlay (non-SVG) child: ChoroplethChart routes it into the HTML layer that
// sits inside the zoom context, so the buttons drive the same zoom instance the
// wheel/drag handlers use. Renders nothing when zoom is disabled.
export function ChoroplethZoomControls({
  position = "bottom-right",
  hideReset = false,
  className = "",
}: ChoroplethZoomControlsProps) {
  const { zoom } = useChoroplethZoom();

  if (!zoom) {
    return null;
  }

  // scale() with no point zooms toward the canvas center; visx clamps to the
  // chart's scaleXMin/scaleXMax so over-zoom is a no-op.
  const zoomIn = () => zoom.scale({ scaleX: ZOOM_STEP, scaleY: ZOOM_STEP });
  const zoomOut = () =>
    zoom.scale({ scaleX: 1 / ZOOM_STEP, scaleY: 1 / ZOOM_STEP });

  return (
    <div
      className={cn(
        "absolute z-10 flex flex-col overflow-hidden rounded-lg border border-foreground/10 bg-background/70 shadow-lg backdrop-blur-md",
        POSITION_CLASS[position],
        className
      )}
    >
      <button
        aria-label="Zoom in"
        className={BUTTON_CLASS}
        onClick={zoomIn}
        type="button"
      >
        <MagniferZoomIn color="currentColor" size={16} />
      </button>
      <div className="h-px bg-foreground/10" />
      <button
        aria-label="Zoom out"
        className={BUTTON_CLASS}
        onClick={zoomOut}
        type="button"
      >
        <MagniferZoomOut color="currentColor" size={16} />
      </button>
      {hideReset ? null : (
        <>
          <div className="h-px bg-foreground/10" />
          <button
            aria-label="Reset zoom"
            className={BUTTON_CLASS}
            onClick={() => zoom.reset()}
            type="button"
          >
            <Restart color="currentColor" size={15} />
          </button>
        </>
      )}
    </div>
  );
}

ChoroplethZoomControls.displayName = "ChoroplethZoomControls";

export default ChoroplethZoomControls;
