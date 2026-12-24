import Gtk from "gi://Gtk?version=4.0";

import type { QrMatrix } from "./encode.js";

const DRAWING_SIZE = 320;
const QUIET_ZONE = 4;

export function createQrDrawingArea(matrix: QrMatrix): Gtk.DrawingArea {
  const area = new Gtk.DrawingArea({
    content_width: DRAWING_SIZE,
    content_height: DRAWING_SIZE,
  });
  area.set_draw_func((_area, context, width, height) => {
    try {
      context.setSourceRGB(1, 1, 1);
      context.paint();

      const size = matrix.length;
      const scale = Math.floor(Math.min(width, height) / (size + QUIET_ZONE * 2));
      if (scale === 0) return;
      const left = Math.floor((width - size * scale) / 2);
      const top = Math.floor((height - size * scale) / 2);
      context.setSourceRGB(0, 0, 0);
      for (const [y, row] of matrix.entries()) {
        for (const [x, dark] of row.entries()) {
          if (dark) context.rectangle(left + x * scale, top + y * scale, scale, scale);
        }
      }
      context.fill();
    } finally {
      context.$dispose();
    }
  });
  return area;
}
