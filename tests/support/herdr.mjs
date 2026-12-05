// Record the native view's draw commands and callbacks without starting a terminal.
export const host = {
  agents: [],
  terminals: [],
  panes: [],
  spaces: [],
  overlays: [],
  visible: true,
};
const values = new Map();
globalThis.localStorage = {
  clear: () => values.clear(),

  getItem: (key) => values.get(key) ?? null,

  setItem: (key, value) => values.set(key, value),

  removeItem: (key) => values.delete(key),
};

export function div() {
  const data = {
    items: [],
    props: {},
    transitions: {},
  };
  return new Proxy(data, {
    get(target, key, node) {
      if (key in target) return target[key];
      if (key === "transition")
        return (property, policy) => {
          target.transitions[property] = policy;
          return node;
        };
      if (key === "child")
        return (item) => {
          target.items.push(item);
          return node;
        };
      if (key === "children")
        return (items) => {
          target.items.push(...items);
          return node;
        };
      if (key === "when") return (condition, fn) => (condition ? fn(node) : node);
      return (...args) => {
        target.props[key] = args;
        return node;
      };
    },
  });
}

export function nodes(root) {
  if (!root || typeof root !== "object") return [];
  return [root, ...root.items.flatMap(nodes)];
}

export function words(root) {
  return nodes(root).flatMap((n) => n.items.filter((i) => typeof i === "string"));
}
export const PathBuilder = {
  fill() {
    return this.stroke();
  },

  stroke() {
    const points = [];
    return {
      move_to(x, y) {
        points.push([x, y]);
        return this;
      },

      line_to(x, y) {
        points.push([x, y]);
        return this;
      },

      curve_to(x, y) {
        return this.line_to(x, y);
      },

      cubic_bezier_to(x, y) {
        points.push([x, y]);
        return this;
      },

      close() {
        return this;
      },

      add_polygon(vertices) {
        points.push(...vertices);
        return this;
      },

      build() {
        return points;
      },
    };
  },
};
globalThis.window = { paint_path: (path) => div().vertices(path) };
export const h_flex = div,
  v_flex = div,
  image = (source) => div().source(source),
  svg = div,
  v_virtual_list = div,
  Editor = { new: div },
  Input = { new: div };
export const EditorState = {
  new: (options) => ({ ...options, release() {} }),
};
export const InputState = {
  new: () => ({
    current: "",
    on() {},

    value() {
      return this.current;
    },

    set_value(value) {
      this.current = value;
    },
  }),
};
export const Scrollbar = { vertical: div },
  Background = { linear_gradient: (...args) => args },
  ScrollHandle = class {
    static new() {
      return new this();
    }

    scroll_to_item(index) {
      this.index = index;
    }
  },
  Popup = {},
  VirtualListScrollHandle = class {
    static new() {
      return new this();
    }

    release() {}
  };
export class View {}
export const agents = () => host.agents;

export const terminals = () => host.terminals;

export const spaces = () => host.spaces;

export const panes = () => host.panes;

export const checking = () => host.checking ?? false;

export const window = () => ({
  visible: host.visible,
  active: host.active,
  platform: host.platform,
});

export const exec = (...args) => host.exec(...args);

export const appHome = () => host.appHome ?? "/mock-herdr";

export const home = () => "/mock-home";

export const updates = () => ({});

export const hc = (...args) => host.hc?.(...args);

export const settings = () => ({ zoom: 1 });

export const theme = () => ({});

export const props = () => host.props ?? {};

export const focused = () => host.focused ?? {};

export const machines = () => [];

export const layout = () => host.layout ?? { children: [{ id: "sidebar", size: { px: 300 } }] };

export const layoutOptions = () => host.layoutOptions ?? {};

export const openOverlay = (spec) => host.overlays.push(spec);

export const setAgentOrder = () => {};

export const shared = (key) => host.shared?.[key] ?? null;

export const setShared = (key, value) => {
  (host.shared ??= {})[key] = value;
};

export const nextCommand = () => host.nextCommand?.();

export const run = (command, args) => host.run?.(command, args);

export const closeOverlay = (id) => host.closeOverlay?.(id);

export const readTextFile = async (...args) => host.readTextFile?.(...args) ?? null;

export const watchFolder = (...args) => host.watchFolder(...args);

export const writeTextFile = () => {};

export const knownAgents = async (...args) => host.knownAgents?.(...args) ?? [];
