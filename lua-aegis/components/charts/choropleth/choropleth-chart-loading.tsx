"use client";

import type { FeatureCollection, Geometry } from "geojson";
import { ChartLoadingLabel } from "../chart-loading-label";
import { ChoroplethChart } from "./choropleth-chart";
import type { ChoroplethFeatureProperties, Margin } from "./choropleth-context";
import { ChoroplethFeature } from "./choropleth-feature";

const DEFAULT_LOADING_FEATURE_FILL =
  "color-mix(in oklch, var(--foreground) 9%, transparent)";
const DEFAULT_LOADING_FEATURE_STROKE =
  "color-mix(in oklch, var(--foreground) 16%, transparent)";

export interface ChoroplethChartLoadingProps {
  /** GeoJSON FeatureCollection used to draw the faint map skeleton. */
  data: FeatureCollection<Geometry, ChoroplethFeatureProperties>;
  /** Chart margins */
  margin?: Partial<Margin>;
  /** Aspect ratio as "width / height". Default: "16 / 9" */
  aspectRatio?: string;
  /** Projection scale. Forwarded to the underlying map. */
  scale?: number;
  /** Center coordinates [longitude, latitude]. Default: [0, 20] */
  center?: [number, number];
  /** Faint feature fill. */
  featureFill?: string;
  /** Faint feature stroke. */
  featureStroke?: string;
  /** Centered shimmer label text. Default: "Loading" */
  label?: string;
  /** Additional class name for the container */
  className?: string;
}

export function ChoroplethChartLoading({
  data,
  margin,
  aspectRatio = "16 / 9",
  scale,
  center = [0, 20],
  featureFill = DEFAULT_LOADING_FEATURE_FILL,
  featureStroke = DEFAULT_LOADING_FEATURE_STROKE,
  label = "Loading",
  className = "",
}: ChoroplethChartLoadingProps) {
  return (
    <div className="relative w-full overflow-hidden">
      <ChoroplethChart
        animationDuration={0}
        aspectRatio={aspectRatio}
        center={center}
        className={className}
        data={data}
        margin={margin}
        scale={scale}
      >
        <ChoroplethFeature
          fill={featureFill}
          stroke={featureStroke}
          strokeWidth={0.5}
        />
      </ChoroplethChart>

      <ChartLoadingLabel text={label} />
    </div>
  );
}

ChoroplethChartLoading.displayName = "ChoroplethChartLoading";

export default ChoroplethChartLoading;
