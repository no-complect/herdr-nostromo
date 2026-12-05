import { div, image, svg } from "gpui-kit";

const providers = new Map([
  ["antigravity", "Antigravity"],
  ["antigravity-cli", "Antigravity"],
  ["agy", "Antigravity"],
  ["codex", "Codex"],
  ["codex-cli", "Codex"],
  ["grok", "Grok"],
  ["grok-build", "Grok"],
  ["claude", "Claude"],
  ["claude-code", "Claude"],
  ["claude code", "Claude"],
]);

export function providerName(p, app) {
  return (
    providers.get(app?.toLowerCase()) ??
    providers.get(p?.key?.toLowerCase()) ??
    providers.get(p?.name?.toLowerCase())
  );
}

export function programIcon(p, app, size, color) {
  const provider = providerName(p, app);
  if (provider) {
    return div()
      .size(size)
      .flex_none()
      .tooltip(provider)
      .child(image(`mods/muthur-agents/pixels/providers/${provider.toLowerCase()}.png`).size(size));
  }

  if (!p?.icon) return null;
  return p.tint
  ? svg(p.icon).size(size).flex_none().text_color(color)
  : image(p.icon).w(size).h(size).flex_none();
}
