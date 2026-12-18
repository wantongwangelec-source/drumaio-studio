import React from "react";
import { cn } from "./cn";

export const Kbd: React.FC<React.HTMLAttributes<HTMLElement>> = ({ className, ...props }) => (
  <kbd className={cn("ui-kbd wb-kbd", className)} {...props} />
);
