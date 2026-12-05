import { setTimeout as sleep } from "node:timers/promises";

// Track nested host tasks until idle. Errors propagate to the caller of flush().
export function taskContext() {
  const pending = [];
  return {
    focus_handle() {
      return { focus() {} };
    },

    notify() {},
    timer: { every() {} },
    sleep: () => sleep(1),

    spawn(fn) {
      let done = false;
      pending.push(
        Promise.resolve()
          .then(() => fn(this))
          .finally(() => {
            done = true;
          }),
      );
      return { is_done: () => done };
    },

    async flush() {
      while (pending.length) await Promise.all(pending.splice(0));
    },
  };
}
