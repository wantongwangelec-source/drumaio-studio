import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { studioApi } from "../api/client";
import { getDesktopBridge } from "../api/desktopBridge";
import { tPair, type Lang } from "../i18n";
import type { AgentCliPreset, CliModelDiscoveryResult } from "../ui-overlay/types";
import { Badge, Button, Input } from "../ui";
import { WheelSelect } from "./WheelSelect";

const CUSTOM_MODEL_VALUE = "__custom__";

const EFFORT_LABELS: Record<string, [string, string]> = {
  none: ["无思考 (none)", "None"],
  minimal: ["极低 (minimal)", "Minimal"],
  low: ["低 (low)", "Low"],
  medium: ["中 (medium)", "Medium"],
  high: ["高 (high)", "High"],
  xhigh: ["超高 (xhigh)", "XHigh"],
  max: ["最高 (max)", "Max"],
  ultra: ["极限 (ultra)", "Ultra"],
  persistent: ["持续 (persistent)", "Persistent"],
};

export interface CliModelPickerProps {
  lang: Lang;
  preset: AgentCliPreset;
  command?: string;
  cliModel: string;
  cliEffort: string;
  onChangeModel: (model: string) => void;
  onChangeEffort: (effort: string) => void;
  disabled?: boolean;
  compact?: boolean;
  idPrefix?: string;
  discoverModels?: (payload: {
    preset: AgentCliPreset | string;
    command?: string;
    refresh?: boolean;
  }) => Promise<CliModelDiscoveryResult>;
}

export const CliModelPicker: React.FC<CliModelPickerProps> = ({
  lang,
  preset,
  command = "",
  cliModel,
  cliEffort,
  onChangeModel,
  onChangeEffort,
  disabled = false,
  compact = false,
  idPrefix = "cliModelPicker",
  discoverModels,
}) => {
  const [discovery, setDiscovery] = useState<CliModelDiscoveryResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [manualMode, setManualMode] = useState(false);
  const reqIdRef = useRef(0);

  const loadModels = useCallback(
    async (forceRefresh = false) => {
      const reqId = ++reqIdRef.current;
      setLoading(true);
      try {
        const bridge = getDesktopBridge();
        const res = discoverModels
          ? await discoverModels({ preset, command, refresh: forceRefresh })
          : bridge?.discoverCliModels
            ? await bridge.discoverCliModels({ preset, command, refresh: forceRefresh })
            : await studioApi.getAICliModels(preset, command, forceRefresh);
        if (reqId !== reqIdRef.current) return;
        setDiscovery(res);
      } catch (err) {
        if (reqId !== reqIdRef.current) return;
        setDiscovery({
          preset,
          source: "none",
          models: [],
          defaultModel: "",
          efforts: [],
          supportsEffort: false,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        if (reqId === reqIdRef.current) setLoading(false);
      }
    },
    [command, discoverModels, preset],
  );

  useEffect(() => {
    setManualMode(false);
    void loadModels(false);
  }, [loadModels]);

  const models = discovery?.models ?? [];
  const hasSavedCustomModel = Boolean(cliModel) && !models.some((m) => m.id === cliModel);
  const showManualInput = manualMode || models.length === 0 || hasSavedCustomModel;

  const selectedModelMeta = useMemo(
    () => models.find((m) => m.id === cliModel) ?? null,
    [cliModel, models],
  );

  const effortOptions = useMemo(() => {
    if (selectedModelMeta?.efforts && selectedModelMeta.efforts.length > 0) {
      return selectedModelMeta.efforts;
    }
    return discovery?.efforts ?? [];
  }, [discovery?.efforts, selectedModelMeta]);

  const supportsEffort = Boolean(discovery?.supportsEffort && effortOptions.length > 0);

  const sourceBadge = useMemo(() => {
    if (loading) {
      return { label: tPair(lang, "正在发现模型…", "Discovering…"), variant: "default" as const };
    }
    if (!discovery) return null;
    if (discovery.source === "command") {
      return {
        label: tPair(lang, `CLI 实时发现 (${models.length})`, `Live CLI (${models.length})`),
        variant: "ok" as const,
      };
    }
    if (discovery.source === "cache") {
      return {
        label: tPair(lang, `本地缓存 (${models.length})`, `Local cache (${models.length})`),
        variant: "ok" as const,
      };
    }
    if (discovery.source === "config") {
      return {
        label: tPair(lang, "本地配置", "Local config"),
        variant: "ok" as const,
      };
    }
    if (discovery.source === "preset") {
      return {
        label: tPair(lang, "常用预设别名", "Preset aliases"),
        variant: "default" as const,
      };
    }
    return null;
  }, [discovery, lang, loading, models.length]);

  const selectValue = manualMode || hasSavedCustomModel ? CUSTOM_MODEL_VALUE : cliModel;

  return (
    <div className="wb-cli-model-picker" style={{ display: "flex", flexDirection: "column", gap: compact ? 6 : 8 }}>
      <div className="wb-form-label" style={{ margin: 0 }}>
        <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
          <span>{tPair(lang, "模型（可选）", "Model (optional)")}</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            {sourceBadge && <Badge variant={sourceBadge.variant}>{sourceBadge.label}</Badge>}
            <Button
              size="xs"
              variant="ghost"
              disabled={disabled || loading}
              title={tPair(lang, "刷新模型列表", "Refresh models")}
              aria-label={tPair(lang, "刷新模型列表", "Refresh models")}
              onClick={() => void loadModels(true)}
            >
              <RefreshCw size={11} aria-hidden="true" />
              {!compact && tPair(lang, "刷新模型", "Refresh")}
            </Button>
          </span>
        </span>
        {models.length > 0 && (
          <WheelSelect
            id={`${idPrefix}ModelSelect`}
            ariaLabel={tPair(lang, "选择 CLI 模型", "Select CLI model")}
            disabled={disabled}
            wide
            value={selectValue}
            options={[
              {
                value: "",
                label: discovery?.defaultModel
                  ? tPair(lang, `跟随默认（${discovery.defaultModel}）`, `CLI default (${discovery.defaultModel})`)
                  : tPair(lang, "跟随 CLI 默认", "Follow CLI default"),
              },
              ...models.map((m) => ({
                value: m.id,
                label: m.label && m.label !== m.id ? `${m.label} (${m.id})` : m.id,
              })),
              {
                value: CUSTOM_MODEL_VALUE,
                label: tPair(lang, "手动输入模型名…", "Enter custom model…"),
              },
            ]}
            onChange={(val) => {
              if (val === CUSTOM_MODEL_VALUE) {
                setManualMode(true);
                return;
              }
              setManualMode(false);
              onChangeModel(val);
              const nextMeta = models.find((m) => m.id === val);
              if (
                cliEffort &&
                nextMeta?.efforts &&
                nextMeta.efforts.length > 0 &&
                !nextMeta.efforts.includes(cliEffort)
              ) {
                onChangeEffort("");
              }
            }}
          />
        )}
        {showManualInput && (
          <Input
            id={`${idPrefix}ModelInput`}
            type="text"
            disabled={disabled}
            placeholder={
              discovery?.defaultModel
                ? tPair(lang, `留空使用默认：${discovery.defaultModel}`, `Blank = default (${discovery.defaultModel})`)
                : tPair(lang, "留空使用 CLI 默认模型", "Leave blank for CLI default")
            }
            value={cliModel}
            onChange={(e) => onChangeModel(e.target.value)}
          />
        )}
        {discovery?.error && (
          <span className="wb-note" style={{ fontSize: 11, opacity: 0.8 }}>
            {tPair(lang, `自动发现提示：${discovery.error}`, `Discovery note: ${discovery.error}`)}
          </span>
        )}
      </div>

      {supportsEffort && (
        <div className="wb-form-label" style={{ margin: 0 }}>
          <span>{tPair(lang, "思考强度（可选）", "Thinking Effort (optional)")}</span>
          <WheelSelect
            id={`${idPrefix}EffortSelect`}
            ariaLabel={tPair(lang, "思考强度", "Thinking Effort")}
            disabled={disabled}
            wide
            value={effortOptions.includes(cliEffort) ? cliEffort : ""}
            options={[
              {
                value: "",
                label: selectedModelMeta?.defaultEffort
                  ? tPair(lang, `跟随默认（${selectedModelMeta.defaultEffort}）`, `Default (${selectedModelMeta.defaultEffort})`)
                  : tPair(lang, "跟随 CLI 默认", "Follow CLI default"),
              },
              ...effortOptions.map((eff) => {
                const pair = EFFORT_LABELS[eff];
                return {
                  value: eff,
                  label: pair ? tPair(lang, pair[0], pair[1]) : eff,
                };
              }),
            ]}
            onChange={(val) => onChangeEffort(val)}
          />
        </div>
      )}
    </div>
  );
};
