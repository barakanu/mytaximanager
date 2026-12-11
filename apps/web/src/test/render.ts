import { act, createElement, type ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";

/**
 * Mounting a component or a hook in the browser-like project, with every
 * effect flushed before the test goes on (`act`).
 *
 * Twenty lines rather than a testing library: the tests here drive when the
 * offline hooks drain, wake and report, not what a screen looks like.
 */

const mounted = new Set<{ readonly root: Root; readonly container: HTMLElement }>();

export interface Rendered {
  readonly container: HTMLElement;
  rerender(node: ReactNode): Promise<void>;
  unmount(): Promise<void>;
}

/** Mounts `node` into a fresh container. */
export async function render(node: ReactNode): Promise<Rendered> {
  const container = document.createElement("div");
  document.body.append(container);
  const entry = { root: createRoot(container), container };
  mounted.add(entry);
  await act(async () => entry.root.render(node));
  return {
    container,
    rerender: (next) => act(async () => entry.root.render(next)),
    unmount: async () => {
      if (!mounted.delete(entry)) return;
      await act(async () => entry.root.unmount());
      container.remove();
    },
  };
}

/** Runs `hook` inside a component, and hands back what it last returned. */
export async function renderHook<Props, Result>(hook: (props: Props) => Result, props: Props) {
  const result = { current: undefined as Result };
  function Probe({ props: current }: { readonly props: Props }) {
    result.current = hook(current);
    return null;
  }
  const view = await render(createElement(Probe, { props }));
  return {
    result,
    rerender: (next: Props) => view.rerender(createElement(Probe, { props: next })),
    unmount: view.unmount,
  };
}

/** Takes down every tree a test mounted. */
export async function unmountAll(): Promise<void> {
  for (const { root, container } of [...mounted]) {
    await act(async () => root.unmount());
    container.remove();
  }
  mounted.clear();
}
