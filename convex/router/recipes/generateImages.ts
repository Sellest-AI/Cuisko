"use node"
import { internal } from "@convex/_generated/api";
import { Id } from "@convex/_generated/dataModel";
import { generateRecipeImages } from "@convex/agent/tools/generateRecipeImages";
import { enforceRateLimit } from "@convex/functions/rateLimits/enforceRateLimit";
import type { RecipeDetail } from "@convex/functions/recipes/loadRecipe";
import { adminAction, internalAction, type TracedActionCtx } from "@convex/procedures";
import { serializeInstructions } from "@shared/recipes";
import { ConvexError, v } from "convex/values";

type Args = { recipeId: Id<"recipes">; userId?: Id<"users"> };

type GeneratedImages = { plateImageId: Id<"images"> | null; coverImageId: Id<"images"> | null };

const _load = (ctx: TracedActionCtx, recipeId: Id<"recipes">): Promise<RecipeDetail> =>
  ctx.runQuery(internal.router.recipes.getOne._internal, { id: recipeId, locale: "en" });

const _generate = async (ctx: TracedActionCtx, args: Args, recipe: RecipeDetail): Promise<GeneratedImages> => {
  const result = await generateRecipeImages.run({ ...ctx, userId: args.userId }, {
    name: recipe.title,
    description: recipe.description,
    instructions: serializeInstructions(recipe.instructions),
    ingredients: recipe.ingredients.map((ingredient) => ingredient.name).join(", "),
  })

  let plateImageId: Id<"images"> | null = null;

  if (result.plateImage) {
    const basePlateImages = await ctx.runTracedAction(internal.router.media.images.uploadMany._internal, {
      userId: null,
      images: [{ url: result.plateImage.withBackground }]
    });

    const basePlateImage = basePlateImages[0];
    if (!basePlateImage) throw new ConvexError({ code: "INTERNAL", message: "Failed to upload base image" });

    const finalImage = await ctx.runTracedAction(internal.router.media.images.uploadMany._internal, {
      userId: null,
      images: [{
        base64: result.plateImage.withoutBackground,
        object: {
          baseImageId: basePlateImage._id,
          x: result.plateImage.position.left,
          y: result.plateImage.position.top,
        },
      }]
    });

    plateImageId = finalImage[0]?._id ?? null;
  }

  let coverImageId: Id<"images"> | null = null;

  if (result.coverImage) {
    const coverPlateImages = await ctx.runTracedAction(internal.router.media.images.uploadMany._internal, {
      userId: null,
      images: [{ url: result.coverImage }]
    });

    const coverPlateImage = coverPlateImages[0];
    if (!coverPlateImage) throw new ConvexError({ code: "INTERNAL", message: "Failed to upload cover image" });

    coverImageId = coverPlateImage._id;
  }

  await ctx.runMutation(internal.router.recipes.createOne._internal_persistImages, {
    recipeId: args.recipeId,
    plateImageId: plateImageId ?? undefined,
    coverImageId: coverImageId ?? undefined,
  });

  return { plateImageId, coverImageId }
};

/**
 * An admin's "Regenerate the images": the cover and the plate rendered again from the recipe as it
 * stands, replacing the ones it had. The screen needs no refetch: `getOne` is a live query.
 *
 * Any recipe, a catalog one with no owner included, so the role is the whole gate. Rate limited
 * like every costly call (ADR 0018): admins get `ADMIN_MULTIPLIER` times the allowance, never none.
 */
export const admin = adminAction({
  trace: "recipes/generateImages",
  args: { recipeId: v.id("recipes") },
  handler: async (ctx, { recipeId }): Promise<GeneratedImages> => {
    const recipe = await _load(ctx, recipeId);
    // After the refusal that costs nothing, before the models, which cost something.
    await enforceRateLimit(ctx, "recipeImages");

    const images = await _generate(ctx, { recipeId, userId: ctx.userId }, recipe);
    // Nothing rendered is nothing saved: said as a failure, or the admin reads the old photos as the new ones.
    if (!images.plateImageId && !images.coverImageId)
      throw new ConvexError({ code: "INTERNAL" as const, message: "No image was generated" });

    return images;
  },
});

/** @costly */
export const _internal = internalAction({
  args: {
    recipeId: v.id("recipes"),
    userId: v.optional(v.id("users")),
  },
  handler: async (ctx, args): Promise<GeneratedImages> => _generate(ctx, args, await _load(ctx, args.recipeId)),
})
