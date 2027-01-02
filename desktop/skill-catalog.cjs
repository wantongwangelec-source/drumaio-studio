'use strict';

/**
 * Pure objective, raw multimodal, spectrogram, and consolidated editing/playback tools
 * that are always exposed to the Agent even with zero constraint skills enabled.
 */
const CORE_TOOL_NAMES = Object.freeze([
  'get_workbench_state',
  'list_songs',
  'open_song',
  'get_song',
  'get_song_media',
  'get_bar_images',
  'get_pdf_pages',
  'get_song_media_excerpt',
  'get_bar_spectrogram',
  'get_job_status',
  'edit_score_notes',
  'edit_score_structure',
  'manage_score_history',
  'set_playback',
  'list_skills',
  'read_skill',
]);

const SKILL_CATEGORIES = Object.freeze([
  { id: 'review', zh: '审校与扒谱方法', en: 'Review & Transcription' },
  { id: 'audio-models', zh: '音频分轨与识谱模型', en: 'Audio & Model Pipelines' },
  { id: 'notation-arrange', zh: '编曲与记谱规则', en: 'Notation & Arrangement' },
  { id: 'workflow-export', zh: '练习、音色与导出', en: 'Practice, Mix & Export' },
  { id: 'workbench', zh: '工作台定制', en: 'Workbench Customization' },
  { id: 'custom', zh: '我的自定义', en: 'Custom' },
]);

/**
 * Maps each built-in skill to its UI category and the non-core tools it unlocks.
 * Heuristic rules, error-prone ML models (Demucs/ADTOF/OMR), and auxiliary panels
 * stay hidden unless the user enables a matching skill.
 */
const SKILL_META = Object.freeze({
  'drum-score-review': Object.freeze({
    category: 'review',
    unlocksTools: Object.freeze(['check_score', 'review_layers']),
  }),
  'drum-transcription-method': Object.freeze({
    category: 'review',
    unlocksTools: Object.freeze(['check_score', 'review_layers', 'match_groove', 'suggest_sticking', 'simplify_score']),
  }),
  'arrangement-proofreading': Object.freeze({
    category: 'review',
    unlocksTools: Object.freeze(['check_score', 'match_groove', 'suggest_sticking']),
  }),
  'exact-restoration': Object.freeze({
    category: 'review',
    unlocksTools: Object.freeze(['check_score']),
  }),
  'audio-stem-analysis': Object.freeze({
    category: 'audio-models',
    unlocksTools: Object.freeze([
      'manage_stems',
      'compare_score_audio',
      'get_bar_evidence',
      'judge_strokes',
      'analyze_timbre',
      'align_song_tempo',
    ]),
  }),
  'video-transcription-workflow': Object.freeze({
    category: 'audio-models',
    unlocksTools: Object.freeze(['get_capabilities', 'fetch_video_url', 'process_video', 'align_song_tempo']),
  }),
  'drum-groove-arrange': Object.freeze({
    category: 'notation-arrange',
    unlocksTools: Object.freeze([
      'list_rhythm_packs',
      'create_draft_song',
      'check_score',
      'match_groove',
      'suggest_sticking',
      'simplify_score',
    ]),
  }),
  'drum-notation-articulation': Object.freeze({
    category: 'notation-arrange',
    unlocksTools: Object.freeze(['check_score', 'suggest_sticking']),
  }),
  'practice-coach-setup': Object.freeze({
    category: 'workflow-export',
    unlocksTools: Object.freeze(['configure_practice', 'manage_stems']),
  }),
  'sound-mix-and-recording': Object.freeze({
    category: 'workflow-export',
    unlocksTools: Object.freeze(['configure_drum_kit', 'control_workbench_view']),
  }),
  'score-format-export': Object.freeze({
    category: 'workflow-export',
    unlocksTools: Object.freeze([
      'convert_song_info',
      'export_song',
      'manage_lan_share',
      'control_workbench_view',
      'create_draft_song',
      'rename_song',
      'delete_song',
      'restore_song_original',
    ]),
  }),
  'workbench-customize': Object.freeze({
    category: 'workbench',
    unlocksTools: Object.freeze([
      'control_workbench_view',
      'get_ui_spec',
      'patch_ui_spec',
      'list_ui_history',
      'rollback_ui_spec',
      'reset_ui_spec',
      'save_user_skill',
      'delete_user_skill',
    ]),
  }),
});

const SKILL_PRESETS = Object.freeze([
  {
    id: 'minimal',
    zh: '极简',
    en: 'Minimal',
    descZh: '强多模态模型 · 仅客观数据/频谱/原音视频与编辑',
    descEn: 'Strong multimodal · objective data, spectrogram, raw media & edit',
    skills: Object.freeze([]),
  },
  {
    id: 'standard',
    zh: '标准',
    en: 'Standard',
    descZh: '均衡 · 加审校/记谱/编曲方法与规则辅助',
    descEn: 'Balanced · adds review/notation rules & arrangement helpers',
    skills: Object.freeze(['drum-score-review', 'drum-notation-articulation', 'drum-groove-arrange']),
  },
  {
    id: 'full',
    zh: '完整',
    en: 'Full',
    descZh: '弱/非多模态模型 · 再开放分轨/对账/自动测速/识谱',
    descEn: 'Weaker / non-multimodal · unlocks stems, compare & ML pipelines',
    skills: Object.freeze([
      'drum-score-review',
      'drum-transcription-method',
      'arrangement-proofreading',
      'exact-restoration',
      'audio-stem-analysis',
      'video-transcription-workflow',
      'drum-notation-articulation',
      'drum-groove-arrange',
    ]),
  },
]);

const CORE_SET = new Set(CORE_TOOL_NAMES);

/** Resolve all tool names unlocked by the provided active skill IDs. */
function resolveAllowedTools(activeSkills, allToolNames) {
  const allowed = new Set(CORE_TOOL_NAMES);
  if (Array.isArray(activeSkills)) {
    for (const skillId of activeSkills) {
      const meta = SKILL_META[skillId];
      if (!meta) continue;
      for (const toolName of meta.unlocksTools) allowed.add(toolName);
    }
  }
  if (Array.isArray(allToolNames)) {
    const valid = new Set(allToolNames);
    for (const name of [...allowed]) {
      if (!valid.has(name)) allowed.delete(name);
    }
  }
  return allowed;
}

/** Built-in skills that unlock a given gated tool. */
function requiredSkillsForTool(toolName) {
  if (CORE_SET.has(toolName)) return [];
  const owners = [];
  for (const [skillId, meta] of Object.entries(SKILL_META)) {
    if (meta.unlocksTools.includes(toolName)) owners.push(skillId);
  }
  return owners;
}

module.exports = {
  CORE_TOOL_NAMES,
  SKILL_CATEGORIES,
  SKILL_META,
  SKILL_PRESETS,
  resolveAllowedTools,
  requiredSkillsForTool,
};
