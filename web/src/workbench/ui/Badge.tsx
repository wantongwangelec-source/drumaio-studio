import React from "react";
import { cn } from "./cn";

export type BadgeVariant = "default" | "ok" | "warn" | "primary";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  mono?: boolean;
}

export const Badge: React.FC<BadgeProps> = ({
  variant = "default",
  mono = true,
  className,
  ...props
}) => (
  <span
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
