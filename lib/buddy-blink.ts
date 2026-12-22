// Where the closed-eye picture goes on each plush buddy: [x, y, width, height] in the 0-100 buddy box.
// The pictures are /public/buddies/<shape>[-colour]-b.webp (made from the same photo, eyes closed). The Cool cloud has no eyes, so no entry.
export const BLINK: Record<string, [number, number, number, number]> = {
  ears: [18.36, 31.25, 64.45, 28.52],
  tile: [24.22, 31.64, 51.95, 27.73],
  goggles: [23.44, 52.34, 53.12, 23.83],
  puff: [31.25, 48.05, 37.11, 15.62],
  googly: [23.83, 34.77, 46.88, 33.59],
  daisy: [28.91, 33.2, 42.97, 21.09],
  felt: [31.64, 36.33, 36.72, 18.75],
  hexeyes: [19.14, 30.86, 61.72, 32.42],
  hexbuttons: [23.05, 34.77, 53.91, 25.39],
  specs: [26.17, 43.75, 48.05, 22.27],
  drop: [26.95, 37.11, 44.92, 24.22],
};
