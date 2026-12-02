import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";

// `vi.mock` is hoisted above this by the transform, so the hook still loads against the mocks.
import { useRegenerateRecipeImages } from "../useRegenerateRecipeImages";

/** `useVerifyRecipe.test.tsx`'s seam: Convex mocked at `~/lib/convex/client`, the action held open per test. */
const state = vi.hoisted(() => ({
  calls: 0,
  role: "ADMIN" as "ADMIN" | "USER",
  settle: undefined as { resolve: (value: unknown) => void; reject: (reason: unknown) => void } | undefined,
}));

vi.mock("~/modules/auth/hooks", () => ({ useAuth: () => ({ user: { role: state.role } }) }));

vi.mock("~/lib/convex/client", () => ({
  useAction: () => ({
    action: () => {
      state.calls += 1;

      return new Promise((resolve, reject) => {
        state.settle = { resolve, reject };
      });
    },
  }),
}));

let store = createStore();

const render = (id: string) =>
  renderHook(() => useRegenerateRecipeImages(id), {
    wrapper: ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>,
  });

beforeEach(() => {
  state.calls = 0;
  state.role = "ADMIN";
  state.settle = undefined;
  store = createStore();
});

describe("useRegenerateRecipeImages", () => {
  it("offers the button to an admin only", () => {
    expect(render("recipe-1").result.current.canRegenerate).toBe(true);

    state.role = "USER";
    expect(render("recipe-1").result.current.canRegenerate).toBe(false);
  });

  it("regenerates once however many times it is pressed while the first render runs", async () => {
    const { result } = render("recipe-1");

    act(() => void result.current.regenerate());
    await waitFor(() => expect(result.current.isRegenerating).toBe(true));

    act(() => void result.current.regenerate());

    expect(state.calls).toBe(1);
  });

  it("is idle again once the images are rendered", async () => {
    const { result } = render("recipe-1");

    act(() => void result.current.regenerate());
    await waitFor(() => expect(state.settle).toBeDefined());
    await act(async () => state.settle!.resolve({ plateImageId: null, coverImageId: null }));

    expect(result.current.isRegenerating).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("keeps the error of a render that failed", async () => {
    const { result } = render("recipe-1");
    const failure = new Error("model down");

    act(() => void result.current.regenerate());
    await waitFor(() => expect(state.settle).toBeDefined());
    await act(async () => state.settle!.reject(failure));

    expect(result.current.error).toBe(failure);
    expect(result.current.isRegenerating).toBe(false);
  });

  it("still shows a running render after the screen came back", async () => {
    const leaving = render("recipe-1");

    act(() => void leaving.result.current.regenerate());
    await waitFor(() => expect(leaving.result.current.isRegenerating).toBe(true));
    leaving.unmount();

    expect(render("recipe-1").result.current.isRegenerating).toBe(true);
    expect(render("recipe-2").result.current.isRegenerating).toBe(false);
  });
});
