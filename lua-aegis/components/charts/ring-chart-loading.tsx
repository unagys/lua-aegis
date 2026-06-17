"use client";

import { ParentSize } from "@visx/responsive";
import { cn } from "@/lib/utils";
import { ChartLoadingLabel } from "./chart-loading-label";
import { RadialLoadingRings } from "./radial-loading-rings";

/** Edge padding in pixels (mirrors RingChart). */
const DEFAULT_PADDING = 8;

export interface RingChartLoadingProps {
  /** Chart size in pixels. If omitted, fills the parent as a square. */
  size?: number;
  /** Number of concentric rings. Default: 3 */
  ringCount?: number;
  /** Stroke width of each ring. Default: 12 */
  strokeWidth?: number;
  /** Gap between rings. Default: 6 */
  ringGap?: number;
  /** Inner radius of the innermost ring. Default: 60 */
  baseInnerRadius?: number;
  /** Faint ring track color. */
  track?: string;
  /** Centered shimmer label text. Default: "Loading" */
  label?: string;
  /** Additional class name for the container */
  className?: string;
}

function RingLoadingStack({
  size,
  ringCount,
  strokeWidth,
  ringGap,
  baseInnerRadius,
  track,
}: {
  size: number;
  ringCount: number;
  strokeWidth: number;
  ringGap: number;
  baseInnerRadius: number;
  track?: string;
}) {
  const availableRadius = size / 2 - DEFAULT_PADDING;
  // - design radius at 1:1 scale, then shrink to fit the available space - \\
  const designOuterRadius =
    baseInnerRadius + (ringCount - 1) * (strokeWidth + ringGap) + strokeWidth;
  const scale = Math.min(1, availableRadius / designOuterRadius);

  if (availableRadius <= 0) {
    return null;
  }

  return (
    <RadialLoadingRings
      baseInnerRadius={baseInnerRadius * scale}
      ringCount={ringCount}
      ringGap={ringGap * scale}
      size={size}
      strokeWidth={strokeWidth * scale}
      track={track}
    />
  );
}

export function RingChartLoading({
  size: fixedSize,
  ringCount = 3,
  strokeWidth = 12,
  ringGap = 6,
  baseInnerRadius = 60,
  track,
  label = "Loading",
  className = "",
}: RingChartLoadingProps) {
  const stackProps = {
    baseInnerRadius,
    ringCount,
    ringGap,
    strokeWidth,
    track,
  };

  if (fixedSize) {
    return (
      <div
        className={cn("relative flex items-center justify-center", className)}
        style={{ width: fixedSize, height: fixedSize }}
      >
        <RingLoadingStack {...stackProps} size={fixedSize} />
        <ChartLoadingLabel text={label} />
      </div>
    );
  }

  return (
    <div className={cn("relative aspect-square w-full", className)}>
      <ParentSize debounceTime={10}>
        {({ width, height }) => {
          const size = Math.min(width, height);
          return size > 0 ? (
            <RingLoadingStack {...stackProps} size={size} />
          ) : null;
        }}
      </ParentSize>
      <ChartLoadingLabel text={label} />
    </div>
  );
}

RingChartLoading.displayName = "RingChartLoading";

export default RingChartLoading;
