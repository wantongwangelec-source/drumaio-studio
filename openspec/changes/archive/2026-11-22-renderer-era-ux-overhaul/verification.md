# Verification

## 已验证（2026-11-08）

- `bunx tsc --noEmit`：0 错误。
- `bunx vitest run`：**314 测试全绿**（新增：ui/components 14 例、views 14 例含 palette/删除确认/搜索/onboarding 末步动作/走带/拖放区）。
- `node tools/test.mjs`：91 通过（零回归）。
- **打包 E2E**：`npm run dist` + `tools/smoke-package.mjs` 渲染器模式 `packaged: true` 启动成功（GPU exit_code=34 为无 GPU 环境无害输出）。

## 设计原则落地对照

### 交互四要素
- **可供性**：Button variant 分级（primary 填充/默认描边/ghost/danger）；拖放区虚线框+悬浮高亮；卡片整卡可点（cursor+hover 边框）。
- **意符**：IconButton 强制 `tip`（aria-label + data-tip 视觉 tooltip）；快捷键 Kbd 徽标（Palette 行、工具条 tooltip、输入提示面板）；曲库 DMO Badge。
- **约束**：删除走 danger Modal 二次确认；AI 未配置时分析按钮禁用（灰化可见）；removeBar 在 1 小节时禁用；导入只接受合法格式（Badge 明示）。
- **反馈**：ToastProvider 全局反馈（保存成功/导出失败）；状态栏实时光标/时间码/当前鼓件徽标；hover/active/focus 三态 + 120/180ms 动效。

### 简约至上
- **删除**：曲库行 4 按钮 → 整卡打开 + hover 删除；状态栏只留关键信息。
- **组织**：工具条分组（时值段选/技法/结构/历史/文件）分隔符隔开；三栏工作区按"输入→谱面→参考"动线。
- **隐藏**：hover 显现行操作；输入提示面板默认折叠；导出三格式收进菜单。
- **转移**：Palette 点选 ↔ 字母键（字母键输入同步 Palette 高亮）；tooltip 显示快捷键。

### Photoshop 式布局
- Rail 左导航（60px 图标+文字）+ 标题栏（文档名+脏标记●）+ 全屏工作区。
- 编辑器三栏：Palette 208px / 中央（工具条 38px → 谱面 → 状态栏 26px）/ 结构面板 240px。
- 深色主打 + 浅色同构主题，8px 网格、紧凑专业密度。

### Apple 风格图标
- 24 viewBox、stroke 1.8、round cap/join 统一线形图标 30 个；鼓件几何图标（kick 圆环/snare 鼓腔/hi-hat 双盘/镲片斜椭圆/tom+支架）与 kit id 自动映射。

## 自审记录（发现并已修复）

1. **EditorView 导出失败仍用 window.alert**——与 Toast 反馈系统不一致，改 useToast。
2. **RTL 选择器失效三类**：hover 隐藏操作对 `getByRole` 不可见（删除按钮加稳定 testid）；同名主操作按钮多处出现（Rail/主操作区加 testid）；onboarding 动作与 Rail 同名（断言限定 dialog 内）。
3. **RehearseView 三元分支类型收窄**导致 `state === "playing"` 比较报错——简化为三按钮常驻 + disabled 约束（同时更符合"禁用可见"原则）。
4. **OnboardingOverlay 相对路径错误**（`../primitives` → `../ui/primitives`）。

## 行为兼容

- 编辑器键盘流（时值数字键/鼓件字母键/G/A/→）零变化；字母键输入会同步 Palette 选中（新增 Enter 插入 Palette 乐器）。
- 曲库种子化/onboarding 标记、导出三格式、导入门控、旧库迁移等行为测试全部保留并适配新选择器。

## 如实记录

以下三项"留待迭代"事项已于同日完成（317 vitest 全绿）：

- ✅ **主题切换图标语义**：新增 sun/moon 图标，深色主题显示太阳（切浅色）、浅色显示月亮（切深色），tooltip 相应区分。
- ✅ **结构面板拍号/速度编辑**：MeterTempoPanel 接入既有命令层 setMeter/setTempo（P3 已实现，此前无 UI）；作用位置=光标小节，Enter 或按钮提交，Toast 反馈，可撤销（快照栈）。拍号变更后 rebuildAll 重算全部声部容量，非法值（非 2 的幂分母等）由 CommandError 拒绝并以 danger toast 反馈。
- ✅ **Menu 键盘导航（ARIA menu pattern）**：打开时焦点落首项，↑/↓ 在可用条目间循环（跳过禁用项），Home/End 跳两端，ESC/外点关闭；测试锁定焦点行为。
- ⏳ 视觉走查基于 DOM 结构与样式审查（无截图工具），像素级细节（图标光学对齐）仍需真机目检确认。
