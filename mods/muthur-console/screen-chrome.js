import { h_flex, v_flex } from "gpui-base";

export const bezel = "#101c1e";
export const faceRim = "#435954";

export function inspectorSurface(id, theme) {
  // The terminal supplies the shared edge at the left of the inspector.
  return v_flex()
    .id(id)
    .size_full()
    .min_h(0)
    .overflow_hidden()
    .border_t(1)
    .border_r(1)
    .border_b(1)
    .border_color(faceRim)
    .text_color(theme.foreground)
    .text_size(13);
}

export function inspectorHeader(height) {
  return h_flex()
    .h(height)
    .flex_none()
    .px(14)
    .gap(8)
    .items_center()
    .bg(bezel)
    .border_b(1)
    .border_color(faceRim);
}
