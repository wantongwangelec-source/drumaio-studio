import React from "react";
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import { usePortalContainer } from "./PortalContext";

export const TooltipProvider: React.FC<{
  delay?: number;
  children: React.ReactNode;
}> = ({ delay = 350, children }) => (
  <BaseTooltip.Provider delay={delay}>{children}</BaseTooltip.Provider>
);

export interface UiTooltipProps {
  content: React.ReactNode;
  side?: "top" | "bottom" | "left" | "right";
  sideOffset?: number;
  disabled?: boolean;
  children: React.ReactElement;
}

export const UiTooltip: React.FC<UiTooltipProps> = ({
  content,
  side = "bottom",
  sideOffset = 6,
  disabled = false,
  children,
}) => {
  const portalContainer = usePortalContainer();
  if (disabled || !content) return children;

  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal container={portalContainer}>
        <BaseTooltip.Positioner side={side} sideOffset={sideOffset} className="ui-tooltip-positioner">
          <BaseTooltip.Popup className="ui-tooltip-popup">{content}</BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
};
