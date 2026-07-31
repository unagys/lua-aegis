"use client";

import { motion, useSpring } from "motion/react";
import type { RefObject } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { type SpringConfig, useChartConfig } from "../chart-config-context";

export interface TooltipBoxProps {
  /** X position in pixels (relative to container) */
  x: number;
  /** Y position in pixels (relative to container) */
  y: number;
  /** Whether the tooltip is visible */
  visible: boolean;
  /** Container ref for portal rendering */
  containerRef: RefObject<HTMLDivElement | null>;
  /** Container width for flip detection */
  containerWidth: number;
  /** Container height for bounds clamping */
  containerHeight: number;
  /** Offset from the target position */
  offset?: number;
  /** Custom class name */
  className?: string;
  /** Tooltip content */
  children: React.ReactNode;
  /** Override left position (bypasses internal calculation) */
  left?: number | ReturnType<typeof useSpring>;
  /** Override top position (bypasses internal calculation) */
  top?: number | ReturnType<typeof useSpring>;
  /** Force flip direction (for custom positioning) */
  flipped?: boolean;
  /** Per-chart override; falls back to `ChartConfigProvider.tooltipBoxSpring`. */
  springConfig?: SpringConfig;
  /** Animate panel position with a spring. Default: true */
  animate?: boolean;
  /** Inline styles for the inner tooltip panel. */
  panelStyle?: React.CSSProperties;
  /**
   * Portal to `document.body` (`position: fixed`, clamped to the viewport) instead of the
   * chart container. Use when an ancestor clips the floating panel. `x`/`y` stay
   * container-relative — they're offset by the container's viewport rect internally.
   * Default: false.
   */
  detached?: boolean;
}

// Inner-only-on-visible so `useSpring` initializes at the cursor's actual x/y
// instead of (0, 0) on first hover.
export function TooltipBox(props: TooltipBoxProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const container = props.containerRef.current;
  if (!(mounted && container)) {
    return null;
  }
  if (!props.visible) {
    return null;
  }
  return <TooltipBoxInner {...props} container={container} />;
}

function TooltipBoxInner({
  x,
  y,
  containerWidth,
  containerHeight,
  offset = 16,
  className = "",
  children,
  left: leftOverride,
  top: topOverride,
  flipped: flippedOverride,
  springConfig,
  animate = true,
  panelStyle,
  detached = false,
  container,
}: Omit<TooltipBoxProps, "visible" | "containerRef"> & {
  container: HTMLElement;
}) {
  const { tooltipBoxSpring } = useChartConfig();
  const effectiveSpring = springConfig ?? tooltipBoxSpring;

  const tooltipRef = useRef<HTMLDivElement>(null);
  const tooltipWidthRef = useRef(180);
  const tooltipHeightRef = useRef(80);
  const [staticPosition, setStaticPosition] = useState({ left: x, top: y });

  // - detached: anchor in viewport coords + clamp to the window so the container/card - \\
  // - overflow can't clip the panel. default path (originX/Y=0, bounds=container) is   - \\
  // - byte-identical to before.                                                         - \\
  const viewportRect = detached ? container.getBoundingClientRect() : null;
  const originX = viewportRect ? viewportRect.left : 0;
  const originY = viewportRect ? viewportRect.top : 0;
  const boundsW = detached ? window.innerWidth : containerWidth;
  const boundsH = detached ? window.innerHeight : containerHeight;

  const tw = tooltipWidthRef.current;
  const th = tooltipHeightRef.current;
  const anchorX = x + originX;
  const anchorY = y + originY;
  const shouldFlipX = anchorX + tw + offset > boundsW;
  const flippedX = shouldFlipX ? anchorX - offset - tw : anchorX + offset;
  const targetX = detached
    ? Math.max(offset, Math.min(flippedX, boundsW - tw - offset))
    : flippedX;
  const targetY = Math.max(
    offset,
    Math.min(anchorY - th / 2, boundsH - th - offset)
  );

  const animatedLeft = useSpring(targetX, effectiveSpring);
  const animatedTop = useSpring(targetY, effectiveSpring);

  if (animate && leftOverride === undefined) {
    animatedLeft.set(targetX);
  }
  if (animate && topOverride === undefined) {
    animatedTop.set(targetY);
  }

  useLayoutEffect(() => {
    if (!tooltipRef.current) {
      return;
    }
    const el = tooltipRef.current;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    if (w > 0) {
      tooltipWidthRef.current = w;
    }
    if (h > 0) {
      tooltipHeightRef.current = h;
    }
    const w2 = tooltipWidthRef.current;
    const h2 = tooltipHeightRef.current;
    const rect = detached ? container.getBoundingClientRect() : null;
    const ox = rect ? rect.left : 0;
    const oy = rect ? rect.top : 0;
    const bw = detached ? window.innerWidth : containerWidth;
    const bh = detached ? window.innerHeight : containerHeight;
    const px = x + ox;
    const py = y + oy;
    const flip = px + w2 + offset > bw;
    const rawTx = flip ? px - offset - w2 : px + offset;
    const tx = detached
      ? Math.max(offset, Math.min(rawTx, bw - w2 - offset))
      : rawTx;
    const ty = Math.max(offset, Math.min(py - h2 / 2, bh - h2 - offset));
    if (!animate) {
      setStaticPosition({ left: tx, top: ty });
      return;
    }
    if (leftOverride === undefined) {
      animatedLeft.set(tx);
    }
    if (topOverride === undefined) {
      animatedTop.set(ty);
    }
  }, [
    x,
    y,
    containerWidth,
    containerHeight,
    offset,
    leftOverride,
    topOverride,
    animate,
    animatedLeft,
    animatedTop,
    container,
    detached,
  ]);

  const prevFlipRef = useRef(shouldFlipX);
  const [flipKey, setFlipKey] = useState(0);

  useEffect(() => {
    if (prevFlipRef.current !== shouldFlipX) {
      setFlipKey((k) => k + 1);
      prevFlipRef.current = shouldFlipX;
    }
  }, [shouldFlipX]);

  const finalLeft = animate
    ? (leftOverride ?? animatedLeft)
    : staticPosition.left;
  const finalTop = animate ? (topOverride ?? animatedTop) : staticPosition.top;
  const isFlipped = flippedOverride ?? shouldFlipX;
  const transformOrigin = isFlipped ? "right top" : "left top";

  return createPortal(
    <motion.div
      animate={{ opacity: 1 }}
      className={cn(
        "pointer-events-none",
        detached ? "fixed z-[100]" : "absolute z-[60]",
        className
      )}
      exit={{ opacity: 0 }}
      initial={{ opacity: 0 }}
      ref={tooltipRef}
      style={{ left: finalLeft, top: finalTop }}
      transition={{ duration: 0.1 }}
    >
      <motion.div
        animate={{ scale: 1, opacity: 1, x: 0 }}
        className="min-w-[140px] overflow-hidden rounded-2xl border border-chart-tooltip-border bg-chart-tooltip-background text-chart-tooltip-foreground shadow-lg backdrop-blur-md"
        initial={{ scale: 0.85, opacity: 0, x: isFlipped ? 20 : -20 }}
        key={flipKey}
        style={{ transformOrigin, ...panelStyle }}
        transition={{ type: "spring", stiffness: 300, damping: 25 }}
      >
        {children}
      </motion.div>
    </motion.div>,
    detached ? document.body : container
  );
}

TooltipBox.displayName = "TooltipBox";

export default TooltipBox;
