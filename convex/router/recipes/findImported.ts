import { ConvexError, v } from "convex/values";

import { findManyBySource } from "@convex/functions/recipes/findBySource";
import { authQuery } from "@convex/procedures";

/** How many links one call may ask about: the grid's newest import cards. `useImportedRecipes` asks no more. */
const MAX_URLS = 5;

/**
 * Of the links the app is importing (at most `MAX_URLS`), the ones a live recipe was already
 * imported from, each with that recipe and the link as sent.
 *
 * A reactive query rather than a poll: Convex re-runs it when the recipe is written, so an import
 * card leaves the moment its recipe exists, even when the app never heard the import's answer
 * (`findManyBySource`).
 *
 * The bound is checked here, at the boundary, because this export decides what a caller may ask;
 * a validator cannot cap an array's length. `authed` though no row is the caller's: any signed-in
 * cook may read any live recipe (ADR 0014), and only a signed-in cook imports.
 */
export const authed = authQuery({
  args: { urls: v.array(v.string()) },
  returns: v.array(v.object({ url: v.string(), recipeId: v.id("recipes") })),
  handler: (ctx, { urls }) => {
    if (urls.length > MAX_URLS) {
      throw new ConvexError({ code: "INVALID_INPUT" as const, message: `At most ${MAX_URLS} links at once` });
    }
    return findManyBySource(ctx, { urls });
  },
});
