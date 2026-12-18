import React, { createContext, useContext } from "react";

const PortalContainerContext = createContext<HTMLElement | null>(null);

export interface PortalContainerProviderProps {
  container: HTMLElement | null;
  children: React.ReactNode;
}

/**
 * Scopes Base UI portals (Dialog, Tooltip) inside the workbench root (#drumaio-spa-ready)
 * so CSS custom properties, density tokens, print rules, and test queries stay unified.
 */
export const PortalContainerProvider: React.FC<PortalContainerProviderProps> = ({
  container,
  children,
}) => (
  <PortalContainerContext.Provider value={container}>
    {children}
  </PortalContainerContext.Provider>
);

export function usePortalContainer(): HTMLElement | undefined {
  return useContext(PortalContainerContext) ?? undefined;
}
