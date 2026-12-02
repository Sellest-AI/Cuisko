import { useCallback } from "react";
import { useAtom } from "jotai";

import { api, type Id } from "~/lib/convex/api";
import { useAction } from "~/lib/convex/client";
import { useAuth } from "~/modules/auth/hooks";

import { imageRegenerationsAtom, type ImageRegeneration } from "./atoms";

/**
 * An admin's "Regenerate the images": the recipe's cover and plate rendered again by the server.
 *
 * `canRegenerate` is a convenience, not the gate — `generateImages.admin` refuses anyone who is not
 * an admin. The new images need no refetch: `useRecipe` is a live query on the row the server patches.
 */
export const useRegenerateRecipeImages = (id?: string) => {
  const { user } = useAuth();
  const { action } = useAction(api.router.recipes.generateImages.admin);

  const [regenerations, setRegenerations] = useAtom(imageRegenerationsAtom);
  const regeneration = id ? regenerations[id] : undefined;
  const isRegenerating = regeneration?.status === "regenerating";

  const regenerate = useCallback(async () => {
    if (!id || isRegenerating) return;

    /** Functional, because the answer lands a minute later, over whatever other recipes wrote since. */
    const record = (next?: ImageRegeneration) =>
      setRegenerations(({ [id]: _previous, ...others }) => (next ? { ...others, [id]: next } : others));

    record({ status: "regenerating" });

    try {
      await action({ recipeId: id as Id<"recipes"> });
      record(undefined);
    } catch (caught) {
      record({ status: "failed", error: caught });
    }
  }, [action, id, isRegenerating, setRegenerations]);

  return {
    canRegenerate: user?.role === "ADMIN",
    isRegenerating,
    error: regeneration?.status === "failed" ? regeneration.error : null,
    regenerate,
  };
};
