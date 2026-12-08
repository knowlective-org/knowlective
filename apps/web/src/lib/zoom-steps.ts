// Zoom in steps, relative to the thing fitted to the window (1): the PDF
// block's full screen and the image lightbox. Dependency-free.
export const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4];

export function nextZoom(zoom: number, by: 1 | -1): number {
  if (by > 0) return ZOOM_STEPS.find((z) => z > zoom + 1e-6) ?? zoom;
  return [...ZOOM_STEPS].reverse().find((z) => z < zoom - 1e-6) ?? zoom;
}
