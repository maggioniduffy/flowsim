type Point = [number, number];
type Colour = number[];
export const vectorStyle = { pathWidth: 2, outletRadius: 5, pointRadius: 10, markerWidth: 2, labelSize: 12, sectionRadius: 5 };
export interface VectorOverlayData {
  catchment: Point[][]; outlet: Point; points: Point[]; section: Point[];
  colours: { text: Colour; water: Colour; casing: Colour; pointLabel?: Colour };
}
const colour = (rgb: Colour, alpha = 1) => `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
export function drawVectorOverlay(ctx: CanvasRenderingContext2D, width: number, height: number,
  project: (point: Point) => number[], data: VectorOverlayData): void {
  ctx.clearRect(0, 0, width, height);
  const { text, water, casing, pointLabel = text } = data.colours;
  const path = (points: Point[], color: string) => {
    if (!points.length) return;
    ctx.beginPath();
    points.forEach((point, i) => { const [x, y] = project(point); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
    ctx.strokeStyle = color; ctx.lineWidth = vectorStyle.pathWidth; ctx.stroke();
  };
  const marker = (point: Point, radius: number, fill: Colour, border?: Colour) => {
    const [x, y] = project(point); ctx.beginPath(); ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.fillStyle = colour(fill); ctx.fill();
    if (border) { ctx.strokeStyle = colour(border); ctx.lineWidth = vectorStyle.markerWidth; ctx.stroke(); }
  };
  data.catchment.forEach(points => path(points, colour(text, 0.8)));
  marker(data.outlet, vectorStyle.outletRadius, water, casing);
  data.points.forEach((point, i) => {
    marker(point, vectorStyle.pointRadius, casing, text);
    const [x, y] = project(point); ctx.fillStyle = colour(pointLabel); ctx.font = `${vectorStyle.labelSize}px Outfit, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(i + 1), x, y);
  });
  data.section.forEach(point => marker(point, vectorStyle.sectionRadius, text));
  if (data.section.length === 2) path(data.section, colour(text));
}
