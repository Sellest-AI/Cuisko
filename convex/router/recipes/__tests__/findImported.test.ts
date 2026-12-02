import { convexTest } from "convex-test";
import { beforeAll, beforeEach, describe, expect, test } from "vitest";

import { insertTestRecipe } from "@convex/functions/recipes/__tests__/recipes.fixtures";
import { modules } from "@convex/lib/__tests__/modules.fixtures";

import { api } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import schema from "../../../schema";

/**
 * Imports the module under test before any test is timed, so the first one is not billed for the
 * backend graph beneath it against Vitest's 5s timeout. See router/ingredients/__tests__/resolve.test.ts
 * for the measurement. Stops at the `.` so a `"use node"` sibling stays out.
 */
beforeAll(() =>
  Promise.all(
    Object.entries(modules)
      .filter(([path]) => path.startsWith("/convex/router/recipes/findImported."))
      .map(([, load]) => load()),
  ),
);

/** @convex-dev/auth encodes identity as `<userId>|<sessionId>`; getAuthUserId reads the first half. */
const asUser = (userId: string) => ({ subject: `${userId}|test-session` });

/** A reel as `importVideo` stores it: the Instagram adapter's spelling. */
const REEL_SOURCE = "https://www.instagram.com/p/ABC123/";
/** A web page as `importOne` stores it: `canonicalUrlOf`'s spelling. */
const PAGE_SOURCE = "https://www.marmiton.org/recettes/tarte.aspx";

let t: ReturnType<typeof convexTest>;

const seedUser = (name: string) =>
  t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { name });
    await ctx.db.insert("usersExtended", { userId, role: "USER", updatedAt: Date.now() });

    return userId;
  });

const seedRecipe = (userId: Id<"users">, sourceUrl: string, { isArchived = false } = {}) =>
  t.run((ctx) => insertTestRecipe(ctx.db, { userId, sourceUrl, isArchived }));

const findAs = (userId: Id<"users">, urls: string[]) =>
  t.withIdentity(asUser(userId)).query(api.router.recipes.findImported.authed, { urls });

beforeEach(() => {
  t = convexTest(schema, modules);
});

describe("router/recipes/findImported", () => {
  test("rejects an unauthenticated caller", async () => {
    await expect(t.query(api.router.recipes.findImported.authed, { urls: [] })).rejects.toThrow();
  });

  test("rejects more than 5 links", async () => {
    const userId = await seedUser("Franck");
    const urls = Array.from({ length: 6 }, (_, i) => `https://example.com/recipe-${i}`);

    await expect(findAs(userId, urls)).rejects.toThrow(/INVALID_INPUT|At most 5/);
  });

  test("matches the cook's own reel from the spelling they shared", async () => {
    const userId = await seedUser("Franck");
    const recipeId = await seedRecipe(userId, REEL_SOURCE);
    const shared = "https://instagram.com/reels/ABC123";

    expect(await findAs(userId, [shared])).toEqual([{ url: shared, recipeId }]);
  });

  test("matches the cook's own web page from a spelling with a tracker", async () => {
    const userId = await seedUser("Franck");
    const recipeId = await seedRecipe(userId, PAGE_SOURCE);
    const added = `${PAGE_SOURCE}?utm_source=chat`;

    expect(await findAs(userId, [added])).toEqual([{ url: added, recipeId }]);
  });

  test("matches a reel another cook imported", async () => {
    const userId = await seedUser("Franck");
    const recipeId = await seedRecipe(await seedUser("Paul"), REEL_SOURCE);

    expect(await findAs(userId, [REEL_SOURCE])).toEqual([{ url: REEL_SOURCE, recipeId }]);
  });

  test("does not match the cook's archived recipe", async () => {
    const userId = await seedUser("Franck");
    await seedRecipe(userId, REEL_SOURCE, { isArchived: true });

    expect(await findAs(userId, [REEL_SOURCE])).toEqual([]);
  });

  test("matches neither a short link nor text that is no address, without failing", async () => {
    const userId = await seedUser("Franck");
    await seedRecipe(userId, REEL_SOURCE);

    expect(await findAs(userId, ["https://vm.tiktok.com/ZMabc/", "not a link"])).toEqual([]);
  });

  test("returns only the link whose recipe exists, when two are importing", async () => {
    const userId = await seedUser("Franck");
    const recipeId = await seedRecipe(userId, REEL_SOURCE);

    expect(await findAs(userId, ["https://www.instagram.com/reel/XYZ789/", REEL_SOURCE])).toEqual([
      { url: REEL_SOURCE, recipeId },
    ]);
  });
});
