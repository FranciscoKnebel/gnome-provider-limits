import type Clutter from "gi://Clutter";
import GObject from "gi://GObject";
import St from "gi://St";

type LegacyScrollView = St.ScrollView & {
  add_actor(actor: Clutter.Actor): void;
};

function isLegacyScrollView(scroll: St.ScrollView): scroll is LegacyScrollView {
  return "add_actor" in scroll;
}

export function isScrollableActor(actor: Clutter.Actor): actor is Clutter.Actor & St.Scrollable {
  return GObject.type_is_a(actor, St.Scrollable);
}

/** Attach an actor to a ScrollView on both modern and GNOME 45 shells. */
export function setScrollViewChild(
  scroll: St.ScrollView,
  actor: Clutter.Actor & St.Scrollable,
): void {
  if (typeof scroll.set_child === "function") {
    scroll.set_child(actor);
    return;
  }
  if (isLegacyScrollView(scroll)) scroll.add_actor(actor);
}
