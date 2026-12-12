// Colour presets for Settings → Appearance. A preset changes the background, panels, lines and text colours.
// The accent colour is chosen separately, so any preset works with any accent. Values are "r g b" like in theme.css.
export type PresetMode = "dark" | "light";
export type Preset = { id: string; label: string; mode: PresetMode; vars: Record<"bg" | "panel" | "panel2" | "line" | "ink" | "muted" | "faint", string> };

const P = (id: string, label: string, mode: PresetMode, bg: string, panel: string, panel2: string, line: string, ink: string, muted: string, faint: string): Preset =>
  ({ id, label, mode, vars: { bg, panel, panel2, line, ink, muted, faint } });

export const PRESETS: Preset[] = [
  P("ogshine", "OG Shine", "dark", "0 0 0", "12 12 12", "22 22 22", "40 40 40", "245 245 245", "150 150 150", "100 100 100"),
  P("graphite", "Graphite", "dark", "17 19 24", "26 29 36", "34 38 47", "48 53 64", "236 238 244", "142 148 162", "96 102 116"),
  P("midnight", "Midnight", "dark", "10 12 36", "18 21 54", "26 30 72", "44 50 104", "235 238 255", "140 148 200", "96 104 160"),
  P("orbit", "Orbit", "dark", "13 10 30", "22 17 48", "31 25 64", "56 46 110", "238 234 255", "160 150 205", "112 104 160"),
  P("dusk", "Dusk", "dark", "24 10 22", "38 17 36", "52 24 50", "82 40 78", "250 236 246", "180 140 172", "130 96 124"),
  P("tide", "Tide", "dark", "5 22 28", "10 36 44", "15 48 58", "24 76 90", "230 250 252", "130 180 190", "86 128 138"),
  P("alpine", "Alpine", "dark", "12 24 20", "19 38 31", "26 50 41", "42 78 64", "232 246 238", "140 176 158", "96 128 110"),
  P("daybreak", "Daybreak", "light", "238 241 252", "255 255 255", "229 233 248", "214 220 240", "22 26 48", "98 106 140", "140 148 178"),
  P("lilac", "Lilac", "light", "241 236 252", "252 250 255", "232 225 250", "214 204 240", "40 28 70", "118 104 160", "156 144 190"),
  P("seafoam", "Seafoam", "light", "232 247 243", "247 253 251", "217 240 233", "194 226 216", "16 48 42", "84 128 118", "124 164 154"),
  P("peach", "Peach", "light", "255 240 232", "255 250 246", "255 228 214", "244 208 192", "56 28 20", "140 96 82", "176 136 122"),
  P("dune", "Dune", "light", "246 238 224", "253 249 240", "238 226 204", "222 206 178", "52 40 24", "126 108 80", "164 146 118"),
  P("blossom", "Blossom", "light", "253 238 243", "255 249 251", "250 224 234", "240 202 216", "66 24 42", "150 96 118", "184 136 156"),
];

export const presetById = (id: string) => PRESETS.find((p) => p.id === id);
/** "r g b" -> "rgb(r, g, b)" for previews */
export const css = (triplet: string) => `rgb(${triplet.split(" ").join(", ")})`;
