/**
 * The editor's selection tools, in toolbar order. Shared by the editor page
 * and the homepage. Screenshots live at `public/static/editor/<name>-<width>.webp`.
 */
export interface SelectionTool {
  title: string;
  /** Screenshot name without its width suffix. */
  name: string;
  widths: [number, number];
  width: number;
  height: number;
  alt: string;
  text: string;
}

export const SELECTION_TOOLS: SelectionTool[] = [
  {
    title: "Brush",
    name: "tool-brush",
    widths: [800, 1440],
    width: 1440,
    height: 900,
    alt: "A red brush stroke and a green brush preview on the ground of a splat",
    text: "Paint the selection with the mouse.",
  },
  {
    title: "Rectangle",
    name: "tool-rect",
    widths: [800, 1440],
    width: 1440,
    height: 900,
    alt: "A rectangle selection being dragged over the ground of a splat",
    text: "Drag a rectangle on screen.",
  },
  {
    title: "Polygon",
    name: "tool-polygon",
    widths: [800, 1440],
    width: 1440,
    height: 900,
    alt: "A polygon outline with editable corner points around a boulder",
    text: "Click points, adjust them after the loop closes, press Enter.",
  },
  {
    title: "Lasso",
    name: "tool-lasso",
    widths: [800, 1440],
    width: 1440,
    height: 900,
    alt: "A freehand lasso outline around part of a boulder",
    text: "Draw a free outline around the area.",
  },
  {
    title: "Ring",
    name: "tool-ring",
    widths: [800, 1440],
    width: 1440,
    height: 900,
    alt: "Green rings marking large Gaussians above a boulder",
    text: "Selects by each Gaussian's outer ring. Made for large, transparent floaters.",
  },
  {
    title: "Color",
    name: "tool-color",
    widths: [800, 1600],
    width: 1600,
    height: 1000,
    alt: "Ground splats of a similar color selected with the eyedropper",
    text: "Pick a color with the eyedropper; similar colors are selected too.",
  },
  {
    title: "Box",
    name: "tool-box",
    widths: [800, 1120],
    width: 1120,
    height: 700,
    alt: "A 3D selection box with handles placed over part of a boulder",
    text: "A 3D box to move, rotate and scale. It selects instead of cropping.",
  },
  {
    title: "Sphere",
    name: "tool-sphere",
    widths: [800, 1120],
    width: 1120,
    height: 700,
    alt: "A 3D selection sphere around part of a boulder",
    text: "The same as a sphere, for rounded regions.",
  },
];
