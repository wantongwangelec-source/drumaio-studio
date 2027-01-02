import {
  CELL_ACCENT,
  CELL_GHOST,
  CELL_NORMAL,
  CELL_OFF,
  type CellState,
} from "../../drummer-shared/types/pattern";
import type { SongPayload } from "../api/client";
import { isChinese, type Lang } from "../i18n";

export interface BilingualText {
  zh: string;
  en: string;
}

export interface OnboardingHighlight {
  kbd?: string;
  text: BilingualText;
}

export interface OnboardingStepDef {
  id: string;
  /** Primary target element CSS selector for the spotlight highlight. */
  selector: string;
  /** Fallback selector when the primary selector is not mounted (e.g., when a song is already open). */
  fallbackSelector?: string;
  placement?: "bottom" | "top" | "right" | "left";
  /** Automatically opens a temporary starter groove if no user score is open. */
  needsScore?: boolean;
  /** Ensures the left Library sidebar is expanded during this step. */
  needsSidebar?: boolean;
  /** Returns from the temporary demo back to Home when stepping backward to step 1. */
  preferHomeWhenDemo?: boolean;
  /** Short chapter / functional area label shown as a pill. */
  category?: BilingualText;
  title: BilingualText;
  summary: BilingualText;
  highlights: OnboardingHighlight[];
  tryHint?: BilingualText;
}

export const TUTORIAL_DEMO_SOURCE = "tutorial_demo";

export function isTutorialDemoSong(song: SongPayload | null | undefined): boolean {
  return Boolean(song && song.source === TUTORIAL_DEMO_SOURCE);
}

/**
 * Built-in playable 2-bar rock groove used only when a brand-new user walks through the
 * onboarding tutorial with an empty library. Lives purely in memory and never touches disk.
 */
export function createStarterGrooveSong(lang: Lang): SongPayload {
  const drums = [
    "Crash 1",
    "Hi-Hat Open",
    "Hi-Hat Closed",
    "Ride",
    "Tom 1",
    "Snare",
    "Tom 2",
    "Tom 3",
    "Kick",
  ];
  const total = 2;
  const cpb = 16;
  const grid: CellState[][] = drums.map(() => Array<CellState>(total * cpb).fill(CELL_OFF));
  const set = (drum: string, bar: number, cell: number, state: CellState = CELL_NORMAL) => {
    const idx = drums.indexOf(drum);
    if (idx >= 0) grid[idx][bar * cpb + cell] = state;
  };

  // Bar 1: Classic rock groove (Crash 1 on downbeat, 8th Hi-Hat, Kick 1/3/3&, Snare 2/4 + ghost)
  set("Crash 1", 0, 0, CELL_ACCENT);
  for (const c of [2, 4, 6, 8, 10, 12]) set("Hi-Hat Closed", 0, c, CELL_NORMAL);
  set("Hi-Hat Open", 0, 14, CELL_NORMAL);
  set("Snare", 0, 4, CELL_ACCENT);
  set("Snare", 0, 7, CELL_GHOST);
  set("Snare", 0, 12, CELL_ACCENT);
  for (const c of [0, 8, 10]) set("Kick", 0, c, CELL_NORMAL);

  // Bar 2: Groove + classic 16th-note Snare -> Tom 1 -> Tom 2 -> Tom 3 fill on beats 3-4
  for (const c of [0, 2, 4, 6]) set("Hi-Hat Closed", 1, c, CELL_NORMAL);
  set("Snare", 1, 4, CELL_ACCENT);
  set("Kick", 1, 0, CELL_NORMAL);
  set("Kick", 1, 6, CELL_NORMAL);
  set("Snare", 1, 8, CELL_ACCENT);
  set("Snare", 1, 9, CELL_NORMAL);
  set("Tom 1", 1, 10, CELL_NORMAL);
  set("Tom 1", 1, 11, CELL_NORMAL);
  set("Tom 2", 1, 12, CELL_NORMAL);
  set("Tom 2", 1, 13, CELL_NORMAL);
  set("Tom 3", 1, 14, CELL_ACCENT);
  set("Tom 3", 1, 15, CELL_NORMAL);

  const label = isChinese(lang) ? "入门示例律动" : "Starter Rock Groove";
  return {
    name: label,
    drums,
    grid,
    total,
    ts: 4,
    meter: [4, 4],
    cellsPerBar: cpb,
    bpm: 108,
    offsetMs: 0,
    grooveFeel: "straight",
    barBpm: {},
    bars: [
      { bar: 1, imgBar: 1, img: false, mr: 0, ins: false, tuplets: [] },
      { bar: 2, imgBar: 2, img: false, mr: 0, ins: false, tuplets: [] },
    ],
    dynamics: [],
    systemBreaks: [],
    hasAudio: false,
    hasVideo: false,
    hasFullScore: false,
    source: TUTORIAL_DEMO_SOURCE,
    warnings: [],
    scoreTitle: label,
    subtitle: isChinese(lang) ? "新手引导交互预览（不写入曲库）" : "Interactive tutorial preview (in-memory)",
    author: "Drumaio Studio",
  };
}

export const ONBOARDING_STEPS: OnboardingStepDef[] = [
  {
    id: "import-hub",
    selector: ".wb-import-hub-panel",
    fallbackSelector: "#brandHome",
    placement: "bottom",
    preferHomeWhenDemo: true,
    category: { zh: "导入与新建", en: "Import & Create" },
    title: {
      zh: "欢迎使用 Drumaio · 1. 导入鼓谱、AI 扒谱与内置节奏起步",
      en: "Welcome to Drumaio · 1. Import, AI Transcribe & Built-in Rhythms",
    },
    summary: {
      zh: "无论你手里是谱文件、PDF、音视频、网页链接还是空白灵感，都可以从首页一键进入打谱流程。",
      en: "Start from any drum score, PDF, audio/video recording, URL, LAN transfer, or blank/built-in rhythm right here.",
    },
    highlights: [
      {
        text: {
          zh: "拖拽或上传 DMO / MIDI / MusicXML / Guitar Pro / PDF / 音视频；PDF 与视频支持透明选择「AI 视觉识谱」「本地 OMR」或「本地 ADT 听音扒谱」（绝不静默切换）",
          en: "Drop or upload DMO, MIDI, MusicXML, Guitar Pro, PDF, or audio/video—choose transparently between AI Vision, local OMR, or local ADT without silent fallback",
        },
      },
      {
        text: {
          zh: "点击「新建鼓谱」：顶部单行快速创建空白谱，下方按 6 大节奏包 / 50 章节浏览 471 条内置节奏，实时预览五线谱并循环试听",
          en: "Click New Score for a single-row blank score creator on top and 471 built-in rhythms (6 packs / 50 chapters) with live VexFlow preview and loop audition below",
        },
      },
      {
        text: {
          zh: "支持粘贴 B站 / YouTube 链接直接拉取，选择分析引擎后点「开始分析」自动去重关键帧并提取伴奏，也可点击下方「接收局域网鼓谱」收谱",
          en: "Paste video URLs to fetch directly, choose an engine and click Start Analysis (with automatic keyframe dedup & backing audio extraction), or receive scores over LAN",
        },
      },
    ],
    tryHint: {
      zh: "点击「下一步」将自动载入一段 2 小节入门摇滚律动（不写入曲库）；也可以随时点顶部步数（1 / 11）按目录直跳任意功能！",
      en: "Click Next to load a playable 2-bar Starter Rock Groove sandbox (in-memory), or click the step counter (1 / 11) anytime to jump straight to any topic.",
    },
  },
  {
    id: "grid-notation",
    selector: '.wb-bar-card[data-bar="1"]',
    fallbackSelector: "#bars",
    placement: "right",
    needsScore: true,
    category: { zh: "网格与记谱", en: "Grid & Notation" },
    title: {
      zh: "2. 鼓谱网格打谱、特殊音符与鼓件技法",
      en: "2. Interactive Drum Grid, Articulations & Drum Techniques",
    },
    summary: {
      zh: "上半部分是实时排版的五线谱，下半部分是 16 分音符网格；点格即发声、改格即出谱。",
      en: "Live VexFlow drum notation sits directly above the 16th-note grid—every edit updates notation and previews real kit samples immediately.",
    },
    highlights: [
      {
        kbd: "Click / 2×Click",
        text: {
          zh: "单击开关普通击打，双击循环切换 32 分音符（双 32 / 前 32 / 后 32），也支持数字键 1–4 快速写入",
          en: "Click to toggle hits, double-click to cycle 32nd-note subdivisions (double / first / second), or use keys 1–4",
        },
      },
      {
        kbd: "G / A / F / R",
        text: {
          zh: "长按、右键或快捷键设置鬼音 (G)、重音 (A)、倚音/装饰音 (F) 与滚奏 (R)，五线谱自动避让排版",
          en: "Set Ghost (G), Accent (A), Flam/Grace (F), and Roll (R) via right-click, long-press, or hotkeys with clean notation layout",
        },
      },
      {
        kbd: "Right-Click",
        text: {
          zh: "右键格点可添加专项鼓件技法：军鼓边击 (Rimshot)、交叉边击 (Cross-Stick)、叮叮镲帽、抓镲闷音、半开与脚踏踩镲",
          en: "Right-click any hit to assign drum techniques: Snare Rimshot, Cross-Stick, Ride Bell, Cymbal Choke, Half-Open & Pedal Hi-Hat",
        },
      },
    ],
    tryHint: {
      zh: "现在就可以直接点击或右键高亮小节里的任意格子，实时听鼓声并观察上方五线谱变化！",
      en: "Try clicking or right-clicking any cell in the highlighted bar right now to hear the drum and watch the notation update live!",
    },
  },
  {
    id: "tuplets-bar-edit",
    selector: '.wb-bar-card[data-bar="1"] .wb-bar-head',
    fallbackSelector: '.wb-bar-card[data-bar="1"]',
    placement: "right",
    needsScore: true,
    category: { zh: "连音与小节", en: "Tuplets & Bars" },
    title: {
      zh: "3. 框选连音、力度记号与单小节变拍/变速",
      en: "3. Marquee Tuplets, Dynamics & Per-Bar Meter / BPM",
    },
    summary: {
      zh: "支持精确分数连音、渐强渐弱力度，以及逐小节定制不同拍号与速度，轻松应对复杂变拍曲目。",
      en: "Author exact-time tuplets, crescendo/diminuendo hairpins, and bar-level meter or tempo changes for complex arrangements.",
    },
    highlights: [
      {
        kbd: "Shift+Drag / T / D",
        text: {
          zh: "按住 Shift 拖拽框选范围，使用悬浮操作条或按 T 创建三/五/六连音（可仅作用于选定鼓件行），按 D 添加渐强/渐弱力度",
          en: "Shift+Drag to marquee-select a span; press T for exact fractional tuplets (3/5/6, even row-scoped) or D for cresc/dim hairpins",
        },
      },
      {
        text: {
          zh: "鼠标悬停小节标题栏，可为当前小节单独设置「单小节拍号」（如 4/4 中插入 2/4）与「单小节 BPM」变速",
          en: "Hover any bar header to override that bar's individual time signature (mixed-meter pieces) or bar-specific BPM",
        },
      },
      {
        kbd: "P / Right-Click",
        text: {
          zh: "点击小节序号或按 P 单小节循环试听；右键小节头或点「…」可复制/粘贴/插删小节、设演奏强制换行",
          en: "Click a bar pill (or press P) to loop-audition that bar; right-click or open the bar menu to copy, paste, insert, delete, or add system breaks",
        },
      },
    ],
  },
  {
    id: "playback-tempo",
    selector: ".wb-toolbar-transport-row",
    fallbackSelector: "#play",
    placement: "bottom",
    needsScore: true,
    category: { zh: "播控与对齐", en: "Transport & Sync" },
    title: {
      zh: "4. 播控试听、拍号重排、摇摆律动与波形对齐",
      en: "4. Playback, Meter Reflow, Shuffle & Waveform Sync",
    },
    summary: {
      zh: "顶部播控条集中了拍点拍号、速度倍速、Shuffle 摇摆律动、鼓件偏移对齐与多通道混音。",
      en: "Control playback, lossless meter reflow, tempo/rate, shuffle feel, visual backing waveform alignment, and channel mix in one strip.",
    },
    highlights: [
      {
        kbd: "Space / - / =",
        text: {
          zh: "点击左侧拍点可无损重排全局拍号（如 4/4 → 6/8）；滚轮或 -/= 调 BPM，左右箭头切 0.25x–2.0x 倍速，伴奏曲支持一键「自动测速」",
          en: "Click Beat Dots to reflow global meter losslessly; tune BPM (-/= or wheel), step 0.25x–2.0x rate, or auto-detect tempo from backing audio",
        },
      },
      {
        text: {
          zh: "律动支持「直拍 / Shuffle (2:1)」切换（播放试听与 MIDI 导出同步生效），开启「跟随」自动滚动到当前小节",
          en: "Switch between Straight and Shuffle (2:1) feel (applied to both audition playback and MIDI export) and enable Follow Playback",
        },
      },
      {
        text: {
          zh: "鼓件偏移支持毫秒微调，点击波形图标打开「鼓件偏移对齐」弹窗：支持分鼓件波形可视拖动对齐第 1 拍（方向键 1ms 微调）并支持独立设置伴奏源 BPM；右侧独立调节鼓声/伴奏音量与静音",
          en: "Click the waveform icon for visual Backing Track Alignment (drag to beat 1, arrow keys ±1 ms, separate source tempo) plus independent Drum/BGM mix & mute",
        },
      },
    ],
    tryHint: {
      zh: "试试点击右侧蓝色播放按钮（或按 Space），听一下这段入门律动的真实鼓组音色！",
      en: "Try clicking the blue Play button (or pressing Space) right now to audition the starter groove!",
    },
  },
  {
    id: "views-media-stems",
    selector: ".wb-action-ribbon .wb-segmented-bar",
    fallbackSelector: ".wb-action-ribbon",
    placement: "bottom",
    needsScore: true,
    category: { zh: "视图与媒体", en: "Views & Media" },
    title: {
      zh: "5. 谱面视图核对、媒体补传与 AI 鼓分轨分离",
      en: "5. Notation Views, Media Sources & AI Stem Separation",
    },
    summary: {
      zh: "在网格对齐、自然排版与原图/原视频之间即时切换，并随时为曲目挂载伴奏或拆分独立鼓轨。",
      en: "Switch cleanly between grid-aligned notation, optical natural spacing, and original source media—then attach audio or separate drum stems.",
    },
    highlights: [
      {
        kbd: "N / Shift+N",
        text: {
          zh: "切换「对齐」「自然」「原图/视频」三种视图；原图/视频小节支持点击灯箱放大对照，PDF/图片源还可查看「原谱」",
          en: "Toggle Notation, Natural spacing, or Source view (click any bar source to zoom in, or open Original score)",
        },
      },
      {
        text: {
          zh: "随时点击「加伴奏」挂载或更换音频轨，点击「换谱」导入新谱并自动备份原版（原有偏移与媒体完好保留）",
          en: "Use Audio to add/replace a backing track anytime, or Replace with automatic backup while preserving audio and offset",
        },
      },
      {
        text: {
          zh: "挂载伴奏后可使用「分离鼓轨」（Demucs AI），拆分出独立鼓轨（drums）。再点左下角「检查」可找出两只手打不了的音、段落和过门，并与录音核对",
          en: "Once audio is attached, run Separate stems (Demucs AI) to isolate the drum stem. Then open Check at the bottom left to find unplayable strokes, sections and fills, and compare the score with the recording",
        },
      },
    ],
  },
  {
    id: "practice-mode",
    selector: "#practiceBtn",
    fallbackSelector: ".wb-action-ribbon",
    placement: "bottom",
    needsScore: true,
    category: { zh: "专业跟练", en: "Practice Mode" },
    title: {
      zh: "6. 跟练模式：区间循环、速度阶梯、断拍与跨曲队列",
      en: "6. Practice Mode: Loops, Speed Ladder, Gap Click & Queue",
    },
    summary: {
      zh: "内置鼓手专用的系统化练习工具，从慢练提速到断拍稳拍一站覆盖。",
      en: "Built-in drummer practice toolkit covering bar-slice looping, progressive tempo ramps, gap-click timing drills, and setlist queues.",
    },
    highlights: [
      {
        text: {
          zh: "开启「循环指定小节」并启用「循环速度阶梯」：设定每次提速步长、每几轮递增及目标倍速，自动由慢到快攻克难段",
          en: "Enable Loop Bar Range with Speed Ladder to automatically step up playback rate every N loops until reaching your target speed",
        },
      },
      {
        text: {
          zh: "关闭单曲循环时可编排「跨曲练习队列」，将多首练习曲按顺序串烧并开启队列循环连练",
          en: "Build a multi-song Practice Queue with repeat mode when looping is off to chain etudes and grooves back-to-back",
        },
      },
      {
        text: {
          zh: "专业「跟奏节拍器」：支持 0–4 小节预备拍、每拍 1–4 细分、断拍训练（Gap Click 如 3 响 1 静 / 2 响 2 静）、自定义各拍强弱/静音及「点按测速度 (Tap Tempo)」",
          en: "Configure Count-in bars (0–4), beat subdivisions (1–4), Gap Click (e.g., 3 audible / 1 silent bar), per-beat accents/mutes, click volume, and Tap Tempo",
        },
      },
    ],
    tryHint: {
      zh: "可以直接点击高亮的「练习」按钮打开练习面板体验各项配置，关掉后自动回到当前引导步骤。",
      en: "Click the highlighted Practice button right now to explore loops, gap click, and tap tempo—closing it returns right here.",
    },
  },
  {
    id: "performance-video-pdf",
    selector: "#performanceBtn",
    fallbackSelector: ".wb-action-ribbon",
    placement: "bottom",
    needsScore: true,
    category: { zh: "演奏与录屏", en: "Score Video & PDF" },
    title: {
      zh: "7. 动态鼓谱、1920×1080 视频录制与 A4 PDF 打印",
      en: "7. Dynamic Score, 1080p Video Recording & A4 PDF Print",
    },
    summary: {
      zh: "进入全屏「演奏」视图，既能整页跟谱演奏与导出纸质 PDF，也能一键录制高清动态鼓谱演示视频。",
      en: "Open full-screen Perform view for continuous live playback, 1920×1080 dynamic score video capture, and crisp A4 PDF sheets.",
    },
    highlights: [
      {
        text: {
          zh: "「动态鼓谱」支持整页流畅滚动与实时高亮游标、开关双语「符号说明」鼓件图例（中文/EN）、直接点击曲名/副标题/作者内联编辑，以及「32 分加宽」排版",
          en: "Dynamic Score offers smooth scrolling playback, bilingual Drum Legend (ZH/EN), inline Title/Subtitle/Author editing, and Wide 32nd-note bars",
        },
      },
      {
        text: {
          zh: "「动态鼓谱录制」：底部可选择原始伴奏或分离鼓轨，一键录制 1920×1080 同步游标滚动鼓谱视频，自动封装索引并直接回看或下载 MP4 / WebM（需先为曲目挂载伴奏音频）",
          en: "Dynamic Score Video Recording: choose Original audio or Separated drums in the footer to record 1920×1080 synchronized scrolling score videos, remuxed for seeking and downloadable as MP4 / WebM (requires attached audio)",
        },
      },
      {
        kbd: "Enter / Backspace",
        text: {
          zh: "支持按 Enter / Backspace 在任意小节前手动设置或撤销换行；切至「PDF 分页」可预览 A4 横版/竖版分页并一键打印或导出高清 PDF",
          en: "Press Enter / Backspace to add or clear manual system breaks before any bar; switch to PDF Pages for A4 Landscape/Portrait preview and print/PDF export",
        },
      },
    ],
    tryHint: {
      zh: "点击高亮的「演奏」按钮即可预览整页动态鼓谱、录制入口与 A4 分页效果！（正式曲目添加伴奏后即可解锁「开始录制」）",
      en: "Click the highlighted Perform button to preview the full dynamic score, video recorder bar, and A4 pagination!",
    },
  },
  {
    id: "save-export-lan",
    selector: ".wb-ribbon-export",
    fallbackSelector: "#convertScore",
    placement: "bottom",
    needsScore: true,
    category: { zh: "保存与互传", en: "Save & Share" },
    title: {
      zh: "8. 无损保存、多格式导出与局域网秒传",
      en: "8. Lossless Save, Multi-Format Export & LAN Transfer",
    },
    summary: {
      zh: "编辑完成后一键保存到本地曲库，并可严格精确地导出为多种主流鼓谱格式或秒传给同网段设备。",
      en: "Save locally in lossless .dmo format, export with exact timing to industry-standard formats, or broadcast over local Wi-Fi.",
    },
    highlights: [
      {
        kbd: "Ctrl+S",
        text: {
          zh: "「保存」将全部修改无损写入本地曲库，完整保留 .dmo 精确分数连音、鼓件技法、变拍、鼓件偏移与复核信息",
          en: "Save persists edits locally in lossless .dmo format with exact fractional tuplets, techniques, meter changes, and backing sync",
        },
      },
      {
        text: {
          zh: "点击「导出」右侧箭头可转换为 DMO、MIDI、MusicXML / MXL、Guitar Pro（GP5 / GP7 / GP8）或 JSON，绝不静默舍入或丢音",
          en: "Click the Export dropdown arrow to convert to DMO, MIDI, MusicXML/MXL, Guitar Pro (GP5 / GP7 / GP8), or JSON without silent rounding",
        },
      },
      {
        text: {
          zh: "点击分享图标即可通过局域网将当前鼓谱免数据线发送到同 Wi-Fi 的手机/平板 Drummer 或另一台 Drumaio",
          en: "Click the Share icon to transfer the current score over local Wi-Fi straight to Drummer on mobile/tablet or another Drumaio desktop",
        },
      },
    ],
  },
  {
    id: "library-shortcuts",
    selector: ".wb-sidebar",
    fallbackSelector: "#libraryToggle",
    placement: "right",
    needsSidebar: true,
    category: { zh: "曲库与效率", en: "Library & Keys" },
    title: {
      zh: "9. 曲库管理、诊断定位与全键盘高效流",
      en: "9. Library Management, Diagnostics & Keyboard Workflow",
    },
    summary: {
      zh: "所有曲目与媒体都安全保存在本机曲库中，配合命令面板、状态栏跳格与快捷键可全程脱离鼠标编辑。",
      en: "Scores and media stay private on disk in the Library sidebar, paired with the Command Palette, status bar jump, and full keyboard editing.",
    },
    highlights: [
      {
        kbd: "Ctrl+B / F2",
        text: {
          zh: "左侧曲库支持实时搜索筛选与拖拽调宽；右键曲目可重命名 (F2)、重跑 OMR/ADT 识别、恢复原版谱或删除",
          en: "Search and resize the Library sidebar; right-click any score to rename (F2), re-run OMR/ADT, restore original, or delete",
        },
      },
      {
        kbd: "Ctrl+K",
        text: {
          zh: "呼出命令面板快速执行 25+ 节奏/鼓件/小节编辑指令，或输入 #小节号 秒跳；底部状态栏也支持小节直跳与识别告警一键定位",
          en: "Press Ctrl+K for 25+ editing commands or type #bar to jump; use the bottom status bar for quick bar jump and diagnostic warning jumps",
        },
      },
      {
        kbd: "Ctrl+Z / ?",
        text: {
          zh: "全操作支持 80 步撤销与重做（Ctrl+Z / Ctrl+Y），随时按 ? 查看完整键盘与鼠标快捷键速查表",
          en: "Enjoy 80-step undo/redo (Ctrl+Z / Ctrl+Y) across all edits, and press ? anytime for the complete keyboard & mouse reference",
        },
      },
    ],
  },
  {
    id: "sounds-settings-backup",
    selector: "#desktopSettings",
    fallbackSelector: "#agentToggle",
    placement: "bottom",
    category: { zh: "音色与设置", en: "Sounds & Settings" },
    title: {
      zh: "10. 鼓组音色、麦克风自录采样、主题与整库备份",
      en: "10. Drum Kits, Mic Sample Recorder, Themes & Library Backup",
    },
    summary: {
      zh: "在「设置」中自由定制鼓组音色、界面主题、打谱排版偏好，并支持整库一键备份与恢复。",
      en: "Customize drum kits, record your own kit samples via microphone, switch themes/languages, and back up your entire library in Settings.",
    },
    highlights: [
      {
        text: {
          zh: "「鼓组音色」内置 8 套风格鼓组（Rock / Studio Rock / Metal / Jazz / Club Jazz / Brush / Vintage / Funk），支持逐鼓件更换/上传音频，或直接用「麦克风录制」并自动裁掉首尾静音生成个人鼓采样",
          en: "Pick from 8 curated drum kits (Rock, Studio Rock, Metal, Jazz, Club Jazz, Brush, Vintage, Funk), upload per-drum samples, or record custom samples directly via microphone with auto silence trimming",
        },
      },
      {
        text: {
          zh: "支持 Light / Paper / Sage / Mist / Peach 等 5 套浅色与 10 套深色主题、24 种界面语言，以及每行小节数、游标步进粒度、PDF/视频默认识别方式等全局偏好",
          en: "Switch across 15 themes (5 light and 10 dark) and 24 languages, and configure bars per row, cursor step granularity, and default PDF/video transcription modes",
        },
      },
      {
        text: {
          zh: "「曲库备份」一键导出包含全部鼓谱、伴奏媒体、自录采样与显示偏好的 ZIP 备份包并支持冲突预检恢复；另内置 SHA-256 校验更新",
          en: "Export a complete Library ZIP backup (all scores, media, custom samples, and preferences) with conflict preview on restore, plus SHA-256 verified updates",
        },
      },
    ],
  },
  {
    id: "agent-settings",
    selector: "#agentToggle",
    fallbackSelector: "#shortcutsBtn",
    placement: "bottom",
    category: { zh: "AI 与扩展", en: "Agent & MCP" },
    title: {
      zh: "11. 本地 Agent 工作台、MCP 接入与随时重温引导",
      en: "11. Local Agent Dock, MCP Server & Reopening This Guide",
    },
    summary: {
      zh: "内置本地 AI Agent 与 MCP 协议服务，可让大模型帮你审校节奏、扩展技能或定制界面布局。现在开始创作吧！",
      en: "Connect local or cloud AI agents and external MCP clients to audit rhythms, manage skills, and customize workspace UI. Ready to create!",
    },
    highlights: [
      {
        kbd: "Ctrl+.",
        text: {
          zh: "打开「Agent 工作台」可配置 OpenAI 兼容 API（含本地 Ollama，密钥由系统加密保存）或直接桥接本机 Claude / Codex / Gemini / OpenCode CLI",
          en: "Open Agent Dock to use OpenAI-compatible APIs / Ollama (OS-encrypted keys) or bridge local Claude / Codex / Gemini / OpenCode CLIs",
        },
      },
      {
        text: {
          zh: "内置本地 MCP Server、Skills 技能管理、工具调用审批策略与审计日志，以及支持随时回滚的实时界面布局定制（Live UI）",
          en: "Includes a local MCP Server for external AI tools, Skills management, tool approval policies & audit logs, and reversible Live UI customization",
        },
      },
      {
        text: {
          zh: "本新手引导仅首次安装时自动出现；今后随时可点击顶栏「帮助 (?)」→「新手引导教程」重新打开，并点击顶部步数目录快速直跳任意专题",
          en: "This tour auto-opens only on first install—reopen it anytime from Help (?) → Guided Tour and use the step directory menu to jump straight to any topic",
        },
      },
    ],
  },
];
