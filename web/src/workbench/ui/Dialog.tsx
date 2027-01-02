import React from "react";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { cn } from "./cn";
import { Button } from "./Button";
import { usePortalContainer } from "./PortalContext";

export interface ModalDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: React.ReactNode;
  headerExtra?: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
  hideHeader?: boolean;
  hideCloseButton?: boolean;
  id?: string;
  ariaLabel?: string;
  closeLabel?: string;
  className?: string;
  backdropClassName?: string;
  bodyClassName?: string;
  bodyStyle?: React.CSSProperties;
  onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
  dataKind?: string;
  children: React.ReactNode;
}

export const ModalDialog: React.FC<ModalDialogProps> = ({
  open,
  onOpenChange,
  title,
  headerExtra,
  footer,
  wide = false,
  hideHeader = false,
  hideCloseButton = false,
  id,
  ariaLabel,
  closeLabel = "Close",
  className,
  backdropClassName,
  bodyClassName,
  bodyStyle,
  onKeyDown,
  dataKind,
  children,
}) => {
  const portalContainer = usePortalContainer();

  return (
    <BaseDialog.Root open={open} onOpenChange={(next) => onOpenChange(next)}>
      <BaseDialog.Portal container={portalContainer}>
        <BaseDialog.Backdrop className={cn("ui-dialog-backdrop wb-modal-backdrop", backdropClassName)} />
        <BaseDialog.Popup
          id={id}
          aria-label={title ? undefined : ariaLabel}
          data-kind={dataKind}
          className={cn("ui-dialog-popup wb-modal", wide && "wide", className)}
          onKeyDown={onKeyDown}
        >
          {!hideHeader && (
            <div className="ui-dialog-head wb-modal-head">
              <BaseDialog.Title className="ui-dialog-title">{title}</BaseDialog.Title>
              <div className="ui-dialog-head-actions">
                {headerExtra}
                {!hideCloseButton && (
                  <BaseDialog.Close
                    render={
                      <Button size="icon" variant="ghost" aria-label={closeLabel}>
                        <X size={14} strokeWidth={2.2} aria-hidden="true" />
                      </Button>
                    }
                  />
                )}
              </div>
            </div>
          )}
          <div className={cn("ui-dialog-body wb-modal-body", bodyClassName)} style={bodyStyle}>
            {children}
          </div>
          {footer && <div className="ui-dialog-foot wb-modal-foot">{footer}</div>}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
};
