import React from "react";
import { cn } from "./cn";

export type BadgeVariant = "default" | "ok" | "warn" | "primary" | "danger" | "info";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  mono?: boolean;
}

export const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(function Badge(
  { variant = "default", mono = true, className, ...props },
  ref,
) {
  return (
    <span
      ref={ref}
      data-variant={variant}
      className={cn(
        "ui-badge wb-badge",
        variant !== "default" && variant,
        mono && "ui-mono",
        className,
      )}
      {...props}
    />
  );
});
