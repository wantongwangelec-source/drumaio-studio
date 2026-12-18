import React from "react";
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { cn } from "./cn";

export interface SwitchProps {
  /**
   * Applied to the hidden native checkbox that Base UI renders for form semantics, so a wrapping
   * `<label>` (or `htmlFor`) is associated the standard way. The visible `role="switch"` element
   * is the control itself.
   */
  id?: string;
  checked: boolean;
  disabled?: boolean;
  /** Accessible name; a wrapping `<label>`'s text is used automatically when omitted. */
  ariaLabel?: string;
  title?: string;
  className?: string;
  onCheckedChange: (checked: boolean) => void;
}

/**
 * On/off toggle for preferences. Replaces visible native `<input type="checkbox">` so every
 * settings control shares one visual language with the rest of the workbench (wheel pickers,
 * sliders). Built on Base UI's Switch: it renders a `role="switch"` control plus a visually hidden
 * form input, which is what keeps keyboard, screen-reader and label association correct.
 */
export const Switch: React.FC<SwitchProps> = ({
  id,
  checked,
  disabled = false,
  ariaLabel,
  title,
  className,
  onCheckedChange,
}) => (
  <BaseSwitch.Root
    id={id}
    checked={checked}
    disabled={disabled}
    aria-label={ariaLabel}
    title={title}
    className={cn("ui-switch", checked && "ui-switch-checked", className)}
    onCheckedChange={onCheckedChange}
  >
    <BaseSwitch.Thumb className="ui-switch-thumb" />
  </BaseSwitch.Root>
);
