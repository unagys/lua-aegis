"use client";

import { ParentSize } from "@visx/responsive";
import { scaleBand } from "@visx/scale";
import { useMemo } from "react";
import { cn } from "@/lib/utils";
import type { BarOrientation } from "./bar-chart";
import type { Margin } from "./chart-context";
import { ChartLoadingLabel } from "./chart-loading-label";

const DEFAULT_LOADING_BAR_FILL =
  "color-mix(in oklch, var(--foreground) 12%, transparent)";
const DEFAULT_LOADING_GRID_STROKE =
  "color-mix(in oklch, var(--chart-grid) 50%, transparent)";

const DEFAULT_MARGIN: Margin = { top: 16, right: 16, bottom: 28, left: 16 };
const DEFAULT_GRID_LINES = 4;
const MAX_CORNER_RADIUS = 8;

/** Deterministic, varied skeleton bar fractions (0–1) — stable across renders. */
function skeletonBarFractions(count: number): number[] {
  return Array.from({ length: count }, (_, index) =>
    Math.min(
      0.96,
      Math.max(0.26, 0.62 + Math.sin(index * 1.25) * 0.3 + (index % 3) * 0.05)
    )
  );
}

export interface BarChartLoadingProps {
  /** Bar chart orientation. Default: "vertical" */
  orientation?: BarOrientation;
  /** Number of skeleton bars. Default: 7 (vertical) / 5 (horizontal) */
  barCount?: number;
  /** Gap between bars as a fraction of band width (0–1). */
  barGap?: number;
  /** Chart margins */
  margin?: Partial<Margin>;
  /** Faint skeleton bar fill. */
  barFill?: string;
  /** Grid line stroke. */
  gridStroke?: string;
  /** Centered shimmer label text. Default: "Loading" */
  label?: string;
  /** Aspect ratio as "width / height". Default: "2 / 1" */
  aspectRatio?: string;
  /** Additional class name for the container */
  className?: string;
}

interface BarLoadingInnerProps {
  width: number;
  height: number;
  orientation: BarOrientation;
  barCount: number;
  barGap: number;
  margin: Margin;
  barFill: string;
  gridStroke: string;
}

interface SkeletonBar {
  x: number;
  y: number;
  width: number;
  height: number;
}

function BarLoadingInner({
  width,
  height,
  orientation,
  barCount,
  barGap,
  margin,
  barFill,
  gridStroke,
}: BarLoadingInnerProps) {
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;
  const isHorizontal = orientation === "horizontal";

  const bandScale = useMemo(() => {
    const domain = Array.from({ length: barCount }, (_, i) => String(i));
    const range: [number, number] = isHorizontal
      ? [0, innerHeight]
      : [0, innerWidth];
    return scaleBand<string>({ domain, range, padding: barGap });
  }, [barCount, barGap, innerHeight, innerWidth, isHorizontal]);

  const bars = useMemo<SkeletonBar[]>(() => {
    const fractions = skeletonBarFractions(barCount);
    const thickness = bandScale.bandwidth();

    return fractions.map((fraction, index) => {
      const bandPos = bandScale(String(index)) ?? 0;
      if (isHorizontal) {
        const barW = fraction * innerWidth;
        return { x: 0, y: bandPos, width: barW, height: thickness };
      }
      const barH = fraction * innerHeight;
      return {
        x: bandPos,
        y: innerHeight - barH,
        width: thickness,
        height: barH,
      };
    });
  }, [bandScale, barCount, innerHeight, innerWidth, isHorizontal]);

  const cornerRadius = Math.min(bandScale.bandwidth() / 2, MAX_CORNER_RADIUS);

  // - grid lines: horizontal rows for vertical bars, vertical columns for horizontal bars - \\
  const gridLines = useMemo(() => {
    const lines: { x1: number; y1: number; x2: number; y2: number }[] = [];
    for (let i = 0; i <= DEFAULT_GRID_LINES; i++) {
      const ratio = i / DEFAULT_GRID_LINES;
      if (isHorizontal) {
        const x = ratio * innerWidth;
        lines.push({ x1: x, y1: 0, x2: x, y2: innerHeight });
      } else {
        const y = ratio * innerHeight;
        lines.push({ x1: 0, y1: y, x2: innerWidth, y2: y });
      }
    }
    return lines;
  }, [innerHeight, innerWidth, isHorizontal]);

  if (innerWidth <= 0 || innerHeight <= 0) {
    return null;
  }

  return (
    <svg aria-hidden="true" height={height} width={width}>
      <g transform={`translate(${margin.left},${margin.top})`}>
        {/* grid */}
        {gridLines.map((line) => (
          <line
            key={`grid-${line.x1}-${line.y1}`}
            stroke={gridStroke}
            strokeDasharray="4,4"
            x1={line.x1}
            x2={line.x2}
            y1={line.y1}
            y2={line.y2}
          />
        ))}

        {/* faint skeleton bars */}
        {bars.map((bar) => (
          <rect
            fill={barFill}
            height={bar.height}
            key={`bar-${bar.x}-${bar.y}`}
            rx={cornerRadius}
            ry={cornerRadius}
            width={bar.width}
            x={bar.x}
            y={bar.y}
          />
        ))}
      </g>
    </svg>
  );
}

export function BarChartLoading({
  orientation = "vertical",
  barCount,
  barGap,
  margin,
  barFill = DEFAULT_LOADING_BAR_FILL,
  gridStroke = DEFAULT_LOADING_GRID_STROKE,
  label = "Loading",
  aspectRatio = "2 / 1",
  className = "",
}: BarChartLoadingProps) {
  const isHorizontal = orientation === "horizontal";
  const resolvedMargin = { ...DEFAULT_MARGIN, ...margin };
  const resolvedBarCount = barCount ?? (isHorizontal ? 5 : 7);
  const resolvedBarGap = barGap ?? (isHorizontal ? 0.45 : 0.3);

  return (
    <div
      className={cn("relative w-full overflow-hidden", className)}
      style={{ aspectRatio }}
    >
      <ParentSize debounceTime={10}>
        {({ width, height }) =>
          width > 0 && height > 0 ? (
            <BarLoadingInner
              barCount={resolvedBarCount}
              barFill={barFill}
              barGap={resolvedBarGap}
              gridStroke={gridStroke}
              height={height}
              margin={resolvedMargin}
              orientation={orientation}
              width={width}
            />
          ) : null
        }
      </ParentSize>
      <ChartLoadingLabel text={label} />
    </div>
  );
}

BarChartLoading.displayName = "BarChartLoading";

export default BarChartLoading;
