import Clutter from "gi://Clutter";
import St from "gi://St";

export type BoxLayoutOrientationProps =
  | { orientation: Clutter.Orientation; vertical?: never }
  | { orientation?: never; vertical: boolean };

const HAS_ORIENTATION_PROPERTY = "orientation" in St.BoxLayout.prototype;

export function boxLayoutOrientation(vertical: boolean): BoxLayoutOrientationProps {
  // GNOME Shell 45 to 47 require `vertical`; newer shells use `orientation`.
  if (HAS_ORIENTATION_PROPERTY) {
    return {
      orientation: vertical ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL,
    };
  }
  return { vertical };
}
