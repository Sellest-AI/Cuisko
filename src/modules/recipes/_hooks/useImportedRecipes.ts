import { useMemo } from "react";

import { api, type Id } from "~/lib/convex/api";
import { useQueryHeld } from "~/lib/convex/client";

import { importKeyOf } from "../_model/importPath";

/** What `findImported` accepts in one call (its `MAX_URLS`): the two change together, or the query throws. */
const MAX_URLS = 5;

const _NONE: ReadonlyMap<string, Id<"recipes">> = new Map();

/**
 * Of the links being imported, the recipe each already is, by `importKeyOf` key.
 *
 * What lets an import card leave the moment its recipe exists, even when the app never heard the
 * import's answer: `findImported` is reactive, so the recipe being written is enough. Only the
 * first `MAX_URLS` links are asked; the caller orders them.
 *
 * **Held, not cached** (`useQueryHeld`): the links change whenever an import starts or settles, and
 * a cached query has no answer for new links yet, so a card already hidden would flash back until
 * the round trip lands. An error keeps the held answer too: a recipe that existed still exists. Empty
 * before the first answer, and when there is nothing to ask, so the cards then behave as without it.
 */
export const useImportedRecipes = (urls: readonly string[]): ReadonlyMap<string, Id<"recipes">> => {
  const asked = urls.slice(0, MAX_URLS);
  const { data } = useQueryHeld(api.router.recipes.findImported.authed, asked.length > 0 ? { urls: asked } : "skip");

  return useMemo(
    () => (data ? new Map(data.map(({ url, recipeId }) => [importKeyOf(url), recipeId])) : _NONE),
    [data],
  );
};
