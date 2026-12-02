import { convexTest } from "convex-test";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { insertTestRecipe } from "@convex/functions/recipes/__tests__/recipes.fixtures";
import { modules } from "@convex/lib/__tests__/modules.fixtures";
import { warmActions } from "@convex/lib/__tests__/warmUp.fixtures";

import { api } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import { enforceRateLimit } from "../../../functions/rateLimits/enforceRateLimit";
import { registerRateLimiter, warmRateLimiter } from "../../../lib/__tests__/rateLimiter.fixtures";
import { rateLimitFor } from "../../../lib/rateLimits";
import schema from "../../../schema";

/** @convex-dev/auth encodes identity as `<userId>|<sessionId>`; getAuthUserId reads the first half. */
const asUser = (userId: string) => ({ subject: `${userId}|test-session` });

/** The tool, mocked whole: it calls two image models, and this file may call neither. */
const generateRun = vi.hoisted(() => vi.fn());

vi.mock("@convex/agent/tools/generateRecipeImages", () => ({ generateRecipeImages: { run: generateRun } }));

beforeAll(() =>
  warmActions(
    modules,
    "/convex/router/recipes/generateImages.",
    "/convex/router/recipes/getOne.",
    "/convex/router/recipes/createOne.",
    "/convex/router/ingredients/resolve.",
  ).then(warmRateLimiter),
);

let t: ReturnType<typeof convexTest>;

beforeEach(() => {
  t = convexTest(schema, modules);
  registerRateLimiter(t);
  generateRun.mockReset();
  // No image comes back, so nothing is uploaded: what is left to assert is the gate, and the persist.
  generateRun.mockResolvedValue({ plateImage: null, coverImage: null });
});

const seedUser = (name: string, role: "USER" | "ADMIN") =>
  t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { name });
    await ctx.db.insert("usersExtended", { userId, role, updatedAt: Date.now() });

    return userId;
  });

const seedRecipe = () =>
  t.run((ctx) =>
    insertTestRecipe(ctx.db, {
      status: "generated",
      title: { values: { en: "Fried chicken" }, meta: {} },
      description: { values: { en: "Crispy." }, meta: {} },
      instructions: { values: { en: "- Fry the chicken." }, meta: {} },
      servings: 4,
      difficulty: 2,
      cuisine: "american",
      timings: { cooking: 20 },
      search: { en: "chicken" },
      isGlutenFree: true,
      isDairyFree: true,
      isNutFree: true,
      updatedAt: 1,
    }),
  );

const regenerate = (userId: Id<"users">, recipeId: Id<"recipes">) =>
  t.withIdentity(asUser(userId)).action(api.router.recipes.generateImages.admin, { recipeId });

describe("router/recipes/generateImages", () => {
  test("rejects an unauthenticated caller before the model runs", async () => {
    const recipeId = await seedRecipe();

    await expect(t.action(api.router.recipes.generateImages.admin, { recipeId })).rejects.toThrow();

    expect(generateRun).not.toHaveBeenCalled();
  });

  /** The gate (C5): a cook who is not an admin is refused by the builder, before a token is spent. */
  test("rejects a cook who is not an admin", async () => {
    const cookId = await seedUser("Cook", "USER");
    const recipeId = await seedRecipe();

    await expect(regenerate(cookId, recipeId)).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    expect(generateRun).not.toHaveBeenCalled();
  });

  /** ADR 0018: an admin is not exempt, only allowed more. */
  test("refuses an admin who used up the allowance, before the model runs", async () => {
    const adminId = await seedUser("Admin", "ADMIN");
    const recipeId = await seedRecipe();
    const limit = rateLimitFor("recipeImages", true);
    for (let spent = 0; spent < (limit.capacity ?? limit.rate); spent++)
      await t.run((ctx) => enforceRateLimit({ ...ctx, userId: adminId, user: { role: "ADMIN" } }, "recipeImages"));

    await expect(regenerate(adminId, recipeId)).rejects.toMatchObject({ data: { code: "RATE_LIMITED" } });

    expect(generateRun).not.toHaveBeenCalled();
  });

  /** S3 is not stubbed, so no image can be saved here: what is pinned is the render ran for this admin. */
  test("renders the recipe an admin asked for, and fails when no image came back", async () => {
    const adminId = await seedUser("Admin", "ADMIN");
    const recipeId = await seedRecipe();

    await expect(regenerate(adminId, recipeId)).rejects.toMatchObject({ data: { code: "INTERNAL" } });

    expect(generateRun).toHaveBeenCalledWith(
      expect.objectContaining({ userId: adminId }),
      expect.objectContaining({ name: "Fried chicken" }),
    );
  });

  /** The load comes before the token: a recipe that is gone costs the admin none of the allowance. */
  test("refuses a recipe that no longer exists without spending a token", async () => {
    const adminId = await seedUser("Admin", "ADMIN");
    const recipeId = await seedRecipe();
    await t.run((ctx) => ctx.db.delete(recipeId));
    const limit = rateLimitFor("recipeImages", true);
    for (let spent = 1; spent < (limit.capacity ?? limit.rate); spent++)
      await t.run((ctx) => enforceRateLimit({ ...ctx, userId: adminId, user: { role: "ADMIN" } }, "recipeImages"));

    await expect(regenerate(adminId, recipeId)).rejects.toThrow();

    // One token was left before the call; it is still there.
    await t.run((ctx) => enforceRateLimit({ ...ctx, userId: adminId, user: { role: "ADMIN" } }, "recipeImages"));
    expect(generateRun).not.toHaveBeenCalled();
  });
});
