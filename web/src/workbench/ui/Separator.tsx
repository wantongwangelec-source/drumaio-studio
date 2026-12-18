import React from "react";
import { Separator as BaseSeparator } from "@base-ui/react/separator";
import { cn } from "./cn";

export interface SeparatorProps {
  orientation?: "horizontal" | "vertical";
  className?: string;
}

export const Separator: React.FC<SeparatorProps> = ({
  orientation = "horizontal",
  className,
}) => (
  <BaseSeparator
    orientation={orientation}
    className={cn(
      "ui-sep",
      orientation === "vertical" ? "ui-sep-v wb-sep" : "ui-sep-h",
      className,
    )}
  />
);
