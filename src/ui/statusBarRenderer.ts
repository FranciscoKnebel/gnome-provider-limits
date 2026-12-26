import type St from "gi://St";

import { clearChildren } from "../helpers/children.js";
import type { MonitorDisplayModel } from "./displayModel.js";
import type { MonitorViewContext } from "./viewContext.js";
import { phaseResult, type PhaseMessages, type SpinnerPresentation } from "./viewMessages.js";

export interface StatusBarSectionRenderer {
  render(context: MonitorViewContext): void;
  dispose(): void;
}

/** Shared render skeleton: clear, derive the phase, then render that view. */
export abstract class StatusBarRenderer implements StatusBarSectionRenderer {
  protected readonly parent: St.BoxLayout;

  constructor(parent: St.BoxLayout) {
    this.parent = parent;
  }

  render(context: MonitorViewContext): void {
    this.dispose();
    this.renderView(context);
  }

  dispose(): void {
    clearChildren(this.parent, (child) => child.destroy());
  }

  protected renderPlaceholderFor(
    context: MonitorViewContext,
    messages: PhaseMessages,
    factory: (message: SpinnerPresentation) => St.Widget,
  ): boolean {
    const phase = phaseResult(context, messages);
    if (phase.kind !== "placeholder" || phase.message.kind !== "spinner") return false;
    this.parent.add_child(factory(phase.message));
    return true;
  }

  /** Adds one widget per provider model, in canonical order. */
  protected renderSegments(
    models: readonly MonitorDisplayModel[],
    build: (model: MonitorDisplayModel, index: number) => St.Widget,
  ): void {
    models.forEach((model, index) => this.parent.add_child(build(model, index)));
  }

  protected abstract renderView(context: MonitorViewContext): void;
}
