import type { Category } from "./categories";

/**
 * Where a row's facts came from, and how much to trust them.
 *
 * Not a synonym for `slug`. The seed sets a slug and nothing else does, which distinguishes two
 * cases when there are four — and the four are not equally trustworthy about `nutrition`, which
 * this table requires and every screen draws a Nutri-Score from. `foodComposition` is a
 * measurement somebody made; `agent` is a generation. Recording which lets a later screen say so,
 * and lets us find and re-derive every invented row once a better lookup exists.
 *
 * `foodComposition` covers every measured composition table — CIQUAL and USDA FoodData Central
 * both — because what a later reader needs to know is that a laboratory measured it, not which
 * laboratory. `openFoodFacts` is separate because it is packaged products declared by their
 * manufacturer, which is a weaker claim about a raw ingredient.
 *
 * Ordered from most to least trustworthy, deliberately — the resolver tries them in this order.
 */
export const INGREDIENT_SOURCES = ["seed", "foodComposition", "openFoodFacts", "agent"] as const;

export type IngredientSource = (typeof INGREDIENT_SOURCES)[number];

/**
 * The unit vocabulary, and how to write one down.
 *
 * Shared rather than owned by a module because two of them need it and neither may reach into the
 * other's private `_model/` (lint R8): groceries formats what the cellar holds, planning formats
 * what a week's meals add up to, and a second copy of the labels is how the two drift apart.
 *
 * These are the units a thing is SOLD in, and therefore stocked, listed and typed in: what a
 * row's `defaultUnit` may be, what a cellar or grocery row holds, what a shopper may write into
 * the search bar. `pcs` is the whole thing as the shop hands it over — a loaf, a head of garlic.
 */

export const UNITS = ["pcs", "kg", "g", "mg", "cl", "ml", "l", "tbsp", "tsp", "oz", "lb"] as const;

export type Unit = (typeof UNITS)[number];

/**
 * The units a RECIPE LINE may be written in: everything above, plus the ones a cook counts that no
 * shop sells.
 *
 * `slice` is a cut of something sold whole — a slice of bread, of cheese, a round of lemon. It is
 * kept out of `UNITS` on purpose: one ratio cannot answer both "the piece a recipe counts" and "the
 * thing a shop sells", and "8 pcs of bread" against a row whose piece is a 250 g baguette put two
 * kilos of bread in a toast recipe when the line meant eight slices. So a recipe may say `slice`,
 * and a stock never does: the type keeps a row's `defaultUnit` a `Unit`, which is what lets
 * `toStockUnit` route every slice through grams into the whole it is cut from.
 */
export const RECIPE_UNITS = [...UNITS, "slice"] as const;

export type RecipeUnit = (typeof RECIPE_UNITS)[number];

/** Whether a recipe's unit is also one a shop sells — the guard between the two vocabularies. */
export const isUnit = (unit: RecipeUnit): unit is Unit => (UNITS as readonly string[]).includes(unit);

/**
 * What a cook may TYPE for a unit that is not its stored code — the French spoons, for now.
 *
 * Stored codes are English (`tbsp`, `tsp`); input accepts a per-language spelling and normalises
 * it on the way in. The two spoons used to be stored as `cs` and `cc`, and a French cook goes on
 * writing them into the search bar, so dropping the aliases with the literals would reject a word
 * the app itself taught them. This is the whole reason `normalizeUnit` returns a code rather than
 * answering yes or no — see CONVENTIONS.md §3.3.
 *
 * ⚠️ A `Map`, not an object literal, and that is not a style choice. Every caller of
 *    `normalizeUnit` hands it a string a person typed or a deep link carried, and an object
 *    lookup answers for `Object.prototype` too — `aliases["constructor"]` is a FUNCTION, which is
 *    truthy, so a sheet opened on `?unit=constructor` reached `STEPS[unit].filter(…)` on
 *    `undefined` and crashed. A `Map` has no such keys to reach.
 */
const UNIT_ALIASES = new Map<string, Unit>([
  ["cs", "tbsp"],
  ["cc", "tsp"],
]);

/** Every spelling `normalizeUnit` accepts, for a caller that has to build a pattern out of them. */
export const UNIT_INPUTS: readonly string[] = [...UNITS, ...UNIT_ALIASES.keys()];

/**
 * The canonical code for whatever was typed, or `undefined` when it is not a unit at all.
 *
 * Case-insensitive on purpose: "500 KG" is a shopper writing in a hurry, not a different unit.
 * The navigation bar parses free text and the quantity sheet validates it — they have to agree,
 * or a quantity that parses in one is rejected by the other.
 *
 * ⚠️ A normaliser rather than the type guard this used to be, and the difference is load-bearing.
 *    A guard narrows the caller's OWN string and hands it back, so a guard that says yes to "cs"
 *    writes "cs" into the grocery flow — where `vUnit` no longer holds that literal and rejects it
 *    at the mutation. The shopper types a word the bar accepted and the save fails. Callers must
 *    use the RETURNED value, never the input.
 */
export const normalizeUnit = (value: string | undefined): Unit | undefined => {
  if (value === undefined) return undefined;

  const lower = value.toLowerCase();

  return UNITS.find((unit) => unit === lower) ?? UNIT_ALIASES.get(lower);
};

/**
 * Drawn for a tile that has no catalog row behind it to take a glyph from — a ghost line the
 * shopper has typed while the lookup is still running.
 *
 * It used to stand in for a row written before `emoji` existed as well; the column is required
 * now, so every catalog row carries its own and that second job is gone. Still shared rather than
 * inlined at the one caller, because the grid and the search bar draw the same list and must not
 * disagree about what an unresolved line looks like.
 */
export const NO_EMOJI = "\u{1F37D}\u{FE0F}";

const UNIT_LABELS: Record<RecipeUnit, string> = {
  g: "g",
  mg: "mg",
  kg: "kg",
  lb: "lb",
  oz: "oz",
  cl: "cl",
  ml: "ml",
  l: "L",
  pcs: "pcs",
  slice: "slice",
  tbsp: "tbsp",
  tsp: "tsp",
};

/**
 * The stored code, spelled for a screen — `l` as `L`, and everything else as itself.
 *
 * Not a translation, and not the one the UI should reach for. The codes are English, so a French
 * cook reading `2 tbsp` is reading a word from the wrong language; `Vocabulary.Units` in the
 * locale files holds the one they expect, and `formatQuantity` takes a resolver so the module
 * layer can supply it. This stays as the fallback for text nobody localises.
 */
const unitLabel = (unit: RecipeUnit) => UNIT_LABELS[unit];

/**
 * How many decimals an amount in each unit carries on screen — the precision a kitchen scale or a
 * cook's hand actually offers, not the one a division produces.
 *
 * A gram is already the finest cut a cook measures, so `g`, `mg`, `ml` and `cl` are whole numbers,
 * and a slice is cut whole. The large units are where a tenth means something: 1.3 kg of potatoes
 * and 0.5 L of milk are real amounts, while 33.333 g is arithmetic. A piece takes a tenth too: 1.3
 * onions is an instruction to someone holding a knife. `GROCERY_DECIMALS` below is where it cannot.
 */
const UNIT_DECIMALS: Record<RecipeUnit, number> = {
  g: 0,
  mg: 0,
  kg: 1,
  lb: 1,
  oz: 1,
  cl: 0,
  ml: 0,
  l: 1,
  pcs: 1,
  slice: 0,
  tbsp: 1,
  tsp: 1,
};

/** `UNIT_DECIMALS` on a shop shelf, where a piece is sold whole: nobody buys 1.3 onions. */
const GROCERY_DECIMALS: Record<RecipeUnit, number> = { ...UNIT_DECIMALS, pcs: 0 };

/**
 * Absorbs the float noise a ratio leaves behind before rounding, the same guard `scaleLines` keeps
 * for piece counts. Without it a third of 100 g scaled back by three is `100.00000000000001` and a
 * ceiling turns it into 101 g, and 0.35 × 10 is `3.4999999999999996`, which rounds a half down.
 */
const ROUNDING_EPSILON = 1e-9;

/**
 * An amount at the precision its unit allows — a DISPLAY rule, for a number a cook reads: the
 * recipe's tiles, its method and its nutrition breakdown.
 *
 * **Nearest.** A cook told 2 onions for 1.3 puts two thirds of an onion too many in the pan, so
 * 1.34 pieces is 1.3 and 66.2 g is 66 g. The one thing it never does is show a positive amount as
 * nothing: 0.02 of a piece is the smallest step, 0.1, rather than a `0` that drops the ingredient.
 * Anything about to be BOUGHT rounds up instead — `roundGroceryQuantity`.
 *
 * The stored figure stays exact; this is for drawing it. `formatQuantity` is the usual way in; this
 * is for a caller that draws the number and the unit apart.
 *
 * Arithmetic on the shifted integer, not `toFixed`: the result is a NUMBER, so `String(33.3)` prints
 * `33.3` with no trailing zero to trim.
 */
export const roundQuantity = (amount: number, unit: RecipeUnit): number => {
  if (amount <= 0) return 0;

  const scale = 10 ** UNIT_DECIMALS[unit];

  return Math.max(Math.round(amount * scale + ROUNDING_EPSILON), 1) / scale;
};

/**
 * An amount raised to the precision a shop sells it in — `roundQuantity`'s rule for the grocery
 * list, the quantity sheet and anything else about to be bought, stocked or taken out.
 *
 * **Up, never down.** Every one of those is worse short than long: nobody sells 0.2 g of saffron,
 * so the sheet asks for 1 g, and a piece is sold whole, so 1.3 onions is 2. Down would also let a
 * real need display as nothing — 33 g owed on an ingredient shopped by the kilo is 0.033 kg — and a
 * row reading `0 kg` is a need the shopper cannot see.
 *
 * The stored figure stays exact: a plate's claim of 100 g for three is 33.333… g in the ledger, and
 * buying against it must write that same figure or the gap never quite closes. So a screen shows
 * `roundGroceryQuantity` and submits the amount it was given — the quantity sheet's tiles are the
 * case.
 */
export const roundGroceryQuantity = (amount: number, unit: RecipeUnit): number => {
  /** Nothing to raise, and a bare `Math.ceil` would hand back `-0` here. */
  if (amount <= 0) return 0;

  const scale = 10 ** GROCERY_DECIMALS[unit];

  return Math.ceil(amount * scale - ROUNDING_EPSILON) / scale;
};

/**
 * An amount and its unit, for a person READING it. Lossy on purpose.
 *
 * Placeholder formatting. Real copy normalises per ingredient — "4 yaourts", not "500 g of
 * yoghurt" — which needs the ingredient to carry its own preferred unit, and that is not
 * modelled yet. The amount is cut to its unit's precision (`roundQuantity`) so a halved recipe
 * does not read `0.5000000001`, and a third of 100 g reads `33 g` rather than `33.333 g`. What is
 * about to be bought reads `formatGroceryQuantity`, which rounds up.
 *
 * ⚠️ Never use this for text that will be read back and re-parsed — `exactQuantity` is that one.
 *    Both the rounding and `unitLabel` (which spells `l` as `L`) are display decisions, and a round
 *    trip through them turns a stored `0.25` into `0.3` permanently.
 *
 * `label` is how the word gets localised without `shared/` ever importing `translations`: the
 * module layer passes a resolver built from `t("Vocabulary.Units.<code>")` (`useUnitLabel`), and
 * this file goes on knowing only the stored codes. The default is the English code itself, which
 * is right for a caller with no locale to hand and wrong for anything a cook reads — a screen left
 * on it renders `2 tbsp` to a French cook, silently.
 */
export const formatQuantity = (
  amount: number,
  unit: RecipeUnit,
  label: (unit: RecipeUnit) => string = unitLabel,
) => `${roundQuantity(amount, unit)} ${label(unit)}`;

/**
 * `formatQuantity` for what is about to be bought, stocked or taken out: the amount raised by
 * `roundGroceryQuantity` rather than cut to the nearest. The same warnings hold.
 */
export const formatGroceryQuantity = (
  amount: number,
  unit: RecipeUnit,
  label: (unit: RecipeUnit) => string = unitLabel,
) => `${roundGroceryQuantity(amount, unit)} ${label(unit)}`;

/**
 * The same pair, for text a MACHINE will read back — the editor's textarea, and the comparison that
 * decides whether an edit touched the ingredients at all.
 *
 * Deliberately not `formatQuantity` with a flag. The two differ in both halves — the amount is
 * rounded there and exact here, the unit is a label there and its stored code here — so a shared
 * function would be two branches wearing one name, and the call site would still have to know which
 * it wanted. Two names is the point: reusing the display formatter for data is the mistake this
 * split exists to make visible, and it is the mistake `serializeIngredients` originally made.
 */
const exactQuantity = (amount: number, unit: RecipeUnit) => `${amount} ${unit}`;

/**
 * A quantity is a NUMBER AND ITS UNIT, and the two are answered together or not at all.
 *
 * The bar reads what the shopper typed and the row knows its own default, and filling the two
 * halves independently mixes them: "2 gnocchis" parses to an amount with no unit, and taking the
 * row's unit for the blank half turns two packets into two GRAMS — the row's default quantity was
 * 500 of them. The shopper is billed for a quarter of a gnocchi and nothing on screen looks wrong.
 *
 * So a half-typed quantity is not half-honoured. Both halves come from the shopper when they gave
 * both, and from the row otherwise. In practice the bar's parser emits them as a pair and the mixed
 * case should not arise — this is what makes sure it cannot, rather than trusting that it does not.
 *
 * One half-typed quantity is whole: a bare number on a row sold by the piece. The number is a count
 * and the row counts in pieces, so the two halves already agree.
 */
export const pickQuantity = (
  typed: { amount: number | null | undefined; unit: Unit | null | undefined },
  fallback: { defaultQuantity: number; defaultUnit: Unit },
): { amount: number; unit: Unit } => {
  if (typed.amount != null && typed.unit != null) return { amount: typed.amount, unit: typed.unit };

  // A bare number is a count: "6 tortilla" is six of them. On a row sold by the piece the count IS
  // the row's unit, so nothing is mixed — unlike "2 gnocchis" on a row counted in grams.
  if (typed.amount != null && fallback.defaultUnit === "pcs") {
    return { amount: typed.amount, unit: "pcs" };
  }

  return { amount: fallback.defaultQuantity, unit: fallback.defaultUnit };
};

/**
 * What a catalog ingredient knows about its own weight — the three optional fields on the
 * `ingredients` table, passed structurally so this file never has to reach for a `Doc`.
 */
export type GramWeights = {
  /** Grams in one of them as sold: 150 for an onion, 250 for a baguette, 250 for a chicken leg. */
  gramsPerPiece?: number;
  /** Grams in one slice of it: 35 for that baguette. Only for what is sold whole and eaten cut. */
  gramsPerSlice?: number;
  /** Density, in grams per millilitre: 0.91 for oil, 1.42 for honey. */
  gramsPerMl?: number;
};

/** Grams in one of each mass unit. The only conversions that need nothing from the ingredient. */
const GRAMS_PER_MASS_UNIT = {
  g: 1,
  mg: 0.001,
  kg: 1000,
  oz: 28.349523125,
  lb: 453.59237,
} as const satisfies Partial<Record<Unit, number>>;

/**
 * Millilitres in one of each volume unit.
 *
 * `tbsp` and `tsp` are 15 and 5 ml — the metric spoon a French cook calls a cuillère à soupe or à
 * café, not the US tablespoon/teaspoon, which are 14.79 and 4.93. The difference is under a
 * percent of a spoonful and nothing here would notice, but the number has to come from somewhere,
 * and the codes being English does not make the kitchen they are measured in American.
 */
const ML_PER_VOLUME_UNIT = {
  ml: 1,
  cl: 10,
  l: 1000,
  tbsp: 15,
  tsp: 5,
} as const satisfies Partial<Record<Unit, number>>;

/**
 * A quantity in grams, or `undefined` when this ingredient does not know what it weighs.
 *
 * The weight AS BOUGHT, shell and bone included, which is what shopping and stock need. Nutrition
 * reads `edibleGrams` below instead, which is this times the share that is eaten.
 *
 * Every nutrition fact in the catalog is per 100g, so this is the gate every recipe line passes
 * through before it can be counted. Returning `undefined` rather than guessing is the point: a
 * caller that substituted 1 g/ml for a missing density would understate honey by 40% and report it
 * with the same confidence as a line measured in grams.
 *
 * Units are matched by table rather than by falling through to `pcs`, so a unit added to `UNITS`
 * and to neither table returns `undefined` instead of being silently weighed as a piece.
 */
export const toGrams = (quantity: number, unit: RecipeUnit, weights: GramWeights): number | undefined => {
  if (unit in GRAMS_PER_MASS_UNIT) {
    return quantity * GRAMS_PER_MASS_UNIT[unit as keyof typeof GRAMS_PER_MASS_UNIT];
  }

  if (unit in ML_PER_VOLUME_UNIT) {
    if (weights.gramsPerMl === undefined) return undefined;
    return quantity * ML_PER_VOLUME_UNIT[unit as keyof typeof ML_PER_VOLUME_UNIT] * weights.gramsPerMl;
  }

  if (unit === "pcs") {
    if (weights.gramsPerPiece === undefined) return undefined;
    return quantity * weights.gramsPerPiece;
  }

  if (unit === "slice") {
    if (weights.gramsPerSlice === undefined) return undefined;
    return quantity * weights.gramsPerSlice;
  }

  return undefined;
};

/** A row's weights, and how much of that weight is eaten. See `edibleGrams`. */
export type EdibleWeights = GramWeights & {
  /** The share of the as-bought weight that is eaten, in (0, 1]: 0.4 for mussels. Absent is 1. */
  edibleShare?: number;
};

/**
 * The grams nutrition counts: what `toGrams` weighs as bought, times the share that is eaten.
 *
 * Every weight on a row is AS BOUGHT, because the shopping list, the stock and the grocery
 * conversion must buy the whole thing: 1 l of mussels is 750 g at the fishmonger, shells and all.
 * The per-100 g facts are for the part that is eaten, so they are multiplied by this and never by
 * `toGrams` directly: 750 g of mussels counted as meat was a dish at twice its calories.
 *
 * The one place the share is applied, so the shopping side and the counting side cannot disagree
 * about which is which. A unit `toGrams` cannot weigh stays `undefined` here, for the same reason.
 */
export const edibleGrams = (quantity: number, unit: RecipeUnit, weights: EdibleWeights): number | undefined => {
  const grams = toGrams(quantity, unit, weights);

  return grams === undefined ? undefined : grams * (weights.edibleShare ?? 1);
};

/**
 * How a recipe line's fat is cooked with, when some of it is left behind: `fried` when food is
 * fried in it and lifted out, or the pan wiped or drained after; `deepFried` when food is
 * submerged in it. A fat with no use is eaten whole — a dressing, a sauce, a sear whose pan goes
 * into the dish.
 */
export const FAT_USES = ["fried", "deepFried"] as const;

export type FatUse = (typeof FAT_USES)[number];

/**
 * The share of a cooking fat that ends up eaten, for each use. Tuned here and nowhere else: the
 * model that tags a line picks a use, never a number. `deepFried` is close to published absorption
 * figures; `fried` is a starting point.
 */
export const FAT_USE_SHARE: Record<FatUse, number> = { fried: 0.6, deepFried: 0.15 };

/** Butter is the cooking fat filed under dairy; at this fat per 100 g, a cheese is never one. */
const COOKING_FAT_DAIRY_MIN_FAT = 80;

/**
 * Whether a fat use means anything on this row: every oil (ghee included), and butter. A use on
 * anything else is a mistake, and it is ignored rather than taking 40% of a carrot with it.
 */
export const isCookingFat = (ingredient: { category: Category; nutrition: { fat: number } }): boolean =>
  ingredient.category === "OIL"
  || (ingredient.category === "DAIRY" && ingredient.nutrition.fat >= COOKING_FAT_DAIRY_MIN_FAT);

/**
 * The grams a recipe line puts on the plate: `edibleGrams`, less the share of a cooking fat left
 * in the pan or the fryer. Nutrition only — the cellar and the shopping list still spend and buy
 * the whole quantity, because the cook still pours it.
 */
export const eatenGrams = (
  quantity: number,
  unit: RecipeUnit,
  ingredient: EdibleWeights & { category: Category; nutrition: { fat: number } },
  fatUse?: FatUse,
): number | undefined => {
  const grams = edibleGrams(quantity, unit, ingredient);
  if (grams === undefined || !fatUse || !isCookingFat(ingredient)) return grams;

  return grams * FAT_USE_SHARE[fatUse];
};

/**
 * Every unit this ingredient can be weighed in: the ones `toGrams` answers for.
 *
 * Asked of `toGrams` itself rather than restated from the three weights, so a unit it learns to
 * convert is offered here the same day. The assistant is handed this list beside each ingredient,
 * and told it again when a line is refused — "an egg in ml" is a question with no answer, and the
 * model needs the units that have one.
 */
export const weighableUnits = (weights: GramWeights): RecipeUnit[] =>
  RECIPE_UNITS.filter((unit) => toGrams(1, unit, weights) !== undefined);

/** The unit an ingredient's stock is counted in, for each kind of unit it may be bought in. */
const STOCK_UNITS = { mass: "g", volume: "ml", piece: "pcs" } as const;

export type StockUnit = (typeof STOCK_UNITS)[keyof typeof STOCK_UNITS];

type StockDimension = keyof typeof STOCK_UNITS;

const _stockDimensionOf = (unit: Unit): StockDimension =>
  unit in GRAMS_PER_MASS_UNIT ? "mass" : unit in ML_PER_VOLUME_UNIT ? "volume" : "piece";

/**
 * The kind of thing a recipe's unit measures. Three of them are stock dimensions; `slice` is not,
 * and that is the point of it being a fourth answer rather than a `piece`: a slice is stocked as
 * the whole it is cut from, and the only way from one to the other is through grams. Eight slices
 * of a loaf counted as eight loaves was the bug.
 */
type Dimension = StockDimension | "slice";

const _dimensionOf = (unit: RecipeUnit): Dimension =>
  unit === "slice" ? "slice" : _stockDimensionOf(unit);

/**
 * The one unit every quantity of this ingredient is compared in: grams for flour, millilitres for
 * milk, pieces for eggs — whichever kind of unit it is bought in.
 *
 * Not grams for everything, because grams need data the catalog does not always hold. Six carrots
 * in the cellar against three in a recipe is a subtraction, and routing it through a missing
 * `gramsPerPiece` turned it into "nothing is covered".
 */
export const stockUnitOf = (defaultUnit: Unit): StockUnit => STOCK_UNITS[_stockDimensionOf(defaultUnit)];

/**
 * A quantity in its ingredient's stock unit, or `undefined` when it cannot get there.
 *
 * Within one kind of unit this is arithmetic and needs nothing from the ingredient: 1 l of milk is
 * 1000 ml, 2 kg of flour 2000 g. Across kinds it goes through grams, and needs the ratios both ends
 * speak — 1 tbsp of butter bought in grams needs a density, 300 g of carrots bought by the piece
 * needs a piece weight. Missing either is `undefined`, never a guess, for the reason `toGrams` is.
 *
 * A `slice` is always "across kinds": a stock is a `Unit`, so its dimension matches no stock
 * unit's and it can never take the pass-through branch below. Eight slices of a 250 g loaf at 35 g
 * each reach the piece count as 280 ÷ 250 = 1.12 loaves, which `fromStockUnit` rounds up to the
 * two the shopper buys. The "N slices make one loaf" ratio is derived here from the two weights
 * and stored nowhere.
 */
export const toStockUnit = (
  quantity: number,
  unit: RecipeUnit,
  ingredient: GramWeights & { defaultUnit: Unit },
): number | undefined => {
  const target = _stockDimensionOf(ingredient.defaultUnit);
  const source = _dimensionOf(unit);

  if (source === target) {
    if (source === "mass") return quantity * GRAMS_PER_MASS_UNIT[unit as keyof typeof GRAMS_PER_MASS_UNIT];
    if (source === "volume") return quantity * ML_PER_VOLUME_UNIT[unit as keyof typeof ML_PER_VOLUME_UNIT];
    return quantity;
  }

  const grams = toGrams(quantity, unit, ingredient);
  if (grams === undefined) return undefined;
  if (target === "mass") return grams;

  const perUnit = target === "volume" ? ingredient.gramsPerMl : ingredient.gramsPerPiece;
  return perUnit === undefined ? undefined : grams / perUnit;
};

/**
 * A recipe's stored ingredients, back into the free-text lines the editor's textarea holds.
 *
 * The inverse of what `sanitizeRecipe` does to a cook's own text on the way in, and therefore
 * `exactQuantity` rather than `formatQuantity`: this string is data on its way to being re-read, not
 * copy on its way to being looked at. It seeds the editor AND is one side of `recipeChangesOf`'s
 * comparison, so rounding here would mean a cook who edits the title of a recipe holding `0.25 tsp`
 * hands back `0.3 tsp` and loses the quarter permanently, with nothing on screen to suggest it.
 *
 * Both sides of that comparison call this same function, so the editor and the change check can
 * never disagree about how a line spells itself.
 */
type DraftIngredient = { name: string; quantity: number; unit: RecipeUnit };
export const serializeIngredients = (ingredients: DraftIngredient[]): string =>
  ingredients.map((line) => `${exactQuantity(line.quantity, line.unit)} ${line.name}`).join("\n");

/**
 * A quantity of an ingredient's stock unit, back in the unit it is SHOPPED in.
 *
 * The inverse of `toStockUnit` within one kind of unit, which is the only direction shopping needs:
 * the stock unit is derived from `defaultUnit` (`stockUnitOf`), so the two always share a dimension
 * and no ratio is involved — 347 g of an ingredient bought in kg is 0.347 kg.
 *
 * Pieces round **up** to a whole, and that is not a display choice: the number this returns is what
 * goes on the grocery list and what gets taken back off it, and no shop sells 0.4 of an onion.
 */
export const fromStockUnit = (amount: number, ingredient: { defaultUnit: Unit }): number => {
  const unit = ingredient.defaultUnit;

  if (unit in GRAMS_PER_MASS_UNIT) return amount / GRAMS_PER_MASS_UNIT[unit as keyof typeof GRAMS_PER_MASS_UNIT];
  if (unit in ML_PER_VOLUME_UNIT) return amount / ML_PER_VOLUME_UNIT[unit as keyof typeof ML_PER_VOLUME_UNIT];

  return Math.ceil(amount);
};

/** The families grocery list rows merge within — see `mergeGroupOf`. */
export type MergeGroup = "mass" | "volume";

/**
 * The family a grocery list row may merge within, or `null` for a unit that never merges.
 *
 * Mass: kg · g · mg · oz · lb, ordered by grams. Volume: l · ml · cl, ordered by millilitres.
 * `pcs` is out because pieces have no reliable conversion — the rule `toStockUnit` lives by.
 * `tbsp` and `tsp` are out by product decision: spoons are cooking measures, not shopping units, and
 * planning never writes them to the list, so there is nothing for them to merge with today.
 *
 * This is the policy; `convertQuantity` is the maths, and it will happily convert a spoon to
 * millilitres — which is why callers gate on this before converting.
 */
export const mergeGroupOf = (unit: Unit): MergeGroup | null => {
  if (unit in GRAMS_PER_MASS_UNIT) return "mass";
  if (unit === "ml" || unit === "cl" || unit === "l") return "volume";

  return null;
};

/**
 * Where a unit sits on its family's ladder — grams for mass, millilitres for volume — or
 * `undefined` for `pcs`. Two units of the same family compare by this, and the bigger one is the
 * unit a merged row is written in.
 */
export const unitScale = (unit: Unit): number | undefined => {
  if (unit in GRAMS_PER_MASS_UNIT) return GRAMS_PER_MASS_UNIT[unit as keyof typeof GRAMS_PER_MASS_UNIT];
  if (unit in ML_PER_VOLUME_UNIT) return ML_PER_VOLUME_UNIT[unit as keyof typeof ML_PER_VOLUME_UNIT];

  return undefined;
};

/**
 * A quantity rewritten in another unit of the same dimension, or `undefined` when the two units
 * differ in dimension or either is `pcs`.
 *
 * Pure ratio, no ingredient data: 1 kg is 1000 g whatever it is a kilogram of. Crossing dimensions
 * needs a density or a piece weight, and that is `toStockUnit`'s job, not this one's.
 */
export const convertQuantity = (quantity: number, from: Unit, to: Unit): number | undefined => {
  if (_stockDimensionOf(from) !== _stockDimensionOf(to)) return undefined;

  const fromScale = unitScale(from);
  const toScale = unitScale(to);
  if (fromScale === undefined || toScale === undefined) return undefined;

  return (quantity * fromScale) / toScale;
};

/** Under this, a remainder is float noise from a conversion rather than a real quantity. */
export const NOTHING_LEFT = 1e-9;

/**
 * A quantity rewritten in another unit, crossing mass and volume through the ingredient's density,
 * or `undefined` when that needs a weight the catalog does not hold.
 *
 * 300 g of skyr at 1.04 g/ml is 288 ml, so 19.2 tbsp; 1 kg is 1000 g with no data at all. The same
 * unit comes back unchanged — `pcs` included, which has no ratio to itself and must not go through
 * one. Pieces are refused otherwise, even with a piece weight: "8 pcs of bread" against a 250 g
 * baguette is the ambiguity `mergeGroupOf` already keeps out.
 */
export const convertThroughDensity = (
  quantity: number,
  from: Unit,
  to: Unit,
  weights: GramWeights,
): number | undefined => {
  if (from === to) return quantity;
  if (from === "pcs" || to === "pcs") return undefined;

  const target = { ...weights, defaultUnit: to };
  const inStock = toStockUnit(quantity, from, target);
  const perUnit = toStockUnit(1, to, target);
  if (inStock === undefined || perUnit === undefined) return undefined;

  return inStock / perUnit;
};

/** One recipe line as the merge sees it: which food, where it sits, and how much. */
type MergeableLine = { ingredientId: string; position: number; quantity: number; unit: RecipeUnit };

/**
 * One group's lines as a single quantity, or `undefined` when they cannot honestly be summed.
 *
 * In the SMALLEST unit the lines used, because that is the one every other converts into without a
 * fraction: 1 tbsp + 2 tsp is 5 tsp, 1 kg + 300 g is 1300 g. Spoons lose to any metric unit beside
 * them, since a spoon is how a cook measures, not how a quantity is stated: 1 l of stock and 1 tbsp
 * of it is 1.015 l. Across kinds of unit the sum goes
 * through `toGrams`, so it needs the ingredient's own weights and is written in the smallest mass
 * unit used, or in grams when none was.
 */
const _sumLines = (
  lines: MergeableLine[],
  weights: GramWeights,
): { quantity: number; unit: RecipeUnit } | undefined => {
  const units = new Set(lines.map((line) => line.unit));

  if (units.size === 1) return { quantity: lines.reduce((sum, line) => sum + line.quantity, 0), unit: lines[0]!.unit };

  const sameKind = new Set(lines.map((line) => _dimensionOf(line.unit))).size === 1;
  const smallest = (candidates: RecipeUnit[]) =>
    candidates
      .filter(isUnit)
      .filter((unit) => unitScale(unit) !== undefined)
      .sort((a, b) => unitScale(a)! - unitScale(b)!)[0];

  if (sameKind) {
    // A spoon is only kept when every line was a spoon: 1 l + 1 tbsp is 1.015 l, not 67 tbsp.
    const metric = [...units].filter((unit) => unit !== "tbsp" && unit !== "tsp");
    const unit = smallest(metric.length > 0 ? metric : [...units]);
    if (unit === undefined) return undefined;

    let quantity = 0;
    for (const line of lines) {
      const converted = convertQuantity(line.quantity, line.unit as Unit, unit);
      if (converted === undefined) return undefined;
      quantity += converted;
    }

    return { quantity, unit };
  }

  let grams = 0;
  for (const line of lines) {
    const weighed = toGrams(line.quantity, line.unit, weights);
    if (weighed === undefined) return undefined;
    grams += weighed;
  }

  const unit = smallest([...units].filter((candidate) => candidate in GRAMS_PER_MASS_UNIT)) ?? "g";

  return { quantity: convertQuantity(grams, "g", unit)!, unit };
};

/**
 * A merged quantity with the float noise of its conversion taken off: 0.2 lb + 1 g is 91.718474 g,
 * not the 91.71847400000001 the ratio arithmetic produces.
 *
 * Not `roundQuantity`, which rounds for a cook's eye and would lose a real quarter teaspoon. Six
 * decimals is far below anything a recipe states and far above what the arithmetic drifts by, and
 * it matters because the stored number is compared exactly: the editor's change check would read
 * 17.000000000000004 against a typed 17 as an edit.
 */
const _settled = (quantity: number) => Math.round(quantity * 1e6) / 1e6;

/**
 * A recipe's lines with every food that appears twice folded into one line.
 *
 * Two lines on one catalog row are a mistake whoever made it: a cook typing chicken twice, or an
 * import whose "cumin seeds" and "ground cumin" both resolved to cumin. Either way the cook would
 * read one food twice, so the lines are summed (`_sumLines`). A group whose lines cannot be summed
 * without a guess, 500 g of chicken beside 1 tbsp of it, stays as it is: a made-up amount on the
 * grocery list is worse than two honest lines.
 *
 * **Positions shift down to close the gap a merged line leaves, and only that gap.** A line the
 * resolver refused at import is never stored, and the hole it leaves is how `refreshRecipe` knows
 * the recipe is not whole; renumbering from zero would erase it. `absorbed` is how many lines were
 * folded away, so a caller holding a line count can take the same number off it.
 *
 * ⚠️ The merged line takes its group's LAST position, not its first, and that is what keeps a hole
 *    alive. A hole only reads as one while a stored line sits above it. Folding into the first
 *    position would let the highest line in a recipe be folded away: dashi 0, rice 1, a refused
 *    line at 2, rice 3 became dashi 0, rice 1, which reads as whole and earns tags from a subset.
 *    Keeping the last, the highest line is never the one removed.
 */
export const mergeRecipeLines = <Line extends MergeableLine>(
  lines: Line[],
  weightsOf: (ingredientId: Line["ingredientId"]) => GramWeights,
): { lines: Line[]; absorbed: number } => {
  const sorted = [...lines].sort((a, b) => a.position - b.position);

  const groups = new Map<Line["ingredientId"], Line[]>();
  for (const line of sorted) {
    const group = groups.get(line.ingredientId) ?? [];
    group.push(line);
    groups.set(line.ingredientId, group);
  }

  const kept: Line[] = [];
  const gone: number[] = [];

  for (const group of groups.values()) {
    const sum = group.length > 1 ? _sumLines(group, weightsOf(group[0]!.ingredientId)) : undefined;

    if (!sum) {
      kept.push(...group);
      continue;
    }

    kept.push({ ...group[group.length - 1]!, unit: sum.unit, quantity: _settled(sum.quantity) });
    gone.push(...group.slice(0, -1).map((line) => line.position));
  }

  if (gone.length === 0) return { lines, absorbed: 0 };

  const shifted = kept
    .map((line) => ({ ...line, position: line.position - gone.filter((position) => position < line.position).length }))
    .sort((a, b) => a.position - b.position);

  return { lines: shifted, absorbed: gone.length };
};
