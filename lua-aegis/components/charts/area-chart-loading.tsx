"use client";

import { curveNatural } from "@visx/curve";
import { useMemo } from "react";
import { cn } from "@/lib/utils";
import { Area } from "./area";
import { AreaChart } from "./area-chart";
import type { Margin } from "./chart-context";
import { ChartLoadingLabel } from "./chart-loading-label";
import {
  DEFAULT_SKELETON_DATA_KEY,
  DEFAULT_SKELETON_POINT_COUNT,
  generateChartSkeletonData,
} from "./generate-chart-skeleton-data";
import { Grid } from "./grid";

const LOADING_DATA_KEY = DEFAULT_SKELETON_DATA_KEY;
const DEFAULT_LOADING_STROKE =
  "color-mix(in oklch, var(--foreground) 22%, transparent)";
const DEFAULT_LOADING_FILL =
  "color-mix(in oklch, var(--foreground) 16%, transparent)";
const DEFAULT_LOADING_GRID_STROKE =
  "color-mix(in oklch, var(--chart-grid) 50%, transparent)";

export interface AreaChartLoadingProps {
  /** Chart margins */
  margin?: Partial<Margin>;
  /** Stroke color for the static skeleton line. */
  stroke?: string;
  /** Fill color for the static skeleton area. */
  fill?: string;
  /** Grid line stroke. */
  gridStroke?: string;
  /** Centered shimmer label text. Default: "Loading" */
  label?: string;
  /** Aspect ratio as "width / height". Default: "2 / 1" */
  aspectRatio?: string;
  /** Additional class name for the container */
  className?: string;
}

/** Static faint area skeleton with a shimmering centered label. No chart motion. */
export function AreaChartLoading({
  margin,
  stroke = DEFAULT_LOADING_STROKE,
  fill = DEFAULT_LOADING_FILL,
  gridStroke = DEFAULT_LOADING_GRID_STROKE,
  label = "Loading",
  aspectRatio = "2 / 1",
  className = "",
}: AreaChartLoadingProps) {
  const data = useMemo(
    () =>
      generateChartSkeletonData({
        dataKey: DEFAULT_SKELETON_DATA_KEY,
        pointCount: DEFAULT_SKELETON_POINT_COUNT,
      }),
    []
  );

  return (
    <div className={cn("relative w-full", className)} style={{ aspectRatio }}>
      <AreaChart
        animationDuration={0}
        aspectRatio="auto"
        className="h-full w-full"
        data={data}
        margin={margin}
      >
        <Grid horizontal stroke={gridStroke} />
        <Area
          curve={curveNatural}
          dataKey={LOADING_DATA_KEY}
          fadeEdges
          fill={fill}
          fillOpacity={0.5}
          showHighlight={false}
          showLine
          stroke={stroke}
          strokeWidth={2}
        />
      </AreaChart>
      <ChartLoadingLabel text={label} />
    </div>
  );
}

export default AreaChartLoading;
