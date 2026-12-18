import React from "react";
import { cn } from "./cn";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  mono?: boolean;
  uiSize?: "xs" | "sm" | "md";
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  { mono = false, uiSize = "md", className, ...props },
  ref,
) {
  return (
    <input
      ref={ref}
      data-size={uiSize}
      className={cn("ui-input", `ui-input-${uiSize}`, mono && "ui-mono", className)}
      {...props}
    />
  );
});
