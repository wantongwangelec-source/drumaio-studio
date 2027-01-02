import React from "react";
import { Compass } from "lucide-react";
import { tPair, tr, type Lang } from "../i18n";
import { Button, Kbd, ModalDialog } from "../ui";

export interface ShortcutsModalProps {
  open: boolean;
  lang: Lang;
  onClose: () => void;
  onStartTour?: () => void;
}

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, lang, onClose, onStartTour }) => {
  if (!open) return null;

  const groups: Array<{ title: string; items: Array<[string, string]> }> = [
    {
      title: tPair(lang, "光标与选择", "Navigation & Selection"),
      items: [
        ["← ↑ ↓ →", tPair(lang, "移动网格焦点（跨小节自动衔接）", "Move grid focus (wraps across bars)")],
        ["Tab / Shift+Tab", tPair(lang, "按拍向前 / 向后跳格", "Jump forward / back 1 beat")],
        ["[ / ]", tPair(lang, "跳转到上一小节 / 下一小节", "Previous / next bar")],
        ["Home / End", tPair(lang, "小节首格 / 末格（Ctrl 跳全曲首尾）", "Bar start / end (Ctrl: score start/end)")],
        ["Shift + ← ↑ ↓ → / 拖拽", tPair(lang, "矩形框选多个音符或连音区域", "Marquee select range across grid")],
      ],
    },
    {
      title: tPair(lang, "打谱与小节操作", "Note & Bar Editing"),
      items: [
        ["Enter / X", tPair(lang, "开关普通击打", "Toggle normal hit")],
        ["G / A / F / R", tPair(lang, "鬼音(32分) / 重音 / 倚音 / 滚奏（支持框选）", "Ghost (32nd) / Accent / Flam / Roll (batch)")],
        ["1 / 2 / 3 / 4", tPair(lang, "设为 普通 / 鬼音 / 重音 / 双32分", "Set Normal / Ghost / Accent / Double 32nd")],
        ["Delete / Backspace / 0", tPair(lang, "清除当前音符或框选内容", "Clear focused hit or marquee selection")],
        ["T / D", tPair(lang, "创建或切换连音 / 渐强渐弱力度", "Cycle tuplet / cresc-dim dynamics")],
        ["Ctrl+C / V / D", tPair(lang, "复制 / 粘贴 / 复制并插入本小节", "Copy / Paste / Duplicate bar")],
        ["Ctrl+Enter / Ctrl+Back", tPair(lang, "在后方插入空小节 / 删除当前小节", "Insert bar after / Delete active bar")],
        ["Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z", tPair(lang, "撤销 / 重做", "Undo / Redo")],
      ],
    },
    {
      title: tPair(lang, "播放、鼠标与桌面全局", "Transport, Mouse & Desktop"),
      items: [
        ["Space / P", tPair(lang, "播放或暂停 / 试听当前小节", "Play or pause / Audition current bar")],
        ["- / =", tPair(lang, "BPM -1 / +1（Shift 为 ±5）", "BPM -1 / +1 (Shift: ±5)")],
        ["Ctrl+K / Ctrl+S", tPair(lang, "打开命令面板 / 保存", "Open Command Palette / Save")],
        ["N / Shift+N", tPair(lang, "切换网格对齐五线谱 / 切换自然间距排版", "Toggle grid-aligned notation / Toggle natural spacing")],
        ["Ctrl+B / Ctrl+.", tPair(lang, "折叠曲库侧栏 / 打开 Agent 工作台", "Toggle library sidebar / Toggle Agent Dock")],
        ["Right-Click", tPair(lang, "格点 / 鼓件行名 / 小节标题 / 曲目卡均有右键菜单", "Context menus on cells, drum labels, bar headers, & songs")],
      ],
    },
  ];

  return (
    <ModalDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      id="shortcutsModal"
      wide
      title={tr(lang, "shortcutsTitle")}
      headerExtra={
        onStartTour ? (
          <Button
            id="shortcutsStartTourBtn"
            size="xs"
            variant="primary"
            onClick={() => {
              onClose();
              onStartTour();
            }}
          >
            <Compass size={12} aria-hidden="true" />
            {tr(lang, "guidedTour")}
          </Button>
        ) : undefined
      }
      closeLabel={tr(lang, "close")}
      ariaLabel={tr(lang, "shortcutsTitle")}
    >
      <div className="wb-shortcuts-grid">
        {groups.map((group) => (
          <section key={group.title} className="wb-shortcut-card">
            <h3>{group.title}</h3>
            <ul>
              {group.items.map(([keys, desc]) => (
                <li key={keys}>
                  <Kbd>{keys}</Kbd>
                  <span>{desc}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </ModalDialog>
  );
};
