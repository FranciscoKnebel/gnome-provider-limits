export class PanelActor {
  constructor(props = {}) {
    Object.assign(this, props);
    this.children = [];
    this.styleClasses = new Set();
    this.handlers = new Map();
    this.visible = props.visible ?? true;
    this.reactive = props.reactive ?? false;
    this.text = props.text ?? "";
    this.accessible_name = props.accessible_name ?? "";
  }
  add_child(child) {
    this.children.push(child);
    child.parent = this;
  }
  remove_child(child) {
    this.children = this.children.filter((value) => value !== child);
    child.parent = null;
  }
  add_style_class_name(cls) {
    this.styleClasses.add(cls);
  }
  remove_style_class_name(cls) {
    this.styleClasses.delete(cls);
  }
  connect(name, fn) {
    const handlers = this.handlers.get(name) ?? [];
    handlers.push(fn);
    this.handlers.set(name, handlers);
    return handlers.length;
  }
  fire(name, ...args) {
    for (const fn of this.handlers.get(name) ?? []) fn(...args);
  }
  get_first_child() {
    return this.children[0] ?? null;
  }
  get_next_sibling() {
    const siblings = this.parent?.children ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  get_stage() {
    return {};
  }
}

export const Clutter = {
  ActorAlign: { CENTER: 0, START: 1, END: 2 },
  KEY_Return: 1,
  KEY_KP_Enter: 2,
  KEY_space: 3,
  KEY_Left: 4,
  KEY_Right: 5,
  EVENT_STOP: 1,
  EVENT_PROPAGATE: 0,
};
