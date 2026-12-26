import { test } from "node:test";

import { assert, load } from "../helpers/node-harness.mjs";

const { clearChildren } = load("src/helpers/children.ts");

function ActionRow(props) {
  Object.assign(this, props);
}

class ListBoxStub {
  constructor() {
    this.children = [];
    this.classes = [];
  }
  add_css_class(name) {
    this.classes.push(name);
  }
  get_first_child() {
    return this.children[0] ?? null;
  }
  append(child) {
    child.parent = this;
    this.children.push(child);
  }
  remove(child) {
    const index = this.children.indexOf(child);
    assert.ok(index >= 0, "removed child belongs to the list");
    this.children.splice(index, 1);
    child.parent = null;
  }
}

function createHarness(initialValues) {
  let nextId = 0;
  const active = new Map();
  const settings = {
    connect(signal, _fn) {
      const id = ++nextId;
      active.set(id, signal);
      return id;
    },
    disconnect(id) {
      assert.ok(active.delete(id), `handler ${id} is still connected`);
    },
  };
  const cleanups = [];
  const buildRow = (value) => {
    const handlerId = settings.connect(`changed::${value}`, () => {});
    return {
      get_next_sibling() {
        const siblings = this.parent?.children ?? [];
        return siblings[siblings.indexOf(this) + 1] ?? null;
      },
      cleanup() {
        settings.disconnect(handlerId);
        cleanups.push(value);
      },
    };
  };
  const { buildReorderableList } = load("src/ui/prefs/shared.ts", {
    Adw: {
      ActionRow,
    },
    Gdk: {},
    Gio: {},
    GObject: {},
    Gtk: { ListBox: ListBoxStub, SelectionMode: { NONE: 0 }, AccessibleRole: { LIST: 1 } },
    clearChildren,
  });
  const buildList = () =>
    buildReorderableList(settings, "monitor-order", () => initialValues, buildRow);
  return { active, cleanups, buildList };
}

test("rebuilding the Monitor list cleans up rows instead of leaking settings handlers", () => {
  const h = createHarness(["codex", "claude"]);
  const list = h.buildList();

  assert.equal(h.active.size, 3, "one list handler plus one handler per row");
  assert.deepEqual(h.cleanups, []);

  list.render();
  assert.deepEqual(h.cleanups, ["codex", "claude"], "each replaced row is cleaned up once");
  assert.equal(h.active.size, 3, "old row handlers are gone before new rows are built");

  list.render();
  list.render();
  assert.equal(h.cleanups.length, 6, "every rebuild cleans up the previous rows");
  assert.equal(h.active.size, 3, "handlers do not accumulate across rebuilds");

  list.destroy();
  assert.equal(h.active.size, 0, "destroy releases the list-level handler and cleans up all rows");
  assert.equal(list.listBox.children.length, 0, "destroy clears the list box");
  list.destroy();
  list.render();
  assert.equal(h.active.size, 0, "double destroy and post-destroy render are no-ops");
});
