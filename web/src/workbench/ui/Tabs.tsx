import React from "react";
import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import { cn } from "./cn";

export interface TabsRootProps {
  value: string;
  onValueChange: (value: string) => void;
  className?: string;
  children: React.ReactNode;
}

export const TabsRoot: React.FC<TabsRootProps> = ({
  value,
  onValueChange,
  className,
  children,
}) => (
  <BaseTabs.Root
    value={value}
    onValueChange={(next) => {
      if (typeof next === "string") onValueChange(next);
    }}
    className={cn("ui-tabs-root", className)}
  >
    {children}
  </BaseTabs.Root>
);

export const TabsList: React.FC<{ className?: string; ariaLabel?: string; children: React.ReactNode }> = ({
  className,
  ariaLabel,
  children,
}) => (
  <BaseTabs.List aria-label={ariaLabel} className={cn("ui-tabs-list", className)}>
    {children}
  </BaseTabs.List>
);

export interface TabsTriggerProps {
  value: string;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}

export const TabsTrigger = React.forwardRef<HTMLButtonElement, TabsTriggerProps>(function TabsTrigger(
  { value, disabled, className, children },
  ref,
) {
  return (
    <BaseTabs.Tab ref={ref} value={value} disabled={disabled} className={cn("ui-tabs-trigger", className)}>
      {children}
    </BaseTabs.Tab>
  );
});

export interface TabsContentProps {
  value: string;
  className?: string;
  children: React.ReactNode;
}

export const TabsContent: React.FC<TabsContentProps> = ({ value, className, children }) => (
  <BaseTabs.Panel value={value} className={cn("ui-tabs-panel", className)}>
    {children}
  </BaseTabs.Panel>
);
