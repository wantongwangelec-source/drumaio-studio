import React from "react";
import { tPair, type Lang } from "../i18n";
import { Badge, Input, Switch } from "../ui";

export type OpenAiConfigValidationResult =
  | { ok: true; endpoint: string; model: string }
  | { ok: false; error: string };

export function validateOpenAiConfig(
  endpoint: string,
  model: string,
  lang: Lang,
): OpenAiConfigValidationResult {
  const trimmedEndpoint = endpoint.trim();
  const trimmedModel = model.trim();
  let url: URL;
  try {
    url = new URL(trimmedEndpoint);
  } catch {
    return {
      ok: false,
      error: tPair(lang, "需要 HTTP(S) 接口地址", "HTTP(S) endpoint required"),
    };
  }
  if (!["https:", "http:"].includes(url.protocol)) {
    return {
      ok: false,
      error: tPair(lang, "需要 HTTP(S) 接口地址", "HTTP(S) endpoint required"),
    };
  }
  if (!trimmedModel) {
    return {
      ok: false,
      error: tPair(lang, "请填写模型名称", "Model name required"),
    };
  }
  return { ok: true, endpoint: url.href, model: trimmedModel };
}

export interface AIEndpointFieldsProps {
  lang: Lang;
  endpoint: string;
  model: string;
  apiKey: string;
  onChangeEndpoint: (value: string) => void;
  onChangeModel: (value: string) => void;
  onChangeApiKey: (value: string) => void;
  endpointPlaceholder?: string;
  modelPlaceholder?: string;
  keyPlaceholder?: string;
  note?: React.ReactNode;
  hasSavedKey?: boolean;
  persistKey?: boolean;
  onChangePersistKey?: (persist: boolean) => void;
  persistLabel?: string;
}

export const AIEndpointFields: React.FC<AIEndpointFieldsProps> = ({
  lang,
  endpoint,
  model,
  apiKey,
  onChangeEndpoint,
  onChangeModel,
  onChangeApiKey,
  endpointPlaceholder = "https://example.com/v1/chat/completions",
  modelPlaceholder = "vision-model",
  keyPlaceholder = "",
  note,
  hasSavedKey = false,
  persistKey,
  onChangePersistKey,
  persistLabel,
}) => (
  <>
    {note && <p className="wb-note">{note}</p>}
    <label className="wb-form-label">
      {tPair(lang, "接口地址", "Endpoint URL")}
      <Input
        type="url"
        placeholder={endpointPlaceholder}
        value={endpoint}
        onChange={(e) => onChangeEndpoint(e.target.value)}
      />
    </label>
    <label className="wb-form-label">
      {tPair(lang, "模型", "Model")}
      <Input
        type="text"
        placeholder={modelPlaceholder}
        value={model}
        onChange={(e) => onChangeModel(e.target.value)}
      />
    </label>
    <label className="wb-form-label">
      <span>
        {tPair(lang, "API 密钥", "API Key")}{" "}
        {hasSavedKey && <Badge variant="ok">{tPair(lang, "已加密保存", "Saved")}</Badge>}
      </span>
      <Input
        type="password"
        autoComplete="off"
        placeholder={keyPlaceholder}
        value={apiKey}
        onChange={(e) => onChangeApiKey(e.target.value)}
      />
    </label>
    {persistKey !== undefined && onChangePersistKey && (
      <label className="wb-form-check">
        <Switch checked={persistKey} onCheckedChange={onChangePersistKey} />
        {persistLabel ?? tPair(lang, "使用系统加密保存密钥", "Save key with OS encryption")}
      </label>
    )}
  </>
);
