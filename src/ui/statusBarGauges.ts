import Clutter from "gi://Clutter";
import St from "gi://St";

import { connectRepaint, drawMicroRing } from "./cairoDrawing.js";
import { StatusBarRenderer } from "./statusBarRenderer.js";
import { buildStatusSegment, spinnerLabel, statusValueLabels } from "./statusBarSegments.js";
import type { MonitorViewContext } from "./viewContext.js";
import { statusGaugesMessages } from "./viewMessages.js";

const MICRO_GAUGE_SIZE = 14;

export class GaugesStatusBarRenderer extends StatusBarRenderer {
  protected override renderView(context: MonitorViewContext): void {
    const loading = this.renderPlaceholderFor(context, statusGaugesMessages, (message) =>
      spinnerLabel(message, "pl-status-placeholder"),
    );
    if (loading) return;

    this.renderSegments(context.models, (model) =>
      buildStatusSegment(model, { segmentClass: "pl-micro-gauge-segment" }, (current) => {
        const gaugeArea = new St.DrawingArea({
          width: MICRO_GAUGE_SIZE,
          height: MICRO_GAUGE_SIZE,
          style_class: "pl-micro-gauge-canvas",
          y_align: Clutter.ActorAlign.CENTER,
        });
        connectRepaint(gaugeArea, drawMicroRing, current.facts.meter);
        return { beforeName: [gaugeArea], afterName: statusValueLabels(current) };
      }),
    );
  }
}
