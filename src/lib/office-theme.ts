import type {
  BannerBgStyle,
  BannerFontStyle,
  BannerStyle,
  DeskTheme,
  FloorStyle,
  WallColor,
} from "@/types/database";

export const FLOOR_STYLE_OPTIONS: {
  id: FloorStyle;
  label: string;
  desc: string;
  swatch: string;
}[] = [
  {
    id: "light_tile",
    label: "現代淺灰磚",
    desc: "俐落清爽的現代科技辦公室地磚",
    swatch: "linear-gradient(135deg, #edf1f7 0%, #e5e9f0 100%)",
  },
  {
    id: "warm_wood",
    label: "溫潤淺木紋",
    desc: "北歐淺橡木拼接地板，溫暖自然",
    swatch: "linear-gradient(135deg, #e3c8a7 0%, #d8b894 100%)",
  },
  {
    id: "marble",
    label: "大理石紋",
    desc: "柔和淺白灰脈絡大理石質感",
    swatch: "linear-gradient(135deg, #f8fafc 0%, #f3f5f8 55%, #e2e8f0 100%)",
  },
];

export const WALL_COLOR_OPTIONS: {
  id: WallColor;
  label: string;
  desc: string;
  mainHex: string;
  sideHex: string;
  bgHex: string;
  trimHex: string;
}[] = [
  {
    id: "pure_white",
    label: "純白極簡",
    desc: "高亮度極簡純白牆面",
    mainHex: "#ffffff",
    sideHex: "#f8fafc",
    bgHex: "#f4f6f9",
    trimHex: "#cbd5e1",
  },
  {
    id: "warm_cream",
    label: "暖米白",
    desc: "溫馨柔和的奶油米白色調",
    mainHex: "#faf5eb",
    sideHex: "#f4ecdf",
    bgHex: "#f5f1e9",
    trimHex: "#d6cbb8",
  },
  {
    id: "matte_gray",
    label: "霧面淺灰",
    desc: "沉穩耐看的現代建築灰",
    mainHex: "#e5e7eb",
    sideHex: "#dde1e6",
    bgHex: "#e9ecef",
    trimHex: "#9ca3af",
  },
  {
    id: "morandi_blue",
    label: "莫蘭迪淺藍",
    desc: "柔和低飽和莫蘭迪霧霾藍",
    mainHex: "#dce6f0",
    sideHex: "#d2dfec",
    bgHex: "#e8eff6",
    trimHex: "#94adc4",
  },
];

export const DESK_THEME_OPTIONS: {
  id: DeskTheme;
  label: string;
  desc: string;
  occupiedHex: string;
  emptyHex: string;
  managerHex: string;
  ownerHex: string;
  modestyHex: string;
  legHex: string;
}[] = [
  {
    id: "minimal_white",
    label: "極簡純白",
    desc: "俐落純白桌面配霧銀桌腳",
    occupiedHex: "#f8fafc",
    emptyHex: "#e2e8f0",
    managerHex: "#f1f5f9",
    ownerHex: "#e2e8f0",
    modestyHex: "#cbd5e1",
    legHex: "#64748b",
  },
  {
    id: "natural_oak",
    label: "原木色系",
    desc: "溫潤原木質感配深灰鋼腳",
    occupiedHex: "#e5d1b2",
    emptyHex: "#e2e8f0",
    managerHex: "#cfa87b",
    ownerHex: "#9c6b43",
    modestyHex: "#475569",
    legHex: "#334155",
  },
  {
    id: "dark_walnut",
    label: "深胡桃木",
    desc: "沉穩質感胡桃木配曜石黑腳",
    occupiedHex: "#7c583c",
    emptyHex: "#9ca3af",
    managerHex: "#5d3f28",
    ownerHex: "#4a301d",
    modestyHex: "#292524",
    legHex: "#1e293b",
  },
];

export function getWallPalette(wallColor?: WallColor) {
  return (
    WALL_COLOR_OPTIONS.find((w) => w.id === wallColor) ?? WALL_COLOR_OPTIONS[0]
  );
}

export function getDeskPalette(deskTheme?: DeskTheme) {
  return (
    DESK_THEME_OPTIONS.find((d) => d.id === deskTheme) ?? DESK_THEME_OPTIONS[1]
  );
}

export const BANNER_FONT_OPTIONS: {
  id: BannerFontStyle;
  label: string;
  cssFamily: string;
  canvasFontFamily: string;
}[] = [
  {
    id: "sans",
    label: "現代黑體 (Sans)",
    cssFamily: '"Noto Sans TC", "Microsoft JhengHei", sans-serif',
    canvasFontFamily: '"Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif',
  },
  {
    id: "serif",
    label: "典雅明體 (Serif)",
    cssFamily: '"Noto Serif TC", "PMingLiU", Georgia, serif',
    canvasFontFamily: '"Noto Serif TC", "PMingLiU", "Songti TC", Georgia, serif',
  },
  {
    id: "mono",
    label: "科技等寬 (Mono)",
    cssFamily: '"JetBrains Mono", "Cascadia Mono", Consolas, monospace',
    canvasFontFamily: '"JetBrains Mono", "Cascadia Mono", Consolas, "Noto Sans TC", monospace',
  },
  {
    id: "rounded",
    label: "圓潤字體 (Rounded)",
    cssFamily: '"PingFang TC", "Microsoft JhengHei UI", "Hiragino Maru Gothic ProN", sans-serif',
    canvasFontFamily: '"PingFang TC", "Microsoft JhengHei UI", "Quicksand", sans-serif',
  },
];

export const BANNER_BG_STYLE_OPTIONS: {
  id: BannerBgStyle;
  label: string;
  desc: string;
}[] = [
  {
    id: "none_3d",
    label: "無底框立體字",
    desc: "直接懸浮於主牆上的俐落立體陰影字",
  },
  {
    id: "dark_gold",
    label: "黑底金字招牌",
    desc: "曜石黑底板配霧金邊框，大氣沉穩",
  },
  {
    id: "minimal_white",
    label: "白底極簡牌",
    desc: "純白建築壓克力底板配極細銀灰框",
  },
  {
    id: "neon_glow",
    label: "發光霓虹風格",
    desc: "深邃夜空底板搭配發光霓虹外框與光暈",
  },
];

export const BANNER_COLOR_SWATCHES: { hex: string; label: string }[] = [
  { hex: "#ffffff", label: "純白" },
  { hex: "#fbbf24", label: "鎏金" },
  { hex: "#38bdf8", label: "天青" },
  { hex: "#a78bfa", label: "星紫" },
  { hex: "#34d399", label: "翠綠" },
  { hex: "#f43f5e", label: "緋紅" },
  { hex: "#0f172a", label: "深曜黑" },
];

export function normalizeBannerStyle(
  style?: Partial<BannerStyle> | null
): BannerStyle {
  const validFont = BANNER_FONT_OPTIONS.some((f) => f.id === style?.font)
    ? (style!.font as BannerFontStyle)
    : "sans";
  const validBg = BANNER_BG_STYLE_OPTIONS.some((b) => b.id === style?.bgStyle)
    ? (style!.bgStyle as BannerBgStyle)
    : "dark_gold";
  const color =
    typeof style?.color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(style.color)
      ? style.color
      : validBg === "minimal_white" || validBg === "none_3d"
      ? "#0f172a"
      : "#ffffff";
  return {
    font: validFont,
    color,
    bgStyle: validBg,
  };
}
