// Small PURE helpers shared by the map views and the cards. No imports: the cards are also rendered on the server, where Leaflet
// (which needs `window`) must not be loaded, so anything the cards need at module level lives here and not in VMapView.
export type PinRole = "center" | "start" | "end" | undefined;

export const GRADE_COLOR: Record<"A" | "B" | "C" | "D", string> = { A: "#3FC9AE", B: "#E7B24D", C: "#F08A5E", D: "#8E939C" };
export const GRADE_WORD: Record<"A" | "B" | "C" | "D", string> = { A: "Reach today", B: "Good", C: "Thin", D: "Pin only" };

/** Numbers for ordinary pins (1, 2, 3 ...); centre / start / end pins have their own look. */
export function pinLabels(markers: Array<{ role?: PinRole }>): string[] {
  let n = 0;
  return markers.map((m) => (m.role === "start" ? "A" : m.role === "end" ? "B" : m.role === "center" ? "•" : String(++n)));
}

/** Index in `markers` of the n-th numbered pin (the one a list calls "n", counting from 1). */
export function numberedIndex(markers: Array<{ role?: PinRole }>, n: number): number {
  let k = 0;
  for (let i = 0; i < markers.length; i++) if (!markers[i].role && ++k === n) return i;
  return -1;
}

export const gradeOf = (score: number): "A" | "B" | "C" | "D" => (score >= 70 ? "A" : score >= 45 ? "B" : score >= 25 ? "C" : "D");
