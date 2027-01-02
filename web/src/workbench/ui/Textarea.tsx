import React from "react";
import { cn } from "./cn";

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  mono?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { mono = false, className, ...props },
  ref,
) {
  return (
    <textarea
      ref={ref}
      className={cn("ui-textarea", mono && "ui-mono", className)}
      {...props}
    />
  );
});
