import React from "react";
import { cn } from "./cn";

export interface ProgressBarProps {
  value: number;
  max?: number;
  ariaLabel?: string;
  className?: string;
}

export const ProgressBar = React.forwardRef<HTMLDivElement, ProgressBarProps>(function ProgressBar(
  { value, max = 100, ariaLabel, className },
  ref,
) {
  const safeMax = max > 0 ? max : 100;
  const clamped = Math.max(0, Math.min(safeMax, Number.isFinite(value) ? value : 0));
  const pct = (clamped / safeMax) * 100;
  return (
    <div
      ref={ref}
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={Math.round(clamped)}
      className={cn("ui-progress", className)}
    >
      <div className="ui-progress-fill" style={{ width: `${pct}%` }} />
    </div>
  );
});
