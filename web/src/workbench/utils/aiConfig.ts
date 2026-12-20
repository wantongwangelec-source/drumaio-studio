import { tPair, type Lang } from "../i18n";
import type {
  AgentCliPreset,
  AgentPublicSettings,
  DetectedLocalCli,
} from "../ui-overlay/types";
import type { AISettings } from "../api/desktopBridge";

export type AIProviderMode = "api" | "local-cli";

export const AI_CLI_PRESETS: AgentCliPreset[] = [
  "claude",
  "codex",
  "agy",
  "gemini",
  "opencode",
  "qwen",
  "kimi",
  "codebuddy",
  "iflow",
  "qodercli",
  "custom",
];

export function formatCliPresetLabel(preset: AgentCliPreset, lang: Lang): string {
  const labels: Record<AgentCliPreset, string> = {
    claude: "Claude CLI",
    codex: "Codex CLI",
    agy: "Antigravity CLI",
    gemini: "Gemini CLI",
    opencode: "OpenCode CLI",
    qwen: "Qwen Code",
    kimi: "Kimi CLI",
    codebuddy: "CodeBuddy",
    iflow: "iFlow CLI",
    qodercli: "Qoder CLI",
    custom: tPair(lang, "自定义 CLI", "Custom CLI"),
  };
  return labels[preset] || `CLI · ${preset}`;
}

export function formatCliEngineSummary(
  preset: AgentCliPreset,
  cliModel: string | undefined,
  cliEffort: string | undefined,
  lang: Lang,
): string {
  const parts = [formatCliPresetLabel(preset, lang)];
  const model = (cliModel || "").trim();
  const effort = (cliEffort || "").trim();
  if (model) parts.push(model);
  if (effort) parts.push(effort);
  return parts.join(" · ");
}

export function isLocalCliConfigured(
  agentSettings: AgentPublicSettings | null | undefined,
  detectedClis: DetectedLocalCli[] = [],
): boolean {
  if (!agentSettings) return false;
  if (agentSettings.cliPreset === "custom") {
    return Boolean(agentSettings.cliCommand.trim());
  }
  if (agentSettings.cliCommand.trim()) return true;
  const resolved = resolvePreferredCliPreset(agentSettings, detectedClis);
  return detectedClis.some((cli) => cli.id === resolved && cli.available);
}

export function isAIReady(params: {
  preferredProvider?: AIProviderMode | null;
  aiSettings: AISettings;
  agentSettings?: AgentPublicSettings | null;
  detectedClis?: DetectedLocalCli[];
}): boolean {
  const effectiveProvider = resolveEffectiveAIProvider(params);
  if (effectiveProvider === "local-cli") {
    return isLocalCliConfigured(params.agentSettings, params.detectedClis);
  }
  return Boolean(params.aiSettings.endpoint.trim() && params.aiSettings.model.trim());
}

export function resolvePreferredCliPreset(
  agentSettings: AgentPublicSettings | null | undefined,
  detectedClis: DetectedLocalCli[] = [],
): AgentCliPreset {
  const configured = agentSettings?.cliPreset;
  if (configured === "custom") return "custom";
  if (agentSettings?.cliCommand.trim() && configured) return configured;
  if (configured && detectedClis.some((cli) => cli.id === configured && cli.available)) {
    return configured;
  }
  const firstAvailable = detectedClis.find(
    (cli) => cli.available && AI_CLI_PRESETS.includes(cli.id as AgentCliPreset),
  );
  if (firstAvailable) {
    return firstAvailable.id as AgentCliPreset;
  }
  return configured || "claude";
}

export function resolveEffectiveAIProvider(params: {
  preferredProvider?: AIProviderMode | null;
  aiSettings: AISettings;
  agentSettings?: AgentPublicSettings | null;
  detectedClis?: DetectedLocalCli[];
}): AIProviderMode {
  const { preferredProvider, aiSettings, agentSettings, detectedClis = [] } = params;
  if (preferredProvider === "api" || preferredProvider === "local-cli") {
    return preferredProvider;
  }
  if (agentSettings?.provider === "local-cli") {
    return "local-cli";
  }
  if (aiSettings.endpoint.trim() && aiSettings.model.trim()) {
    return "api";
  }
  if (isLocalCliConfigured(agentSettings, detectedClis) || detectedClis.some((cli) => cli.available)) {
    return "local-cli";
  }
  return "api";
}
