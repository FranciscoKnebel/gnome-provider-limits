export async function initGtk() {
  let Gtk;
  let Adw;
  try {
    Gtk = (await import("gi://Gtk?version=4.0")).default;
    Adw = (await import("gi://Adw?version=1")).default;
  } catch (error) {
    return { reason: `Gtk/Adw typelibs unavailable: ${error.message ?? error}` };
  }
  if (!Gtk.init_check()) return { reason: "Gtk.init_check() failed (no display available)" };
  Adw.init();
  return { Gtk, Adw };
}

export function findWidget(widget, predicate) {
  if (predicate(widget)) return widget;
  for (let child = widget.get_first_child?.(); child; child = child.get_next_sibling()) {
    const found = findWidget(child, predicate);
    if (found) return found;
  }
  return null;
}
