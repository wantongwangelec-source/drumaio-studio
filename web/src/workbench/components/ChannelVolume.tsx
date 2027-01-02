import { useRef } from "react";
import { tPair, type Lang } from "../i18n";
import { Slider } from "../ui";

const VOLUME_PRESETS = [0.3, 0.5, 0.8, 1];

export function VolumePreset({ lang, label, value, onChange, disabled }: {
  lang: Lang;
  label: string;
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  const percent = `${Math.round(value * 100)}%`;
  return (
    <button
      type="button"
      className="ui-mono wb-vol-pct"
      disabled={disabled}
      aria-label={`${label} ${percent}`}
      title={tPair(lang, "点击切换 0%、30%、50%、80%、100%", "Click to cycle 0%, 30%, 50%, 80%, 100%")}
      onClick={() => onChange(VOLUME_PRESETS.find((preset) => preset > value) ?? 0)}
    >
      {percent}
    </button>
  );
}

export function ChannelVolume({ lang, channel, value, onChange, disabled = false }: {
  lang: Lang;
  channel: "drum" | "bgm";
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  const isDrum = channel === "drum";
  const lastAudible = useRef(value || (isDrum ? 0.85 : 0.7));
  const muteLabel = isDrum ? tPair(lang, "静音鼓声", "Mute drums") : tPair(lang, "静音伴奏", "Mute BGM");
  const restoreLabel = isDrum
    ? tPair(lang, "恢复鼓音量", "Restore drum volume")
    : tPair(lang, "恢复伴奏音量", "Restore BGM volume");
  const volumeLabel = isDrum ? tPair(lang, "鼓音量", "Drum volume") : tPair(lang, "伴奏音量", "BGM volume");
  const changeVolume = (next: number) => {
    if (next || value) lastAudible.current = next || value;
    onChange(next);
  };

  return (
    <div className="wb-field">
      <button type="button" className="wb-volume-mute" disabled={disabled}
        aria-label={muteLabel} aria-pressed={value === 0}
        title={value === 0 ? restoreLabel : muteLabel}
        onClick={() => changeVolume(value === 0 ? lastAudible.current : 0)}>
        {isDrum ? tPair(lang, "鼓", "Drums") : "BGM"}
      </button>
      <Slider ariaLabel={volumeLabel} min={0} max={1.2} step={0.05} disabled={disabled}
        value={value} onValueChange={changeVolume} />
      <VolumePreset lang={lang} label={isDrum ? volumeLabel : tPair(lang, "伴奏音量", "Backing track volume")}
        value={value} onChange={changeVolume} disabled={disabled} />
    </div>
  );
}
