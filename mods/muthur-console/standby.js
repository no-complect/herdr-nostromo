import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { settings, window as appWindow } from "herdr";

const insignia = String.raw`                 _________________
            _.-'  _______________  '-._
         .-'  _.-'               '-._  '-.
      .-'  .-'       U S C S S       '-.  '-.
    .'  .'        N O S T R O M O        '.  '.
   /  /             _..-----.._             \  \
  /  /          .-'      |      '-.          \  \
 /  /        .-'      \  |  /      '-.        \  \
/  /       .'      ----< * >----      '.       \  \
|  |     .'     .     /  |  \     __    .--.   |  |
|  |    /           /    |   .-''   '-.'  /    |  |
|  |   /      __..-----.._  /      .-' /-'  \  |  |
|  |  |   _.-'   .   . .::\/    .-' .-'|    |  |  |
|  |  |.-'    .    . .:::::\ .-' .-' .:/    |  |  |
|  |  |   .    .  . .:::::::\_.-' ..:-'     |  |  |
|  |  |     .  . .:::::::::::\--''          |  |  |
|  |__|_______________________\_____________|__|  |
|  |                1 8 0 2 8 6                |  |
|__|___________________________________________|__|`.split("\n");

function cursor(size) {
  return div()
    .id("standby-cursor")
    .relative()
    .w(Math.round(size * 0.55))
    .h(Math.round(size * 0.76))
    .bg("#baecb0")
    .loop("opacity", { from: 1, to: 0.3, period: 1050 })
    .children([2, 4, 6].map((r) =>
      div().absolute().left(-r).right(-r).top(-r).bottom(-r).bg("#81ff9010"),
    ));
}

export class Standby {
  width = 720;
  height = 560;

  render() {
    const scale = Math.min(1, (this.width - 24) / 357, (this.height - 24) / 282);
    const font = Math.floor(11 * scale);
    const prompt = Math.max(10, Math.min(16, Math.floor((this.width - 12) / 16)));
    const shortcut = appWindow()?.platform === "macos" ? "Cmd+N" : "Ctrl+Shift+N";

    return v_flex()
      .size_full()
      .items_center()
      .justify_center()
      .overflow_hidden()
      .font_family("Departure Mono")
      .on_size_change((size, cx) => {
        const zoom = settings().zoom || 1;
        const width = Math.round(size.width / zoom);
        const height = Math.round(size.height / zoom);
        if (width === this.width && height === this.height) return;

        this.width = width;
        this.height = height;
        cx.notify();
      })
      .when(font >= 8, (el) => el.child(
        v_flex()
          .flex_none()
          .text_size(font)
          .line_height(String(font + 1) + "px")
          .mb(font * 3)
          .children(insignia.map((line, row) =>
            div()
              .whitespace_nowrap()
              .text_color(row === 3 || row === 4 ? "#91c992" : row === 17 ? "#76aa79" : "#5b9264")
              .child(line),
          )),
      ))
      .child(
        h_flex()
          .items_center()
          .flex_none()
          .gap(Math.round(prompt * 0.64))
          .text_size(prompt)
          .text_color("#acddaa")
          .child(div().child("Press"))
          .child(div().text_color("#d4ffd0").child(shortcut))
          .child(div().child("to Start"))
          .child(cursor(prompt)),
      );
  }
}
