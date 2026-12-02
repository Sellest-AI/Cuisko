import type { Id } from "@convex/_generated/dataModel";
import type { Category } from "@shared/categories";
import { convertQuantity, NOTHING_LEFT, toStockUnit, type GramWeights, type RecipeUnit, type Unit } from "@shared/ingredients";

import type { Need } from "./selectMeals";

/** One `recipeIngredients` row, with the catalog facts its scaling needs joined on. */
export type ScalableLine = {
  ingredientId: Id<"ingredients">;
  quantity: number;
  unit: RecipeUnit;
  ingredient: GramWeights & { category: Category; defaultUnit: Unit };
};

type Args = {
  /** What the recipe is written for. */
  recipeServings: number;
  /** What the plate is cooked for. */
  servings: number;
};

/** The categories a spoonful or a sprig of is a pinch — kept on hand, not measured out. */
const PINCH_CATEGORIES: ReadonlySet<Category> = new Set(["SPICE", "HERB", "CONDIMENT", "OIL", "SWEETENER"]);

/**
 * The spoons that can make a staple a pinch. The unit decides, not the category alone: 1 tsp of
 * cinnamon is a pinch, and 200 g of sugar in the same cake is a real quantity measured like any other.
 */
const PINCH_SPOONS: ReadonlySet<RecipeUnit> = new Set(["tbsp", "tsp"]);

/**
 * The most a spoon line can hold and still be a pinch: 1 tsp. A volume, never grams — a spoon weighs
 * a different amount for each food. 3.4 tbsp of ketchup is 51 ml, a real quantity (issue 53).
 */
const PINCH_MAX_ML = 5;

/**
 * Whether a staple's line is a pinch: kept on hand, asked for by presence, never measured.
 *
 * A piece of a herb (2 bay leaves) always is: a pack is bought, not 2 leaves. A spoon line is one up
 * to 1 tsp, at the plate's servings. Past that it is measured like any line — unless it cannot be,
 * for want of a density: measured, it would be `unmeasured` and never covered, and listed every week
 * beside a full jar.
 */
const _isPinch = (scaled: number, unit: RecipeUnit, ingredient: ScalableLine["ingredient"]) => {
  if (!PINCH_CATEGORIES.has(ingredient.category)) return false;
  if (unit === "pcs") return true;
  if (!PINCH_SPOONS.has(unit)) return false;

  const ml = convertQuantity(scaled, unit as Unit, "ml")!;
  return ml <= PINCH_MAX_ML + NOTHING_LEFT || toStockUnit(scaled, unit, ingredient) === undefined;
};

/** The units that count whole things, which a serving ratio must not cut into fractions. */
const COUNTED_UNITS: ReadonlySet<RecipeUnit> = new Set(["pcs", "slice"]);

/**
 * Absorbs the float noise a ratio leaves behind before rounding a piece count up. Without it, a
 * third of an onion scaled by three is `1.0000000000000002` and rounds to two onions.
 */
const PIECE_EPSILON = 1e-9;

/**
 * A recipe's lines, at the servings a plate is cooked for, in each ingredient's stock unit where
 * they can reach it.
 *
 * Pieces and slices round up to a whole: nobody buys or reserves 0.67 of an onion, or cuts 1.5
 * slices of bread, and the amount is taken from the rounded count so the reservation matches what
 * gets cut.
 *
 * A pinch is never measured — it asks the cellar whether the ingredient is there, not how much — so
 * a sprig of thyme is a pinch whatever the catalog knows about it. A line that is not a pinch and
 * cannot reach the stock unit keeps its own unit and is `unmeasured`, never covered.
 */
export const scaleLines = (lines: ScalableLine[], { recipeServings, servings }: Args): Need[] =>
  lines.map(({ ingredientId, quantity, unit, ingredient }) => {
    /**
     * A recipe written for nobody is broken data, and dividing by it would poison every line with
     * Infinity. Scaling such a line by one keeps the plan alive — the same answer the line would
     * get from servings equal to the recipe's, and the least surprising recovery available.
     */
    const exact = recipeServings > 0 ? (quantity * servings) / recipeServings : quantity;
    const scaled = COUNTED_UNITS.has(unit) ? Math.ceil(exact - PIECE_EPSILON) : exact;
    const line = { ingredientId, quantity: scaled, unit };

    if (_isPinch(scaled, unit, ingredient)) return { ...line, kind: "pinch" };

    const amount = toStockUnit(scaled, unit, ingredient);
    return amount === undefined ? { ...line, kind: "unmeasured" } : { ...line, kind: "measured", amount };
  });
