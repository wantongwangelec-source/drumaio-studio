export type SkillCategoryId =
  | "review"
  | "audio-models"
  | "notation-arrange"
  | "workflow-export"
  | "workbench"
  | "custom";

export interface SkillCategoryDef {
  id: SkillCategoryId;
  zh: string;
  en: string;
}

export interface SkillPresetDef {
  id: "minimal" | "standard" | "full";
  zh: string;
  en: string;
  descZh: string;
  descEn: string;
  skills: string[];
}

export const CORE_TOOL_COUNT = 16;

export const SKILL_CATEGORIES: SkillCategoryDef[] = [
  { id: "review", zh: "审校与扒谱方法", en: "Review & Transcription" },
  { id: "audio-models", zh: "音频分轨与识谱模型", en: "Audio & Model Pipelines" },
  { id: "notation-arrange", zh: "编曲与记谱规则", en: "Notation & Arrangement" },
  { id: "workflow-export", zh: "练习、音色与导出", en: "Practice, Mix & Export" },
  { id: "workbench", zh: "工作台定制", en: "Workbench Customization" },
  { id: "custom", zh: "我的自定义", en: "Custom" },
];

export const SKILL_META: Record<string, { category: SkillCategoryId; unlocksTools: string[] }> = {
  "drum-score-review": {
    category: "review",
    unlocksTools: ["check_score", "review_layers"],
  },
  "drum-transcription-method": {
    category: "review",
    unlocksTools: ["check_score", "review_layers", "match_groove", "suggest_sticking", "simplify_score"],
  },
  "arrangement-proofreading": {
    category: "review",
    unlocksTools: ["check_score", "match_groove", "suggest_sticking"],
  },
  "exact-restoration": {
    category: "review",
    unlocksTools: ["check_score"],
  },
  "audio-stem-analysis": {
    category: "audio-models",
    unlocksTools: [
      "manage_stems",
      "compare_score_audio",
      "get_bar_evidence",
      "judge_strokes",
      "analyze_timbre",
      "align_song_tempo",
    ],
  },
  "video-transcription-workflow": {
    category: "audio-models",
    unlocksTools: ["get_capabilities", "fetch_video_url", "process_video", "align_song_tempo"],
  },
  "drum-groove-arrange": {
    category: "notation-arrange",
    unlocksTools: [
      "list_rhythm_packs",
      "create_draft_song",
      "check_score",
      "match_groove",
      "suggest_sticking",
      "simplify_score",
    ],
  },
  "drum-notation-articulation": {
    category: "notation-arrange",
    unlocksTools: ["check_score", "suggest_sticking"],
  },
  "practice-coach-setup": {
    category: "workflow-export",
    unlocksTools: ["configure_practice", "manage_stems"],
  },
  "sound-mix-and-recording": {
    category: "workflow-export",
    unlocksTools: ["configure_drum_kit", "control_workbench_view"],
  },
  "score-format-export": {
    category: "workflow-export",
    unlocksTools: [
      "convert_song_info",
      "export_song",
      "manage_lan_share",
      "control_workbench_view",
      "create_draft_song",
      "rename_song",
      "delete_song",
      "restore_song_original",
    ],
  },
  "workbench-customize": {
    category: "workbench",
    unlocksTools: [
      "control_workbench_view",
      "get_ui_spec",
      "patch_ui_spec",
      "list_ui_history",
      "rollback_ui_spec",
      "reset_ui_spec",
      "save_user_skill",
      "delete_user_skill",
    ],
  },
};

export const SKILL_PRESETS: SkillPresetDef[] = [
  {
    id: "minimal",
    zh: "极简",
    en: "Minimal",
    descZh: "强多模态模型 · 仅客观数据/频谱/原音视频与编辑",
    descEn: "Strong multimodal · objective data, spectrogram, raw media & edit",
    skills: [],
  },
  {
    id: "standard",
    zh: "标准",
    en: "Standard",
    descZh: "均衡 · 加审校/记谱/编曲方法与规则辅助",
    descEn: "Balanced · adds review/notation rules & arrangement helpers",
    skills: ["drum-score-review", "drum-notation-articulation", "drum-groove-arrange"],
  },
  {
    id: "full",
    zh: "完整",
    en: "Full",
    descZh: "弱/非多模态模型 · 再开放分轨/对账/自动测速/识谱",
    descEn: "Weaker / non-multimodal · unlocks stems, compare & ML pipelines",
    skills: [
      "drum-score-review",
      "drum-transcription-method",
      "arrangement-proofreading",
      "exact-restoration",
      "audio-stem-analysis",
      "video-transcription-workflow",
      "drum-notation-articulation",
      "drum-groove-arrange",
    ],
  },
];

export function skillCategoryOf(skillId: string, origin: string): SkillCategoryId {
  if (origin === "user" && !SKILL_META[skillId]) return "custom";
  return SKILL_META[skillId]?.category ?? "custom";
}

export function countUnlockedTools(activeSkills: string[]): number {
  const unlocked = new Set<string>();
  for (const id of activeSkills) {
    const meta = SKILL_META[id];
    if (!meta) continue;
    for (const tool of meta.unlocksTools) unlocked.add(tool);
  }
  return CORE_TOOL_COUNT + unlocked.size;
}

export function detectActivePreset(activeSkills: string[]): SkillPresetDef["id"] | "custom" {
  const activeSet = new Set(activeSkills);
  for (const preset of SKILL_PRESETS) {
    if (
      preset.skills.length === activeSet.size &&
      preset.skills.every((id) => activeSet.has(id))
    ) {
      return preset.id;
    }
  }
  return "custom";
}
