"use client";

import { ParentSize } from "@visx/responsive";
import { cn } from "@/lib/utils";
import { ChartLoadingLabel } from "./chart-loading-label";
import { RadialLoadingRings } from "./radial-loading-rings";

/** Default edge padding (mirrors PieChart `hoverOffset`). */
const DEFAULT_PADDING = 10;
/** Fallback donut hole as a fraction of size when `innerRadius` is omitted. */
const DEFAULT_INNER_RADIUS_RATIO = 0.32;

export interface PieChartLoadingProps {
  /** Chart size in pixels. If omitted, fills the parent as a square. */
  size?: number;
  /** Inner radius (donut hole) in pixels. Defaults to ~0.32 × size. */
  innerRadius?: number;
  /** Edge padding in pixels (matches PieChart `hoverOffset`). Default: 10 */
  padding?: number;
  /** Faint ring track color. */
  track?: string;
  /** Centered shimmer label text. Default: "Loading" */
  label?: string;
  /** Additional class name for the container */
  className?: string;
}

function PieLoadingDonut({
  size,
  innerRadius,
  padding,
  track,
}: {
  size: number;
  innerRadius?: number;
  padding: number;
  track?: string;
}) {
  const outerRadius = size / 2 - padding;
  const inner = innerRadius ?? size * DEFAULT_INNER_RADIUS_RATIO;
  const strokeWidth = Math.max(2, outerRadius - inner);

  if (outerRadius <= 0) {
    return null;
  }

  return (
    <RadialLoadingRings
      baseInnerRadius={inner}
      ringCount={1}
      size={size}
      strokeWidth={strokeWidth}
      track={track}
    />
  );
}

export function PieChartLoading({
  size: fixedSize,
  innerRadius,
  padding = DEFAULT_PADDING,
  track,
  label = "Loading",
  className = "",
}: PieChartLoadingProps) {
  if (fixedSize) {
    return (
      <div
        className={cn("relative flex items-center justify-center", className)}
        style={{ width: fixedSize, height: fixedSize }}
      >
        <PieLoadingDonut
          innerRadius={innerRadius}
          padding={padding}
          size={fixedSize}
          track={track}
        />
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
            <PieLoadingDonut
              innerRadius={innerRadius}
              padding={padding}
              size={size}
              track={track}
            />
          ) : null;
        }}
      </ParentSize>
      <ChartLoadingLabel text={label} />
    </div>
  );
}

PieChartLoading.displayName = "PieChartLoading";

export default PieChartLoading;
