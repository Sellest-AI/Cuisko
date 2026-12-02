import { renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// `vi.mock` is hoisted above this by the transform, so the hook still loads against the mocks.
import { type ImportInFlight, importsInFlightAtom } from "../atoms";
import { useImportsInFlight } from "../useImportsInFlight";

/**
 * The grid's import cards: one per import in flight, until a recipe exists for its link.
 *
 * `findImported` is mocked at `~/lib/convex/client`: it answers with the links the test says have
 * landed, and records the links it was asked about.
 */
const state = vi.hoisted(() => ({ landed: [] as string[], asked: [] as unknown[] }));

vi.mock("~/lib/convex/client", () => ({
  useQueryHeld: (_query: unknown, args: unknown) => {
    state.asked.push(args);
    if (args === "skip") return { data: undefined };
    const { urls } = args as { urls: string[] };
    return { data: urls.filter((url) => state.landed.includes(url)).map((url) => ({ url, recipeId: `r-${url}` })) };
  },
}));

const REEL_A = "https://www.instagram.com/reel/AAA/";
const REEL_B = "https://www.instagram.com/reel/BBB/";

let store: ReturnType<typeof createStore>;
const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;

/** A lost import: the app will never hear its answer, so only the recipe existing can end its card. */
const _lost = (url: string, startedAt: number): ImportInFlight => ({
  url,
  startedAt,
  expectedMs: 180_000,
  status: "lost",
  recipe: new Promise(() => {}),
});

beforeEach(() => {
  store = createStore();
  state.landed = [];
  state.asked = [];
});

describe("useImportsInFlight", () => {
  it("drops the card whose recipe landed, and keeps the other", () => {
    store.set(
      importsInFlightAtom,
      new Map([
        ["instagram.com/reel/AAA", _lost(REEL_A, Date.now() - 2_000)],
        ["instagram.com/reel/BBB", _lost(REEL_B, Date.now() - 1_000)],
      ]),
    );
    state.landed = [REEL_A];

    const { result } = renderHook(() => useImportsInFlight(), { wrapper });

    expect(result.current.map(({ key }) => key)).toEqual(["instagram.com/reel/BBB"]);
  });

  it("asks about the newest imports first", () => {
    store.set(
      importsInFlightAtom,
      new Map([
        ["instagram.com/reel/AAA", _lost(REEL_A, Date.now() - 2_000)],
        ["instagram.com/reel/BBB", _lost(REEL_B, Date.now() - 1_000)],
      ]),
    );

    renderHook(() => useImportsInFlight(), { wrapper });

    expect(state.asked.at(-1)).toEqual({ urls: [REEL_B, REEL_A] });
  });
});
