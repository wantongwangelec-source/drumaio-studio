import React from "react";
import { ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import { tPair, type Lang } from "../../i18n";
import { Badge, Button, Input, TabsContent, Textarea } from "../../ui";
import type { SkillRecord } from "../../ui-overlay/types";
import {
  countUnlockedTools,
  detectActivePreset,
  SKILL_CATEGORIES,
  SKILL_META,
  SKILL_PRESETS,
  skillCategoryOf,
} from "./skillCatalog";

export interface SkillsTabProps {
  lang: Lang;
  skills: SkillRecord[];
  activeSkills: string[];
  inspectedSkill: SkillRecord | null;
  confirmDeleteSkillId: string | null;
  skillFormOpen: boolean;
  skillAdvancedOpen: boolean;
  skillIdDraft: string;
  skillNameDraft: string;
  skillDescDraft: string;
  skillTagsDraft: string;
  skillBodyDraft: string;
  onInspectSkill: (skill: SkillRecord) => void;
  onToggleSkillActive: (skillId: string) => void;
  onApplyPreset?: (skills: string[]) => void;
  onEditSkillInForm: (skill: SkillRecord) => void;
  onDeleteUserSkill: (skillId: string) => void;
  onOpenNewSkillForm: () => void;
  onToggleAdvanced: () => void;
  onChangeSkillId: (value: string) => void;
  onChangeSkillName: (value: string) => void;
  onChangeSkillDesc: (value: string) => void;
  onChangeSkillTags: (value: string) => void;
  onChangeSkillBody: (value: string) => void;
  onFillExample: () => void;
  onSaveUserSkill: () => void;
  onResetSkillForm: () => void;
}

export const SkillsTab: React.FC<SkillsTabProps> = ({
  lang,
  skills,
  activeSkills,
  inspectedSkill,
  confirmDeleteSkillId,
  skillFormOpen,
  skillAdvancedOpen,
  skillIdDraft,
  skillNameDraft,
  skillDescDraft,
  skillTagsDraft,
  skillBodyDraft,
  onInspectSkill,
  onToggleSkillActive,
  onApplyPreset,
  onEditSkillInForm,
  onDeleteUserSkill,
  onOpenNewSkillForm,
  onToggleAdvanced,
  onChangeSkillId,
  onChangeSkillName,
  onChangeSkillDesc,
  onChangeSkillTags,
  onChangeSkillBody,
  onFillExample,
  onSaveUserSkill,
  onResetSkillForm,
}) => {
  const activePresetId = detectActivePreset(activeSkills);
  const unlockedCount = countUnlockedTools(activeSkills);
  const grouped = SKILL_CATEGORIES.map((cat) => ({
    cat,
    items: skills.filter((s) => skillCategoryOf(s.id, s.origin) === cat.id),
  })).filter((g) => g.items.length > 0);
  return (
  <TabsContent value="skills">
    <div className="wb-agent-section">
      <div className="wb-agent-ctx-head">
        <p className="wb-note" style={{ margin: 0 }}>
          {tPair(
            lang,
            "仅纯客观数据、频谱与原始音视频默认开放；判断/模型类工具按技能包解锁。",
            "Only objective data, spectrogram & raw media stay always open; heuristic/ML tools unlock with skills.",
          )}
        </p>
        <Badge>{tPair(lang, `${unlockedCount} 工具`, `${unlockedCount} tools`)}</Badge>
      </div>

      {onApplyPreset && (
        <div className="wb-skill-presets" role="group" aria-label={tPair(lang, "快速档位预设", "Quick tier presets")}>
          {SKILL_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`wb-skill-preset-btn${activePresetId === preset.id ? " active" : ""}`}
              title={tPair(lang, preset.descZh, preset.descEn)}
              onClick={() => onApplyPreset(preset.skills)}
            >
              <strong>{tPair(lang, preset.zh, preset.en)}</strong>
              <span>{tPair(lang, `${preset.skills.length} 技能`, `${preset.skills.length}`)}</span>
            </button>
          ))}
        </div>
      )}

      {grouped.length > 0 && (
        <div className="wb-skills-list">
          {grouped.map(({ cat, items }) => (
            <div key={cat.id} className="wb-skill-cat-group">
              <div className="wb-skill-cat-title">{tPair(lang, cat.zh, cat.en)}</div>
              {items.map((skill) => {
                const isActive = activeSkills.includes(skill.id);
                const toolDelta = SKILL_META[skill.id]?.unlocksTools.length ?? 0;
                return (
                  <div key={skill.id} className="wb-skill-item">
                    <div className="wb-toolbar-row">
                      <Button size="xs" onClick={() => onInspectSkill(skill)}>
                        {skill.name}
                      </Button>
                      <Badge variant={skill.origin === "builtin" ? "ok" : "default"}>
                        {skill.origin === "builtin"
                          ? tPair(lang, "内置", "Built-in")
                          : tPair(lang, "自定义", "Custom")}
                      </Badge>
                      {toolDelta > 0 && <Badge>+{toolDelta}</Badge>}
                      {skill.shadowsBuiltin && (
                        <Badge variant="warn">
                          {tPair(lang, "覆盖内置", "shadows builtin")}
                        </Badge>
                      )}
                      <Button
                        size="xs"
                        variant="toggle"
                        active={isActive}
                        onClick={() => onToggleSkillActive(skill.id)}
                      >
                        {isActive
                          ? tPair(lang, "停用", "Deactivate")
                          : tPair(lang, "启用", "Activate")}
                      </Button>
                      {skill.origin === "user" && (
                        <>
                          <Button size="xs" onClick={() => onEditSkillInForm(skill)}>
                            {tPair(lang, "编辑", "Edit")}
                          </Button>
                          <Button
                            size="xs"
                            variant="danger"
                            onClick={() => onDeleteUserSkill(skill.id)}
                          >
                            <Trash2 size={11} aria-hidden="true" />
                            {confirmDeleteSkillId === skill.id
                              ? tPair(lang, "确认删除", "Confirm delete")
                              : tPair(lang, "删除", "Delete")}
                          </Button>
                        </>
                      )}
                    </div>
                    {skill.description && <p className="wb-note">{skill.description}</p>}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {inspectedSkill && (
        <div className="wb-skill-inspector">
          <div className="wb-toolbar-row">
            <strong>{inspectedSkill.name}</strong>
            <Badge>{inspectedSkill.id}</Badge>
          </div>
          {inspectedSkill.tags.length > 0 && (
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {inspectedSkill.tags.map((tag) => (
                <Badge key={tag}>{tag}</Badge>
              ))}
            </div>
          )}
          <pre className="wb-pre">{inspectedSkill.body || ""}</pre>
        </div>
      )}

      {!skillFormOpen ? (
        <Button size="sm" onClick={onOpenNewSkillForm}>
          <Plus size={13} aria-hidden="true" />
          {tPair(lang, "新建自定义技能", "New Custom Skill")}
        </Button>
      ) : (
        <div className="wb-skill-form">
          <div className="wb-toolbar-row" style={{ justifyContent: "space-between" }}>
            <strong>{tPair(lang, "新建自定义技能", "Custom Skill")}</strong>
            <Button size="xs" variant="ghost" onClick={onFillExample}>
              {tPair(lang, "填入示例", "Use Example")}
            </Button>
          </div>
          <label className="wb-form-label">
            {tPair(lang, "技能名称", "Skill Name")}
            <Input
              type="text"
              aria-label={tPair(lang, "技能名称", "Skill Name")}
              placeholder={tPair(lang, "例如：检查底鼓与军鼓对齐", "e.g., Check kick & snare pocket")}
              value={skillNameDraft}
              onChange={(e) => onChangeSkillName(e.target.value)}
            />
          </label>
          <label className="wb-form-label">
            {tPair(lang, "告诉 AI 怎么做", "Instructions for AI")}
            <Textarea
              rows={4}
              aria-label={tPair(lang, "技能正文", "Skill Body")}
              placeholder={tPair(
                lang,
                "用普通话写出希望 AI 遵循的步骤，例如：每次分析前先检查连音与休止符。",
                "Describe in plain words what the AI should check or do…",
              )}
              value={skillBodyDraft}
              onChange={(e) => onChangeSkillBody(e.target.value)}
            />
          </label>
          <Button
            size="xs"
            variant="ghost"
            style={{ alignSelf: "flex-start" }}
            onClick={onToggleAdvanced}
          >
            {skillAdvancedOpen ? <ChevronDown size={11} aria-hidden="true" /> : <ChevronRight size={11} aria-hidden="true" />}
            {tPair(lang, "更多选项（ID、简介、标签）", "More options")}
          </Button>
          {skillAdvancedOpen && (
            <>
              <label className="wb-form-label">
                {tPair(lang, "技能 ID", "Skill ID")}
                <Input
                  type="text"
                  aria-label={tPair(lang, "技能 ID", "Skill ID")}
                  placeholder="my-custom-skill"
                  value={skillIdDraft}
                  onChange={(e) => onChangeSkillId(e.target.value)}
                />
              </label>
              <label className="wb-form-label">
                {tPair(lang, "技能描述", "Skill Description")}
                <Input
                  type="text"
                  aria-label={tPair(lang, "技能描述", "Skill Description")}
                  value={skillDescDraft}
                  onChange={(e) => onChangeSkillDesc(e.target.value)}
                />
              </label>
              <label className="wb-form-label">
                {tPair(lang, "标签", "Skill Tags")}
                <Input
                  type="text"
                  aria-label={tPair(lang, "标签", "Skill Tags")}
                  placeholder="groove, rock"
                  value={skillTagsDraft}
                  onChange={(e) => onChangeSkillTags(e.target.value)}
                />
              </label>
            </>
          )}
          <div className="wb-toolbar-row">
            <Button variant="primary" size="sm" onClick={onSaveUserSkill}>
              {tPair(lang, "保存技能", "Save Skill")}
            </Button>
            <Button size="sm" variant="ghost" onClick={onResetSkillForm}>
              {tPair(lang, "取消", "Cancel")}
            </Button>
          </div>
        </div>
      )}
    </div>
  </TabsContent>
  );
};
