import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { encodeQr } from "../../dist/qr/encode.js";
import { assert } from "../helpers/assert.js";

const ROOT = GLib.path_get_dirname(
  GLib.path_get_dirname(GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0])),
);

async function render(Gtk, Graphene, window, area) {
  const paintable = Gtk.WidgetPaintable.new(area);
  window.present();

  return new Promise((resolve, reject) => {
    let attempts = 100;
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20, () => {
      try {
        const width = area.get_width();
        const height = area.get_height();
        const renderer = window.get_renderer();
        if (width > 0 && height > 0 && renderer) {
          const snapshot = new Gtk.Snapshot();
          paintable.snapshot(snapshot, width, height);
          const node = snapshot.to_node();
          if (node) {
            const viewport = new Graphene.Rect().init(0, 0, width, height);
            resolve(renderer.render_texture(node, viewport).save_to_png_bytes());
            return GLib.SOURCE_REMOVE;
          }
        }
        if (--attempts > 0) return GLib.SOURCE_CONTINUE;
        reject(new Error("The QR DrawingArea produced no render node"));
      } catch (error) {
        reject(error);
      }
      return GLib.SOURCE_REMOVE;
    });
  });
}

function decode(python, png) {
  const process = Gio.Subprocess.new(
    [python, `${ROOT}/tests/qr/decode-png.py`],
    Gio.SubprocessFlags.STDIN_PIPE |
      Gio.SubprocessFlags.STDOUT_PIPE |
      Gio.SubprocessFlags.STDERR_PIPE,
  );
  const [ok, output] = process.communicate(png, null);
  assert(ok && process.get_successful(), "ZXing-C++ could not decode the rendered QR");
  return new TextDecoder().decode(output.get_data());
}

export async function run() {
  const python = GLib.getenv("PROVIDER_LIMITS_QR_PYTHON");
  const unavailable = (reason) => [
    python
      ? { name: "QR renderer verification", passed: false, error: reason }
      : { name: "QR renderer verification", skipped: true, reason },
  ];
  let Gtk;
  let Graphene;
  try {
    ({ default: Gtk } = await import("gi://Gtk?version=4.0"));
    ({ default: Graphene } = await import("gi://Graphene?version=1.0"));
  } catch {
    return unavailable("Gtk4 or Graphene unavailable");
  }
  if (!Gtk.init_check()) return unavailable("no display");

  const { createQrDrawingArea } = await import("../../dist/qr/drawing-area.js");
  const [, bytes] = GLib.file_get_contents(`${ROOT}/api/examples/pair-uri.json`);
  const { uri } = JSON.parse(new TextDecoder().decode(bytes));
  const cases = [
    ["short address", "http://192.0.2.10"],
    ["pairing URI", uri],
    ["long hostname", uri.replace("192.0.2.10", `${"a".repeat(57)}.example`)],
  ];
  const results = [];
  for (const [label, payload] of cases) {
    const name = python
      ? `ZXing-C++ decodes the rendered ${label}`
      : `QR DrawingArea renders the ${label}`;
    const area = createQrDrawingArea(encodeQr(payload));
    const window = new Gtk.Window({
      child: area,
      decorated: false,
      default_width: area.get_content_width(),
      default_height: area.get_content_height(),
    });
    try {
      const png = await render(Gtk, Graphene, window, area);
      const pixels = png.get_data();
      assert(
        pixels?.[0] === 0x89 && pixels[1] === 0x50 && pixels[2] === 0x4e && pixels[3] === 0x47,
        "expected an in-memory PNG from the DrawingArea",
      );
      if (python) {
        assert(decode(python, png) === payload, "decoded data differs from the input");
      }
      results.push({ name, passed: true });
    } catch (error) {
      results.push({ name, passed: false, error: String(error) });
    } finally {
      area.set_draw_func(null);
      window.destroy();
    }
  }

  if (!python)
    results.push({
      name: "ZXing-C++ decodes the rendered QR",
      skipped: true,
      reason: "PROVIDER_LIMITS_QR_PYTHON is unset",
    });
  return results;
}
