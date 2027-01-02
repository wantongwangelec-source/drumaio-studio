import React from "react";
import { cn } from "./cn";

export type ButtonVariant =
  | "default"
  | "primary"
  | "save"
  | "accent"
  | "danger"
  | "ghost"
  | "toggle";

export type ButtonSize = "xs" | "sm" | "md" | "icon" | "icon-xs";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  active?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  default: "",
  primary: "primary",
  save: "save-btn",
  accent: "accent-ok",
  danger: "danger",
  ghost: "ui-btn-ghost",
  toggle: "ui-btn-toggle",
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "default", size = "md", active = false, type = "button", className, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      data-variant={variant}
      data-size={size}
      data-active={active ? "true" : undefined}
      className={cn(
        "ui-btn",
        `ui-btn-${size}`,
        VARIANT_CLASSES[variant],
        active && "active-toggle",
        className,
      )}
      {...props}
    />
  );
});
