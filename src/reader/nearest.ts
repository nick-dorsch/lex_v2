/** Where something is on the screen. */
export interface Box {
  index: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const outside = (at: number, from: number, to: number) => Math.max(from - at, 0, at - to);

/**
 * The index of the box a touch between words belongs to: the nearest one on the nearest line of
 * text. Null when the touch is further than `reach` above or below all of them.
 */
export function nearestBox(x: number, y: number, boxes: Box[], reach: number): number | null {
  const away = (b: Box) => outside(y, b.top, b.bottom);
  const beside = (b: Box) => outside(x, b.left, b.right);
  if (boxes.length === 0) return null;
  const closest = boxes.reduce((a, b) => (away(b) < away(a) ? b : a));
  if (away(closest) > reach) return null;
  // Boxes on one line differ a little in height, so the line is whatever crosses its middle.
  const middle = (closest.top + closest.bottom) / 2;
  const line = boxes.filter((b) => b.top <= middle && b.bottom >= middle);
  return line.reduce((a, b) => (beside(b) < beside(a) ? b : a)).index;
}
