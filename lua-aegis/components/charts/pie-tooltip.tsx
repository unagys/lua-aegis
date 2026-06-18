"use client";

import { arc as arcGenerator } from "@visx/shape";
import { intFmt } from "./chart-formatters";
import { type PieArcData, usePie } from "./pie-context";
import { TooltipBox } from "./tooltip/tooltip-box";
import { TooltipContent } from "./tooltip/tooltip-content";

export interface PieTooltipProps {
  /** Label for the value row. Default: "Value" */
  valueLabel?: string;
  /** Append the slice's share of the total to the title, e.g. "Desktop (62.3%)". Default: true */
  showPercent?: boolean;
  /** Value formatter. Default: integer with thousands separators. */
  formatValue?: (value: number) => string;
  /** Brighten the hovered slice for feedback. Default: true */
  highlight?: boolean;
  /** Custom class name for the tooltip panel. */
  className?: string;
}

function buildArcPath(
  innerRadius: number,
  outerRadius: number,
  startAngle: number,
  endAngle: number,
  cornerRadius: number,
  padAngle: number
): string {
  const generator = arcGenerator<unknown>({
    innerRadius,
    outerRadius,
    cornerRadius,
    padAngle,
  });
  return generator({ startAngle, endAngle } as unknown as null) || "";
}

// Mid-arc centroid in container coords. 0 rad = 12 o'clock, clockwise (d3-shape),
// so outward is x = sin(angle), y = -cos(angle) — same convention as PieSlice.
function sliceCentroid(
  arc: PieArcData,
  center: number,
  innerRadius: number,
  outerRadius: number
): { x: number; y: number } {
  const midAngle = (arc.startAngle + arc.endAngle) / 2;
  const radius = (innerRadius + outerRadius) / 2;
  return {
    x: center + Math.sin(midAngle) * radius,
    y: center - Math.cos(midAngle) * radius,
  };
}

// Renders one transparent hover hitbox per slice inside the centered <Group>, plus a
// portal'd floating panel for the hovered slice. Works in geometryScrubbing mode where
// the painted slices are pointer-events-none, so these hitboxes own the hover. Mirrors
// ChoroplethTooltip (SVG child that also portals its box to the chart container).
export function PieTooltip({
  valueLabel = "Value",
  showPercent = true,
  formatValue = intFmt,
  highlight = true,
  className = "",
}: PieTooltipProps) {
  const {
    arcs,
    data,
    center,
    innerRadius,
    outerRadius,
    cornerRadius,
    size,
    totalValue,
    getColor,
    getFill,
    hoveredIndex,
    setHoveredIndex,
    containerRef,
    scrubSlicePaths,
  } = usePie();

  const slicePath = (arc: PieArcData): string =>
    scrubSlicePaths?.[arc.index] ??
    buildArcPath(
      innerRadius,
      outerRadius,
      arc.startAngle,
      arc.endAngle,
      cornerRadius,
      arc.padAngle
    );

  const hoveredArc = hoveredIndex == null ? null : (arcs[hoveredIndex] ?? null);
  const hoveredData =
    hoveredIndex == null ? null : (data[hoveredIndex] ?? null);
  const anchor = hoveredArc
    ? sliceCentroid(hoveredArc, center, innerRadius, outerRadius)
    : null;
  const hoveredColor = hoveredIndex == null ? "" : getColor(hoveredIndex);

  const percentText =
    hoveredData && totalValue > 0
      ? `${((hoveredData.value / totalValue) * 100).toFixed(1)}%`
      : null;
  const title = hoveredData
    ? showPercent && percentText
      ? `${hoveredData.label} (${percentText})`
      : hoveredData.label
    : "";

  return (
    <>
      {/* invisible per-slice hitboxes (transparent fill still receives pointer events) */}
      {arcs.map((arc) => (
        // biome-ignore lint/a11y/noStaticElementInteractions: SVG path used as hover hitbox
        <path
          d={slicePath(arc)}
          fill="transparent"
          key={data[arc.index]?.label ?? arc.index}
          onMouseEnter={() => setHoveredIndex(arc.index)}
          onMouseLeave={() => setHoveredIndex(null)}
          style={{ cursor: "pointer" }}
        />
      ))}

      {/* brighten the hovered slice — theme-safe, no pointer events */}
      {highlight && hoveredArc ? (
        <path
          d={slicePath(hoveredArc)}
          fill={getFill(hoveredArc.index)}
          pointerEvents="none"
          style={{ filter: "brightness(1.14)" }}
        />
      ) : null}

      {/* floating panel — portals to the chart container */}
      {hoveredData && anchor ? (
        <TooltipBox
          className={className}
          containerHeight={size}
          containerRef={containerRef}
          containerWidth={size}
          detached
          offset={12}
          visible
          x={anchor.x}
          y={anchor.y}
        >
          <TooltipContent
            rows={[
              {
                color: hoveredColor,
                label: valueLabel,
                value: formatValue(hoveredData.value),
              },
            ]}
            title={title}
          />
        </TooltipBox>
      ) : null}
    </>
  );
}

PieTooltip.displayName = "PieTooltip";

export default PieTooltip;
