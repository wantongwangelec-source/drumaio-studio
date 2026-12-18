# Change: 记谱引擎 —— 鼓谱布局层与只读渲染（打印 PDF）

## Why

Score Core（P1）已有乐谱模型，但没有专业排版：自动小节宽度、系统换行、符杠、连音括号、反复/跳房子绘制、多小节休止与打印级分页。这是"编辑器要有 GP 级输入"与"教材打印"的共同底座。此为 [docs/PROGRAM.md](../../../docs/PROGRAM.md) 阶段 P2。

## What Changes

- 新增 `src/engraving/`（TS，VexFlow 5 只作绘制底座）：
  - 纯排版规划层（可完全离线测试）：时值→宽度档、小节密度估宽、系统折行（贪心适配给定版心宽度）、符杠分组（按拍窗口）、连音括号计划、多小节休止归组、反复/跳房子/段落标记、速度/力度/排练记号标注计划、A4 分页；
  - VexFlow 渲染层：打击乐谱号、按乐器 notehead 类型绘制（filled/x/circle/circle-x/diamond）、鬼音括号（Parenthesis）、重音/滚奏修饰、符杆手文本、谱表线位精确映射（沿用 DRUM_NOTATION 阶梯）、非标准时值吸附标准时值并出 warnings（模型时值保持精确）；
  - 输出：每页 SVG + 命中测试区域（每个符头 x/y 与 bar/q/instrument 映射，供 P3 点谱面编辑）；
  - 打印：打印样式表 + 分页结构，浏览器打印即 PDF（与现行 studio 打印路径同源）。
- 明确不含：编辑交互（P3）、回放（P4）、UI 集成（P6）。

## Impact

- 影响的规范：新增 `engraving` capability。
- 影响的代码：新增 `src/engraving/` 与 jsdom 渲染冒烟测试；VexFlow 已是依赖，无新运行时依赖。
- 风险控制：纯函数规划层无 DOM 依赖；渲染层经 jsdom 冒烟验证；不影响现有 app。
