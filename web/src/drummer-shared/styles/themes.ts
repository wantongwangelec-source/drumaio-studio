/**
 * 15 Themes (5 light themes including default Light, plus 10 dark themes aligned with mobile).
 */
export interface Theme {
  name: string;
  colors: {
    bgColor: string;
    scorePaper?: string;
    saveGreen?: string;
    cardBg: string;
    bgSecondary: string;
    text: string;
    textSecondary: string;
    textDim: string;
    textTertiary: string;
    border: string;

    primary: string;
    primaryHover: string;
    secondary: string;
    active: string;
    activeBg: string;
    accentGlow: string;

    danger: string;
    dangerHover: string;
    warning: string;
    warningHover: string;

    glassBg: string;
    glassBgHover: string;
    glassBorder: string;
    overlayBg: string;
    gridBorder: string;
    gridCellBg: string;
    gridCellBgAlt: string;
    beatLine: string;
  };
}

export const draculaTheme: Theme = {
  name: "Dracula",
  colors: {
    bgColor: "#282a36",
    cardBg: "#44475a",
    bgSecondary: "#21222c",
    text: "#f8f8f2",
    textSecondary: "#acb8dd",
    textDim: "#596483",
    textTertiary: "#4e5771",
    border: "#434b62",
    primary: "#bd93f9",
    primaryHover: "#ff79c6",
    secondary: "#50fa7b",
    active: "#50fa7b",
    activeBg: "rgba(80, 250, 123, 0.2)",
    accentGlow: "rgba(189, 147, 249, 0.3)",
    danger: "#ff5555",
    dangerHover: "#ff6e6e",
    warning: "#f2f28c",
    warningHover: "#ffb86c",
    glassBg: "rgba(68, 71, 90, 0.5)",
    glassBgHover: "rgba(68, 71, 90, 0.7)",
    glassBorder: "rgba(139, 233, 253, 0.3)",
    overlayBg: "rgba(40, 42, 54, 0.9)",
    gridBorder: "rgba(139, 233, 253, 0.2)",
    gridCellBg: "#1a3a2a",
    gridCellBgAlt: "#1a3a2a94",
    beatLine: "#8be9fd",
  },
};

export const oneDarkTheme: Theme = {
  name: "One",
  colors: {
    bgColor: "#282c34",
    cardBg: "#21252b",
    bgSecondary: "#1e2227",
    text: "#c6cedd",
    textSecondary: "#8c96a8",
    textDim: "#6c768e",
    textTertiary: "#586178",
    border: "rgba(171, 178, 191, 0.2)",
    primary: "#61afef",
    primaryHover: "#7aa6f2",
    secondary: "#98c379",
    active: "#98c379",
    activeBg: "rgba(152, 195, 121, 0.2)",
    accentGlow: "rgba(97, 175, 239, 0.3)",
    danger: "#e06c75",
    dangerHover: "#ff6b7a",
    warning: "#d19a66",
    warningHover: "#e5c07b",
    glassBg: "rgba(33, 37, 43, 0.6)",
    glassBgHover: "rgba(33, 37, 43, 0.8)",
    glassBorder: "rgba(171, 178, 191, 0.2)",
    overlayBg: "rgba(40, 44, 52, 0.9)",
    gridBorder: "rgba(171, 178, 191, 0.15)",
    gridCellBg: "#1f252d",
    gridCellBgAlt: "#1b2027",
    beatLine: "#61afef",
  },
};

export const gruvboxDarkTheme: Theme = {
  name: "Gruvbox",
  colors: {
    bgColor: "#282828",
    cardBg: "#3c3836",
    bgSecondary: "#1d2021",
    text: "#ebdbb2",
    textSecondary: "#928374",
    textDim: "#7c6f64",
    textTertiary: "#5a5047",
    border: "rgba(235, 219, 178, 0.2)",
    primary: "#fe8019",
    primaryHover: "#d65e0e",
    secondary: "#b8bb26",
    active: "#b8bb26",
    activeBg: "rgba(184, 187, 38, 0.2)",
    accentGlow: "rgba(254, 128, 25, 0.3)",
    danger: "#fb4934",
    dangerHover: "#cc241d",
    warning: "#fabd2f",
    warningHover: "#d79921",
    glassBg: "rgba(60, 56, 54, 0.6)",
    glassBgHover: "rgba(60, 56, 54, 0.8)",
    glassBorder: "rgba(235, 219, 178, 0.2)",
    overlayBg: "rgba(40, 40, 40, 0.9)",
    gridBorder: "rgba(235, 219, 178, 0.15)",
    gridCellBg: "#1d2021",
    gridCellBgAlt: "#191b1b",
    beatLine: "#fe8019",
  },
};

export const monokaiTheme: Theme = {
  name: "Monokai",
  colors: {
    bgColor: "#272822",
    cardBg: "#3e3d32",
    bgSecondary: "#1e1f1a",
    text: "#f8f8f2",
    textSecondary: "#a6a69c",
    textDim: "#75715e",
    textTertiary: "#5a594f",
    border: "rgba(248, 248, 242, 0.2)",
    primary: "#a6e22e",
    primaryHover: "#66d9ef",
    secondary: "#f92672",
    active: "#a6e22e",
    activeBg: "rgba(166, 226, 46, 0.2)",
    accentGlow: "rgba(249, 38, 114, 0.3)",
    danger: "#f92672",
    dangerHover: "#fe4e8e",
    warning: "#e6db74",
    warningHover: "#f1e8a0",
    glassBg: "rgba(62, 61, 50, 0.7)",
    glassBgHover: "rgba(62, 61, 50, 0.85)",
    glassBorder: "rgba(248, 248, 242, 0.15)",
    overlayBg: "rgba(39, 40, 34, 0.92)",
    gridBorder: "rgba(248, 248, 242, 0.12)",
    gridCellBg: "#2a2b26",
    gridCellBgAlt: "#21221e",
    beatLine: "#66d9ef",
  },
};

export const campbellTheme: Theme = {
  name: "Campbell",
  colors: {
    bgColor: "#000000",
    cardBg: "#1f1f1f",
    bgSecondary: "#080808",
    text: "#cccccc",
    textSecondary: "#a0a0a0",
    textDim: "#767676",
    textTertiary: "#5c5c5c",
    border: "rgba(204, 204, 204, 0.25)",
    primary: "#3a96dd",
    primaryHover: "#5cb3ff",
    secondary: "#13a10e",
    active: "#13a10e",
    activeBg: "rgba(19, 161, 14, 0.2)",
    accentGlow: "rgba(58, 150, 221, 0.3)",
    danger: "#c50f1f",
    dangerHover: "#e81123",
    warning: "#c19c00",
    warningHover: "#d9b812",
    glassBg: "rgba(31, 31, 31, 0.8)",
    glassBgHover: "rgba(31, 31, 31, 0.92)",
    glassBorder: "rgba(204, 204, 204, 0.15)",
    overlayBg: "rgba(12, 12, 12, 0.95)",
    gridBorder: "rgba(204, 204, 204, 0.1)",
    gridCellBg: "#121212",
    gridCellBgAlt: "#0a0a0a",
    beatLine: "#3a96dd",
  },
};

export const solarizedDarkTheme: Theme = {
  name: "Solarized",
  colors: {
    bgColor: "#002b36",
    cardBg: "#073642",
    bgSecondary: "#001e26",
    text: "#a8bdc1",
    textSecondary: "#657b83",
    textDim: "#586e75",
    textTertiary: "#3d4d51",
    border: "rgba(131, 148, 150, 0.3)",
    primary: "#268bd2",
    primaryHover: "#2aa198",
    secondary: "#859900",
    active: "#859900",
    activeBg: "rgba(133, 153, 0, 0.2)",
    accentGlow: "rgba(38, 139, 210, 0.25)",
    danger: "#dc322f",
    dangerHover: "#cb4b16",
    warning: "#b58900",
    warningHover: "#d33682",
    glassBg: "rgba(7, 54, 66, 0.75)",
    glassBgHover: "rgba(7, 54, 66, 0.88)",
    glassBorder: "rgba(147, 161, 161, 0.2)",
    overlayBg: "rgba(0, 43, 54, 0.93)",
    gridBorder: "rgba(147, 161, 161, 0.15)",
    gridCellBg: "#093e48",
    gridCellBgAlt: "#08343d",
    beatLine: "#268bd2",
  },
};

export const nordTheme: Theme = {
  name: "Nord",
  colors: {
    bgColor: "#2e3440",
    cardBg: "#3b4252",
    bgSecondary: "#242933",
    text: "#d8dee9",
    textSecondary: "#a3be8c",
    textDim: "#7b88a1",
    textTertiary: "#4c566a",
    border: "rgba(216, 222, 233, 0.2)",
    primary: "#88c0d0",
    primaryHover: "#8fbcbb",
    secondary: "#a3be8c",
    active: "#a3be8c",
    activeBg: "rgba(163, 190, 140, 0.2)",
    accentGlow: "rgba(136, 192, 208, 0.25)",
    danger: "#bf616a",
    dangerHover: "#d08770",
    warning: "#ebcb8b",
    warningHover: "#eacb8b",
    glassBg: "rgba(59, 66, 82, 0.7)",
    glassBgHover: "rgba(59, 66, 82, 0.85)",
    glassBorder: "rgba(129, 161, 193, 0.2)",
    overlayBg: "rgba(46, 52, 64, 0.92)",
    gridBorder: "rgba(129, 161, 193, 0.15)",
    gridCellBg: "#353b49",
    gridCellBgAlt: "#313643",
    beatLine: "#88c0d0",
  },
};

export const tokyoNightTheme: Theme = {
  name: "Night",
  colors: {
    bgColor: "#1a1b26",
    cardBg: "#24283b",
    bgSecondary: "#16161e",
    text: "#c0caf5",
    textSecondary: "#a9b1d6",
    textDim: "#737aa2",
    textTertiary: "#565f89",
    border: "rgba(192, 202, 245, 0.2)",
    primary: "#7aa2f7",
    primaryHover: "#7dcfff",
    secondary: "#9ece6a",
    active: "#9ece6a",
    activeBg: "rgba(158, 206, 106, 0.2)",
    accentGlow: "rgba(122, 162, 247, 0.25)",
    danger: "#f7768e",
    dangerHover: "#db4b4b",
    warning: "#e0af68",
    warningHover: "#ff9e64",
    glassBg: "rgba(36, 40, 59, 0.75)",
    glassBgHover: "rgba(36, 40, 59, 0.88)",
    glassBorder: "rgba(187, 154, 247, 0.2)",
    overlayBg: "rgba(26, 27, 38, 0.93)",
    gridBorder: "rgba(169, 177, 214, 0.12)",
    gridCellBg: "#1f2335",
    gridCellBgAlt: "#1a1e2e",
    beatLine: "#7aa2f7",
  },
};

export const rosePineTheme: Theme = {
  name: "Rose",
  colors: {
    bgColor: "#191724",
    cardBg: "#26233a",
    bgSecondary: "#131118",
    text: "#e0def4",
    textSecondary: "#c4a7e7",
    textDim: "#908caa",
    textTertiary: "#6e6a7e",
    border: "rgba(224, 222, 244, 0.2)",
    primary: "#c4a7e7",
    primaryHover: "#9ccfd8",
    secondary: "#3e8fb0",
    active: "#3e8fb0",
    activeBg: "rgba(62, 143, 176, 0.2)",
    accentGlow: "rgba(196, 167, 231, 0.2)",
    danger: "#eb6f92",
    dangerHover: "#f08ba3",
    warning: "#f6c177",
    warningHover: "#fad5a0",
    glassBg: "rgba(38, 35, 58, 0.75)",
    glassBgHover: "rgba(38, 35, 58, 0.88)",
    glassBorder: "rgba(196, 167, 231, 0.15)",
    overlayBg: "rgba(25, 23, 36, 0.93)",
    gridBorder: "rgba(156, 207, 216, 0.12)",
    gridCellBg: "#1f1d2e",
    gridCellBgAlt: "#1c1a26",
    beatLine: "#c4a7e7",
  },
};

export const warmYellowTheme: Theme = {
  name: "Yellow",
  colors: {
    bgColor: "#2b2620",
    cardBg: "#3a332a",
    bgSecondary: "#1f1b17",
    text: "#f2e6d4",
    textSecondary: "#d4c4b0",
    textDim: "#a89b8a",
    textTertiary: "#7a6f61",
    border: "rgba(242, 230, 212, 0.2)",
    primary: "#7fb3d5",
    primaryHover: "#5dade2",
    secondary: "#a5d6a7",
    active: "#a5d6a7",
    activeBg: "rgba(165, 214, 167, 0.2)",
    accentGlow: "rgba(127, 179, 213, 0.25)",
    danger: "#e67e22",
    dangerHover: "#f39c12",
    warning: "#f9d784",
    warningHover: "#ffe082",
    glassBg: "rgba(58, 51, 42, 0.75)",
    glassBgHover: "rgba(58, 51, 42, 0.88)",
    glassBorder: "rgba(242, 230, 212, 0.15)",
    overlayBg: "rgba(43, 38, 32, 0.93)",
    gridBorder: "rgba(242, 230, 212, 0.12)",
    gridCellBg: "#332b24",
    gridCellBgAlt: "#2e2720",
    beatLine: "#7fb3d5",
  },
};

export const lightTheme: Theme = {
  name: "Light",
  colors: {
    bgColor: "#F7F7F7",
    scorePaper: "#FFFFFF",
    saveGreen: "#2B9C52",
    cardBg: "#FFFFFF",
    bgSecondary: "#E8EEF5",
    text: "#19283B",
    textSecondary: "#40536C",
    textDim: "#566981",
    textTertiary: "#62758A",
    border: "#CAD6E5",
    primary: "#0171E3",
    primaryHover: "#0063C9",
    secondary: "#176E3B",
    active: "#176E3B",
    activeBg: "rgba(23, 110, 59, 0.16)",
    accentGlow: "rgba(1, 113, 227, 0.24)",
    danger: "#DC4248",
    dangerHover: "#BE3039",
    warning: "#F5C854",
    warningHover: "#E9B539",
    glassBg: "rgba(255, 255, 255, 0.7)",
    glassBgHover: "rgba(255, 255, 255, 0.9)",
    glassBorder: "#D6E1EC",
    overlayBg: "rgba(244, 247, 251, 0.92)",
    gridBorder: "#C4D2E1",
    gridCellBg: "#E6EDF4",
    gridCellBgAlt: "#F0F4F8",
    beatLine: "#4974A5",
  },
};

export const paperTheme: Theme = {
  name: "Paper",
  colors: {
    bgColor: "#F6F1E7",
    scorePaper: "#FFFDF8",
    saveGreen: "#2D7A56",
    cardBg: "#FFFCF5",
    bgSecondary: "#ECE4D3",
    text: "#2C241B",
    textSecondary: "#5A4E3E",
    textDim: "#726452",
    textTertiary: "#857662",
    border: "#D8CCB8",
    primary: "#B85C28",
    primaryHover: "#9D4B1D",
    secondary: "#2D6A4F",
    active: "#2D6A4F",
    activeBg: "rgba(45, 106, 79, 0.14)",
    accentGlow: "rgba(184, 92, 40, 0.24)",
    danger: "#C93B3B",
    dangerHover: "#AA2D2D",
    warning: "#D99B26",
    warningHover: "#BF861A",
    glassBg: "rgba(255, 252, 245, 0.78)",
    glassBgHover: "rgba(255, 252, 245, 0.94)",
    glassBorder: "#DFD4C2",
    overlayBg: "rgba(246, 241, 231, 0.92)",
    gridBorder: "#CFC2AC",
    gridCellBg: "#EAE1D1",
    gridCellBgAlt: "#F2ECE0",
    beatLine: "#9A6B46",
  },
};

export const sageTheme: Theme = {
  name: "Sage",
  colors: {
    bgColor: "#F1F6F3",
    scorePaper: "#FCFFFD",
    saveGreen: "#2A7D56",
    cardBg: "#FFFFFF",
    bgSecondary: "#E0ECE5",
    text: "#182C26",
    textSecondary: "#3E5A50",
    textDim: "#547065",
    textTertiary: "#678277",
    border: "#C1D5CB",
    primary: "#1F7A65",
    primaryHover: "#176251",
    secondary: "#3D6E33",
    active: "#3D6E33",
    activeBg: "rgba(61, 110, 51, 0.14)",
    accentGlow: "rgba(31, 122, 101, 0.22)",
    danger: "#C84245",
    dangerHover: "#AA3134",
    warning: "#D4A12A",
    warningHover: "#BC8C1D",
    glassBg: "rgba(252, 255, 253, 0.78)",
    glassBgHover: "rgba(252, 255, 253, 0.94)",
    glassBorder: "#CFE0D7",
    overlayBg: "rgba(241, 246, 243, 0.92)",
    gridBorder: "#B9CEC3",
    gridCellBg: "#E1ECE6",
    gridCellBgAlt: "#ECF3EF",
    beatLine: "#468372",
  },
};

export const mistTheme: Theme = {
  name: "Mist",
  colors: {
    bgColor: "#F3F3F8",
    scorePaper: "#FFFFFF",
    saveGreen: "#24875D",
    cardBg: "#FFFFFF",
    bgSecondary: "#E5E5F1",
    text: "#222136",
    textSecondary: "#4B4A66",
    textDim: "#61607D",
    textTertiary: "#74738F",
    border: "#CCCBE0",
    primary: "#5452C9",
    primaryHover: "#4341B2",
    secondary: "#1D7452",
    active: "#1D7452",
    activeBg: "rgba(29, 116, 82, 0.14)",
    accentGlow: "rgba(84, 82, 201, 0.22)",
    danger: "#D13D52",
    dangerHover: "#B52E42",
    warning: "#D9A126",
    warningHover: "#C28D1B",
    glassBg: "rgba(255, 255, 255, 0.78)",
    glassBgHover: "rgba(255, 255, 255, 0.94)",
    glassBorder: "#D9D8EA",
    overlayBg: "rgba(243, 243, 248, 0.92)",
    gridBorder: "#C3C2D8",
    gridCellBg: "#E5E5F2",
    gridCellBgAlt: "#EFEFF7",
    beatLine: "#6663B3",
  },
};

export const peachTheme: Theme = {
  name: "Peach",
  colors: {
    bgColor: "#F9F2F0",
    scorePaper: "#FFFCFB",
    saveGreen: "#28826E",
    cardBg: "#FFFFFF",
    bgSecondary: "#F1E3DE",
    text: "#332227",
    textSecondary: "#61464E",
    textDim: "#785C64",
    textTertiary: "#8A6F76",
    border: "#E0C9C4",
    primary: "#C2455D",
    primaryHover: "#A8354C",
    secondary: "#1D7368",
    active: "#1D7368",
    activeBg: "rgba(29, 115, 104, 0.14)",
    accentGlow: "rgba(194, 69, 93, 0.22)",
    danger: "#C93939",
    dangerHover: "#AB2B2B",
    warning: "#D99A2E",
    warningHover: "#C28620",
    glassBg: "rgba(255, 252, 251, 0.78)",
    glassBgHover: "rgba(255, 252, 251, 0.94)",
    glassBorder: "#EAD8D3",
    overlayBg: "rgba(249, 242, 240, 0.92)",
    gridBorder: "#D9C1BC",
    gridCellBg: "#F0E2DE",
    gridCellBgAlt: "#F6ECE9",
    beatLine: "#B26471",
  },
};

export const LIGHT_THEME_NAMES = new Set(["Light", "Paper", "Sage", "Mist", "Peach"]);

export function isLightTheme(themeOrName: Theme | string): boolean {
  const name = typeof themeOrName === "string" ? themeOrName : themeOrName.name;
  return LIGHT_THEME_NAMES.has(name);
}

export const themes: Theme[] = [
  lightTheme,
  paperTheme,
  sageTheme,
  mistTheme,
  peachTheme,
  draculaTheme,
  oneDarkTheme,
  gruvboxDarkTheme,
  monokaiTheme,
  campbellTheme,
  solarizedDarkTheme,
  nordTheme,
  tokyoNightTheme,
  rosePineTheme,
  warmYellowTheme,
];

export function getThemeByName(name: string | null | undefined): Theme {
  if (!name) return lightTheme;
  return themes.find((t) => t.name === name) ?? lightTheme;
}

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  const c = theme.colors;
  root.style.colorScheme = isLightTheme(theme) ? "light" : "dark";
  root.dataset.theme = theme.name;
  root.style.setProperty("--bg-color", c.bgColor);
  root.style.setProperty("--color-bg", c.bgColor);
  root.style.setProperty("--score-paper", c.scorePaper || "#FFFFFF");
  root.style.setProperty("--save-green", c.saveGreen || c.secondary);
  root.style.setProperty("--card-bg", c.cardBg);
  root.style.setProperty("--color-bg-secondary", c.bgSecondary);
  root.style.setProperty("--color-text", c.text);
  root.style.setProperty("--color-text-secondary", c.textSecondary);
  root.style.setProperty("--color-text-dim", c.textDim);
  root.style.setProperty("--color-text-tertiary", c.textTertiary);
  root.style.setProperty("--color-border", c.border);
  root.style.setProperty("--color-primary", c.primary);
  root.style.setProperty("--color-primary-hover", c.primaryHover);
  root.style.setProperty("--color-secondary", c.secondary);
  root.style.setProperty("--color-active", c.active);
  root.style.setProperty("--color-active-bg", c.activeBg);
  root.style.setProperty("--accent-glow", c.accentGlow);
  root.style.setProperty("--color-danger", c.danger);
  root.style.setProperty("--color-danger-hover", c.dangerHover);
  root.style.setProperty("--color-warning", c.warning);
  root.style.setProperty("--color-warning-hover", c.warningHover);
  root.style.setProperty("--glass-bg", c.glassBg);
  root.style.setProperty("--glass-bg-hover", c.glassBgHover);
  root.style.setProperty("--glass-border", c.glassBorder);
  root.style.setProperty("--overlay-bg", c.overlayBg);
  root.style.setProperty("--grid-border", c.gridBorder);
  root.style.setProperty("--grid-cell-bg", c.gridCellBg);
  root.style.setProperty("--grid-cell-bg-alt", c.gridCellBgAlt);
  root.style.setProperty("--color-beat-line", c.beatLine);
  root.style.setProperty("--beat-divider-color", c.primary);
  root.style.setProperty("--theme-color", c.bgColor);
}
