"use client";

import { useMemo } from "react";

const DEFAULT_LOADING_TRACK =
  "color-mix(in oklch, var(--foreground) 11%, transparent)";

export interface RadialLoadingRingsProps {
  /** SVG width/height in pixels. */
  size: number;
  /** Thickness of each ring band (px). */
  strokeWidth: number;
  /** Inner radius of the innermost ring (px). */
  baseInnerRadius: number;
  /** Gap between concentric rings (px). Default: 6 */
  ringGap?: number;
  /** Number of concentric rings. Default: 1 (donut) */
  ringCount?: number;
  /** Faint ring track color. */
  track?: string;
}

/** Static faint concentric ring skeleton (donut placeholder). No animation. */
export function RadialLoadingRings({
  size,
  strokeWidth,
  baseInnerRadius,
  ringGap = 6,
  ringCount = 1,
  track = DEFAULT_LOADING_TRACK,
}: RadialLoadingRingsProps) {
  const center = size / 2;

  const radii = useMemo(
    () =>
      Array.from(
        { length: ringCount },
        (_, index) =>
          baseInnerRadius + strokeWidth / 2 + index * (strokeWidth + ringGap)
      ),
    [baseInnerRadius, ringCount, ringGap, strokeWidth]
  );

  return (
    <svg aria-hidden="true" height={size} width={size}>
      {radii.map((radius) => (
        <circle
          cx={center}
          cy={center}
          fill="none"
          key={radius}
          r={radius}
          stroke={track}
          strokeWidth={strokeWidth}
        />
      ))}
    </svg>
  );
}

RadialLoadingRings.displayName = "RadialLoadingRings";

export default RadialLoadingRings;
