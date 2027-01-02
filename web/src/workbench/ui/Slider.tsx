import React from "react";
import { Slider as BaseSlider } from "@base-ui/react/slider";
import { cn } from "./cn";

export interface SliderProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  ariaLabel: string;
  ariaValueText?: string;
  className?: string;
  onValueChange: (value: number) => void;
  onValueCommitted?: (value: number) => void;
}

export const Slider: React.FC<SliderProps> = ({
  value,
  min = 0,
  max = 100,
  step = 1,
  disabled = false,
  ariaLabel,
  ariaValueText,
  className,
  onValueChange,
  onValueCommitted,
}) => (
  <BaseSlider.Root
    value={value}
    min={min}
    max={max}
    step={step}
    disabled={disabled}
    className={cn("ui-slider-root", className)}
    onValueChange={(next) => {
      const numeric = typeof next === "number" ? next : next[0];
      if (typeof numeric === "number" && Number.isFinite(numeric)) {
        onValueChange(numeric);
      }
    }}
    onValueCommitted={(next) => {
      if (!onValueCommitted) return;
      const numeric = typeof next === "number" ? next : next[0];
      if (typeof numeric === "number" && Number.isFinite(numeric)) {
        onValueCommitted(numeric);
      }
    }}
  >
    <BaseSlider.Control className="ui-slider-control">
      <BaseSlider.Track className="ui-slider-track">
        <BaseSlider.Indicator className="ui-slider-indicator" />
        <BaseSlider.Thumb
          className="ui-slider-thumb"
          getAriaLabel={() => ariaLabel}
          getAriaValueText={ariaValueText ? () => ariaValueText : undefined}
        />
      </BaseSlider.Track>
    </BaseSlider.Control>
  </BaseSlider.Root>
);
