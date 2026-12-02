import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// `vi.mock` is hoisted above this by the transform, so the hook still loads against the mocks.
import { useImportedRecipes } from "../useImportedRecipes";

/**
 * Which recipe each importing link already is, keyed as the grid and the chat card key their
 * imports.
 *
 * `useQueryHeld` is mocked to answer what the test sets and record the args it was asked with.
 * Holding the last answer across new args and errors is `useQueryHeld`'s own rule, pinned in
 * `src/lib/convex/__tests__/client.test.tsx`; here it is only what the hook reaches for.
 */
const state = vi.hoisted(() => ({
  asked: [] as unknown[],
  answer: undefined as { url: string; recipeId: string }[] | undefined,
}));

vi.mock("~/lib/convex/client", () => ({
  useQueryHeld: (_query: unknown, args: unknown) => {
    state.asked.push(args);
    return { data: args === "skip" ? undefined : state.answer };
  },
}));

const REEL = "https://www.instagram.com/reel/ABC123/";
const PAGE = "https://www.marmiton.org/recettes/tarte.aspx";

beforeEach(() => {
  state.asked = [];
  state.answer = undefined;
});

describe("useImportedRecipes", () => {
  it("keys each answered link as its import is keyed", () => {
    state.answer = [{ url: REEL, recipeId: "recipe-1" }];

    const { result } = renderHook(() => useImportedRecipes([REEL, PAGE]));

    expect([...result.current]).toEqual([["instagram.com/reel/ABC123", "recipe-1"]]);
  });

  it("asks nothing when no link is importing", () => {
    const { result } = renderHook(() => useImportedRecipes([]));

    expect(state.asked).toEqual(["skip"]);
    expect(result.current.size).toBe(0);
  });

  it("asks about the first 5 links of 7", () => {
    const urls = Array.from({ length: 7 }, (_, i) => `https://example.com/recipe-${i}`);

    renderHook(() => useImportedRecipes(urls));

    expect(state.asked.at(-1)).toEqual({ urls: urls.slice(0, 5) });
  });

  it("is empty before any answer, so the cards behave as without it", () => {
    const { result } = renderHook(() => useImportedRecipes([REEL]));

    expect(result.current.size).toBe(0);
  });
});
