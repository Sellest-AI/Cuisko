import { describe, expect, test } from "vitest";

import type { Id } from "@convex/_generated/dataModel";
import type { Category } from "@shared/categories";
import type { RecipeUnit, Unit } from "@shared/ingredients";

import { scaleLines, type ScalableLine } from "../scaleLines";

const ONION = "onion" as Id<"ingredients">;

const line = (
  quantity: number,
  unit: RecipeUnit,
  ingredient: Partial<ScalableLine["ingredient"]> = {},
): ScalableLine => ({
  ingredientId: ONION,
  quantity,
  unit,
  ingredient: { category: "VEGETABLE", defaultUnit: "g", ...ingredient },
});

describe("functions/planning/scaleLines", () => {
  describe("scaling", () => {
    test("scales by servings over the recipe's servings", () => {
      const [need] = scaleLines([line(200, "g")], { recipeServings: 2, servings: 3 });

      expect(need).toMatchObject({ quantity: 300, unit: "g", kind: "measured", amount: 300 });
    });

    /** 1 onion for 3, cooked for 4, is two onions — 300 g of them, for an onion bought by weight. */
    test("rounds pieces up to a whole, and converts the rounded count", () => {
      const [need] = scaleLines([line(1, "pcs", { gramsPerPiece: 150 })], {
        recipeServings: 3,
        servings: 4,
      });

      expect(need).toMatchObject({ quantity: 2, unit: "pcs", amount: 300 });
    });

    /** 3 slices for 2, cooked for 3, is 4.5 slices: five get cut, and 175 g of a 250 g loaf get reserved. */
    test("rounds slices up to a whole, and weighs the rounded count into the stock unit", () => {
      const [need] = scaleLines(
        [line(3, "slice", { defaultUnit: "pcs", gramsPerPiece: 250, gramsPerSlice: 35 })],
        { recipeServings: 2, servings: 3 },
      );

      expect(need).toMatchObject({ quantity: 5, unit: "slice", kind: "measured" });
      expect(need?.kind === "measured" && need.amount).toBeCloseTo(0.7);
    });

    /** A third scaled by three is 1.0000000000000002 in floating point, and must stay one onion. */
    test("does not round float noise up to an extra piece", () => {
      const [need] = scaleLines([line(1 / 3, "pcs", { gramsPerPiece: 150 })], {
        recipeServings: 1,
        servings: 3,
      });

      expect(need?.quantity).toBe(1);
    });

    /** A recipe written for nobody is broken data; Infinity here would poison the whole plan. */
    test("scales by one, not by Infinity, when the recipe claims zero servings", () => {
      const [need] = scaleLines([line(200, "g")], { recipeServings: 0, servings: 4 });

      expect(need).toMatchObject({ quantity: 200, unit: "g", kind: "measured", amount: 200 });
    });
  });

  describe("the stock unit", () => {
    test("measures in grams an ingredient bought by mass", () => {
      const [need] = scaleLines([line(1, "kg")], { recipeServings: 1, servings: 1 });

      expect(need).toMatchObject({ kind: "measured", amount: 1000 });
    });

    /** Milk is bought in millilitres, so a litre of it needs no density to be compared. */
    test("measures in millilitres an ingredient bought by volume, with no density", () => {
      const [need] = scaleLines([line(1, "l", { category: "DAIRY", defaultUnit: "ml" })], {
        recipeServings: 1,
        servings: 1,
      });

      expect(need).toMatchObject({ kind: "measured", amount: 1000 });
    });

    /** Carrots are bought by the piece, so three of them need no piece weight to be compared. */
    test("measures in pieces an ingredient bought by the piece, with no piece weight", () => {
      const [need] = scaleLines([line(3, "pcs", { defaultUnit: "pcs" })], {
        recipeServings: 1,
        servings: 1,
      });

      expect(need).toMatchObject({ kind: "measured", amount: 3 });
    });

    test("leaves a line unmeasured when it cannot reach the stock unit, in its own unit", () => {
      const [need] = scaleLines([line(2, "pcs")], { recipeServings: 1, servings: 1 });

      expect(need).toEqual({ ingredientId: ONION, quantity: 2, unit: "pcs", kind: "unmeasured" });
    });
  });

  describe("staples", () => {
    test.each<[Category, Unit]>([
      ["SPICE", "tsp"],
      ["HERB", "pcs"],
      ["CONDIMENT", "tsp"],
      ["OIL", "tsp"],
      ["SWEETENER", "tsp"],
    ])("reads a %s in %s as a pinch, never measured", (category, unit) => {
      const [need] = scaleLines([line(1, unit, { category, gramsPerPiece: 5, gramsPerMl: 1 })], {
        recipeServings: 1,
        servings: 1,
      });

      expect(need?.kind).toBe("pinch");
    });

    /** The recipe's words survive, so the meal screen can still say "2 tsp". */
    test("keeps the pinch's scaled amount for display", () => {
      const [need] = scaleLines([line(1, "tsp", { category: "SPICE" })], {
        recipeServings: 2,
        servings: 4,
      });

      expect(need).toMatchObject({ quantity: 2, unit: "tsp" });
    });

    /** The unit decides, not the category: 200 g of sugar is a real quantity. */
    test("counts a staple written in grams normally", () => {
      const [need] = scaleLines([line(200, "g", { category: "SWEETENER" })], {
        recipeServings: 1,
        servings: 1,
      });

      expect(need).toMatchObject({ kind: "measured", amount: 200 });
    });

    /**
     * A pinch is a spoon line of at most 1 tsp (5 ml). The threshold is a volume, never grams: a
     * spoon weighs a different amount for each food (issue 53).
     */
    describe("a pinch is at most 1 tsp", () => {
      const scaled = (quantity: number, unit: RecipeUnit, ingredient: Partial<ScalableLine["ingredient"]>) =>
        scaleLines([line(quantity, unit, ingredient)], { recipeServings: 1, servings: 1 })[0];

      test.each<[number, Unit]>([
        [1, "tsp"],
        [0.5, "tsp"],
        [1 / 3, "tbsp"],
      ])("reads %s %s of a staple as a pinch", (quantity, unit) => {
        expect(scaled(quantity, unit, { category: "SPICE", gramsPerMl: 0.5 })?.kind).toBe("pinch");
      });

      /** 3.4 tbsp of ketchup is 51 ml, 58 g: a real quantity, not a bottle to buy whole. */
      test("measures 3.4 tbsp of ketchup like any other line", () => {
        const need = scaled(3.4, "tbsp", { category: "CONDIMENT", gramsPerMl: 1.14 });

        expect(need?.kind).toBe("measured");
        expect(need?.kind === "measured" && need.amount).toBeCloseTo(58.14);
      });

      test("measures 1 tbsp of oil, which is more than 1 tsp", () => {
        const need = scaled(1, "tbsp", { category: "OIL", defaultUnit: "ml" });

        expect(need).toMatchObject({ kind: "measured", amount: 15 });
      });

      /** The threshold reads the plate's amount: 1 tsp for 2, cooked for 4, is 2 tsp. */
      test("reads the scaled amount, not the recipe's", () => {
        const [need] = scaleLines([line(1, "tsp", { category: "SPICE", gramsPerMl: 0.5 })], {
          recipeServings: 2,
          servings: 4,
        });

        expect(need).toMatchObject({ kind: "measured", amount: 5 });
      });

      /**
       * Measured with no density, 2 tbsp of a spice would be unmeasured, never covered: on the list
       * every week beside a full jar. Kept a pinch instead, as before the threshold.
       */
      test("keeps a pinch a spoon line it cannot measure", () => {
        expect(scaled(2, "tbsp", { category: "SPICE" })?.kind).toBe("pinch");
      });

      test("keeps a piece of a herb a pinch, whatever the count", () => {
        expect(scaled(3, "pcs", { category: "HERB", gramsPerPiece: 0.2 })?.kind).toBe("pinch");
      });
    });

    test("does not treat a spoonful of a non-staple as a pinch", () => {
      const [need] = scaleLines([line(1, "tbsp", { category: "DAIRY", gramsPerMl: 1 })], {
        recipeServings: 1,
        servings: 1,
      });

      expect(need).toMatchObject({ kind: "measured", amount: 15 });
    });
  });
});
