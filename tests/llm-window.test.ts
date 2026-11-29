import assert from "node:assert/strict";
import test from "node:test";
import { watchLLMWindows } from "../src/llm-window.ts";

test("watchLLMWindows continues disposing live windows after one integration throws", () => {
  const globals = globalThis as Record<string, unknown>;
  const { Services: previousServices, Zotero: previousZotero } = globals;
  const errors: Error[] = [];
  let registeredObserver: { observe(subject: nsISupports, topic: string): void } | undefined;
  let unregistered = 0;

  class FakeMutationObserver {
    disconnectCount = 0;

    constructor(_callback: MutationCallback) {}

    observe() {}

    disconnect() {
      this.disconnectCount++;
    }
  }

  function makeWindow(throwOnStyleRemove = false) {
    const state = { observer: undefined as FakeMutationObserver | undefined, removedStyles: 0 };
    const style = {
      textContent: "",
      remove() {
        state.removedStyles++;
        if (throwOnStyleRemove) throw new Error("dead style wrapper");
      },
    };
    const doc = {
      readyState: "complete",
      URL: "chrome://zotero/content/reader.xhtml",
      documentElement: { append() {} },
      createElementNS() {
        return style;
      },
      querySelectorAll() {
        return [];
      },
    };
    const win = {
      closed: false,
      document: doc,
      MutationObserver: class extends FakeMutationObserver {
        constructor(callback: MutationCallback) {
          super(callback);
          state.observer = this;
        }
      },
      requestAnimationFrame() {
        return 0;
      },
      cancelAnimationFrame() {},
    };
    return { win: win as unknown as Window & typeof globalThis, state };
  }

  const broken = makeWindow(true);
  const live = makeWindow();
  const windows = [broken.win, live.win];
  globals.Zotero = { locale: "en-US", logError: (error: Error) => errors.push(error) };
  globals.Services = {
    ww: {
      registerNotification(value: nsIObserver) {
        registeredObserver = value as unknown as { observe(subject: nsISupports, topic: string): void };
      },
      unregisterNotification() {
        unregistered++;
      },
    },
    wm: {
      getEnumerator() {
        return windows.values();
      },
    },
  };

  try {
    const integration = watchLLMWindows({ mountPaper: () => () => {} });
    registeredObserver?.observe(broken.win as unknown as nsISupports, "domwindowclosed");

    assert.equal(errors.length, 1);
    assert.equal(broken.state.observer?.disconnectCount, 1);
    assert.equal(broken.state.removedStyles, 1);

    integration.dispose();

    assert.equal(unregistered, 1);
    assert.equal(errors.length, 1);
    assert.equal(broken.state.observer?.disconnectCount, 1);
    assert.equal(broken.state.removedStyles, 1);
    assert.equal(live.state.observer?.disconnectCount, 1);
    assert.equal(live.state.removedStyles, 1);

    integration.dispose();
    assert.equal(live.state.removedStyles, 1);
  } finally {
    globals.Services = previousServices;
    globals.Zotero = previousZotero;
  }
});
