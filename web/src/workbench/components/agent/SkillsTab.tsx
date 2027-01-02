import React from "react";
import { ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import { tPair, type Lang } from "../../i18n";
import { Badge, Button, Input, TabsContent, Textarea } from "../../ui";
import type { SkillRecord } from "../../ui-overlay/types";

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
}) => (
  <TabsContent value="skills">
    <div className="wb-agent-section">
      <p className="wb-note">
        {tPair(
          lang,
          "技能相当于给 AI 的专项工作提示。开启需要的技能即可在对话中生效，内置技能已开箱即用。",
          "Skills are ready-made instructions for the AI. Toggle them on to apply automatically in Chat.",
        )}
      </p>

      {skills.length > 0 && (
        <div className="wb-skills-list">
          {skills.map((skill) => {
            const isActive = activeSkills.includes(skill.id);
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
