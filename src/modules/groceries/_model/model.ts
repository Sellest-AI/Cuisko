/**
 * The grocery domain as data, and the pure functions over it.
 *
 * Four sets, and every row on screen is a view of them:
 *
 * - **lines** — what is wanted, one row per ingredient × plate. Never merged on write: dropping a
 *   meal from the week is then deleting its lines, not unpicking a total that has already
 *   forgotten where it came from. A line carrying a plate and a line without one are two
 *   different statements, and the list treats them differently — see below.
 * - **cellar** — what the household owns. The single truth of "have".
 * - **receipts** — what went in within the last few minutes, so a mistap at the till can be
 *   undone by its exact amount.
 * - **history** — what has been bought before. Pure memory, and the only set nothing is derived
 *   from; it exists so a shopper can rebuild a list from what they usually buy.
 *
 * One ingredient moves through three states, in this order:
 *
 *     to buy  ──buy──▶  cellar  ──take out──▶  to buy, if a plate still wants it
 *                                         └──────▶  recently bought, if none does
 *                                                        └──put back──▶  to buy
 *
 * "Recently bought" is the end of that run: it holds what the household has dealt in before, owns
 * none of, *and* is not being asked for.
 *
 * **A plate asks differently from a person.** A plate's claim is a requirement — "ratatouille
 * needs two carrots" — and the cellar can answer it, so the meal finds its stock at home and only
 * the shortfall is worth a trip. A line the shopper wrote is an instruction: they knew what was in
 * the kitchen when they typed it, so "buy bread" from someone who already has a loaf means a
 * second loaf, and answering "you have one" is the app overruling a decision already made. Hence
 * `toBuy = max(0, claimed - owned) + wanted` — one half is a gap, the other is a total.
 *
 * They therefore leave the list by different routes. A claim is discharged by the cellar rising
 * underneath it, so buying touches no line and the gap closes itself. An instruction has no gap to
 * close, so buying deletes it outright — and that is the one thing an undo cannot re-derive, which
 * is why a receipt records the bands it filled. Everything else about what is missing stays
 * derived: the cellar falls, and a plate's gap reopens with no second number to keep in step.
 *
 * Taking stock out is the same move without the receipt: the cellar falls, no claim is touched,
 * and the gap reopens by what left, up to what is still wanted. Food that is no longer in the
 * house has to be bought again if a plate still wants it — so the list grows, and only an
 * ingredient nothing is waiting for ends the run in memory.
 *
 * Settling a claim is a different gesture again, and it belongs to the plate rather than the
 * cellar: a dish that gets cooked takes its own lines with it (`dropMealLines`), because it knows
 * which ones they are. Netting the two off in the cellar instead moved what was asked for and what
 * was owned by the same number, and the gap never budged.
 *
 * No React and no Jotai here; `atoms.ts` holds the state and the hooks call into this.
 */

import type { Category } from "@shared/categories";
import { UNDO_WINDOW_MS } from "@shared/groceries";
import { roundGroceryQuantity, type Unit } from "@shared/ingredients";
import type { MealSlot } from "@shared/mealSlots";
import type { TranslationKeys } from "translations";

import { expiresSoon } from "./expiresSoon";

/**
 * The unit vocabulary and its formatting now live in `shared/`, where planning reaches them too.
 *
 * `unitLabel` is deliberately NOT among them. It spells the stored English code, and every screen
 * in this module wants the cook's word for it — `useUnitLabel`, passed to `formatGroceryQuantity`. Left
 * re-exported it is the shorter import that renders `2 tbsp` to a French cook and looks right.
 */
export { formatGroceryQuantity, normalizeUnit, roundGroceryQuantity, UNITS, type Unit } from "@shared/ingredients";

/** Which section a tap came from. Each one can only move stock its own way. */
const INTENTS = ["buy", "remove", "relist"] as const;
export type Intent = (typeof INTENTS)[number];

export const isIntent = (value: string | undefined): value is Intent =>
  value !== undefined && (INTENTS as readonly string[]).includes(value);

/**
 * Re-exported because every receipt in this module is measured against it. Defined in
 * `shared/groceries.ts`, where the server's undo re-link reads the same number — two copies would
 * drift, and the drift would show up as an undo that stops re-linking a plan's claims.
 */
export { UNDO_WINDOW_MS };

/**
 * Rows stop reordering by recency this long after their last touch, and go alphabetical.
 *
 * Exported because a threshold nothing wakes up for is a threshold that is never crossed: the
 * clock `compareRows` reads is state, and `useLiveWindow` has to be told to advance it at this
 * distance from each touch. The two would otherwise agree only by coincidence.
 */
export const ALPHABETICAL_ORDERING_DELAY_MS = 60 * 1000;

export type Ingredient = {
  id: string;
  name: string;
  /** Stand-in for the produce photo until real ones exist. */
  emoji: string;
  imageUrl?: string;
  /** The aisle — what the "by category" view of the list groups under. */
  category: Category;
};

/** One claim on one ingredient. The unit is whoever asked for it, not normalised. */
export type GroceryLine = {
  id: string;
  ingredientId: string;
  amount: number;
  unit: Unit;
  /**
   * The plate that asked for it. Absent when the shopper added it themselves — which is not a
   * missing field but the difference between a requirement and an instruction: it decides whether
   * the cellar may answer this line, and what it takes to get it off the list.
   *
   * Keyed on the *plate* — one dish on one day — and not on the recipe, because a week serving the
   * same dish twice would otherwise have both plates sharing an id: swapping Tuesday's would take
   * Friday's claims away with it, and the list would quietly stop asking for food still being
   * cooked. `title` rides along for display; nothing matches on it.
   */
  meal?: { id: string; title: string };
  /**
   * When this line first came into existence. `_discharge` drains oldest-first by this — the FIFO
   * order two plates' claims on the same ingredient settle in — so it has to stay a true creation
   * time even across a later touch. `updatedAt` is the field that moves on a touch; this one never
   * does. Becomes `_creationTime` once the caller is a table.
   */
  createdAt: Date;
  /**
   * When this line was last written, including a merge that only bumped its quantity —
   * `groceryListItems` merges a repeat add into the line that already carries this ingredient and
   * unit rather than stacking a second one, so `createdAt` alone would miss it. This is what
   * `stockFor`'s recency sort reads, so a quantity bump on an ingredient already on the list still
   * brings its row to the front.
   */
  updatedAt: Date;
};

export type CellarEntry = {
  id: string;
  ingredientId: string;
  unit: Unit;
  amount: number;
  updatedAt: Date;
  /** A rough date, epoch ms, estimated when it was bought. Read for the card's clock and nothing else. */
  expirationDate?: number;
};

/** A purchase, as logged. Giving one back is the undo; nothing else has to be remembered. */
export type Receipt = {
  id: string;
  ingredientId: string;
  unit: Unit;
  amount: number;
  at: Date;
  /**
   * How much of this purchase came off the shopper's own lines rather than out of the plate gap.
   *
   * Stored because it cannot be derived: a line the purchase deleted leaves nothing behind to
   * re-derive it from. A plate's claim needs no such thing — buying never deletes one, only nets
   * against it, and the gap reopens on its own when the cellar falls.
   */
  settled: number;
  /**
   * How much of it was beyond everything anyone had asked for.
   *
   * The second half of the same fact, and the reason two numbers are needed rather than one: a
   * purchase is three bands — what closed the plates' gap, what settled the shopper's own lines,
   * and what nobody wanted yet — and an undo has to know which band it is giving back. `amount`
   * fixes the third, so any two of them locate all three.
   */
  surplus: number;
};

/**
 * What this household buys, and how much of it at a time. **One row per ingredient**, unlike every
 * other set here.
 *
 * The cellar and the list split an ingredient by unit because 500 g and 3 pcs are quantities that
 * cannot be added up. Memory adds nothing up — it only answers "how much do you usually get" — so
 * there is nothing for a second row to protect, and two of them just draw the same ingredient into
 * "Recently Bought" twice. Buying tomatoes by the kilo after buying them by the gram replaces what
 * was there rather than sitting beside it.
 */
export type HistoryEntry = {
  id: string;
  ingredientId: string;
  /**
   * The unit that `amount` is in. Moves with it and never alone — a remembered "1" that kept its
   * old unit after a purchase in a new one would read as 1 g of what was actually a kilo.
   */
  unit: Unit;
  /**
   * How much this household deals in at a time — what the sheet offers first when putting it back
   * on the list, and what the memory row shows. A purchase is the authority on it; an ingredient
   * only ever emptied out is seeded from what the cellar held.
   */
  amount: number;
  at: Date;
};

/**
 * One dish on one day that is still waiting on the shop, and its share of each list row.
 *
 * A plate and not a recipe: lasagna on Monday and lasagna on Friday are two of these, because a
 * shopper doing Monday's groceries wants Monday's 200 g of parmesan and none of Friday's. That is
 * what `claims` holds — the plate's own amount against a list row, where the row itself only knows
 * the merged total.
 *
 * Read by the "by plan" view, and by `recipeFor` for a card's long press. Deliberately NOT the
 * same thing as `GroceryLine.meal`: that field decides whether the cellar may answer a line
 * (`stockFor`), and a plate here changes nothing about what the list asks for — only about how it
 * is read.
 */
export type Plate = {
  id: string;
  /** The recipe the plate is of — what a tap on its heading opens. */
  recipeId: string;
  title: string;
  date: Date;
  slot: MealSlot;
  claims: { lineId: string; amount: number }[];
};

export type Snapshot = {
  ingredients: Ingredient[];
  lines: GroceryLine[];
  cellar: CellarEntry[];
  receipts: Receipt[];
  history: HistoryEntry[];
  plates: Plate[];
  now: Date;
};

/**
 * Ingredient plus unit, because that is the only pair that can legally be added up — 500 g and
 * 3 pcs of the same carrot are two rows, not one. Name is never a key: it is display text.
 */
const stockKey = (ingredientId: string, unit: Unit) => `${ingredientId}:${unit}`;

const isLive = (receipt: Receipt, now: Date) =>
  now.getTime() - receipt.at.getTime() < UNDO_WINDOW_MS;

export type StockRef = { ingredientId: string; unit: Unit };

export const matchesRef =
  (ref: StockRef) =>
    (row: StockRef) =>
      row.ingredientId === ref.ingredientId && row.unit === ref.unit;

export type Stock = {
  /**
   * What plates are asking for — a requirement, and so satisfiable from the cellar. A meal finds
   * its ingredients at home and attaches to them; only the shortfall is worth a trip.
   */
  claimed: number;
  /**
   * What the shopper asked for themselves — an instruction, and so never netted against anything.
   *
   * They knew what was in the kitchen when they typed it. "Buy bread" from someone who already has
   * a loaf means a second loaf, and answering "you have one" is the app overruling a decision that
   * was already made. It leaves the list by being bought or by being struck off, never by being
   * explained away.
   */
  wanted: number;
  /** Everything the cellar holds. */
  owned: number;
  /** The part of `owned` still inside the undo window, and so still reversible. */
  live: number;
  /** The gap the shopper has to close. */
  toBuy: number;
  /** The most recent live purchase — what an undo offers first. */
  lastPurchase: Receipt | null;
  /** What was last bought, whether or not any is owned now. */
  lastBought: HistoryEntry | null;
  touchedAt: Date;
};

const _total = (lines: GroceryLine[]) => lines.reduce((sum, line) => sum + line.amount, 0);

/**
 * The latest of `dates`, or `fallback` when there are none.
 *
 * The fallback is a floor for the empty case only, never a starting value — seeding the reduce
 * with it made `snapshot.now` the answer every time, since nothing here is ever touched in the
 * future. Every row then reported the same `touchedAt`, which silently retired the recency sort
 * in `compareRows`: every age was zero, so both of its branches were no-ops and rows came out in
 * whatever order `_stockKeys` happened to build them.
 */
const _newest = (dates: Date[], fallback: Date) =>
  dates.reduce<Date | null>((latest, date) => (latest && latest > date ? latest : date), null) ?? fallback;

export const stockFor = (snapshot: Snapshot, ref: StockRef): Stock => {
  const matches = matchesRef(ref);

  const lines = snapshot.lines.filter(matches);
  const entry = snapshot.cellar.find(matches);
  const remembered = snapshot.history.find(matches);
  const live = snapshot.receipts
    .filter((receipt) => matches(receipt) && isLive(receipt, snapshot.now))
    .sort((a, b) => b.at.getTime() - a.at.getTime());

  const claimed = _total(lines.filter((line) => line.meal));
  const wanted = _total(lines.filter((line) => !line.meal));
  const owned = entry?.amount ?? 0;

  return {
    claimed,
    wanted,
    owned,
    live: live.reduce((total, receipt) => total + receipt.amount, 0),
    /** The shortfall on the plates, plus everything asked for outright. */
    toBuy: Math.max(0, claimed - owned) + wanted,
    lastPurchase: live[0] ?? null,
    lastBought: remembered ?? null,
    touchedAt: _newest(
      [
        ...lines.map((line) => line.updatedAt),
        ...live.map((receipt) => receipt.at),
        ...(entry ? [entry.updatedAt] : []),
        ...(remembered ? [remembered.at] : []),
      ],
      snapshot.now,
    ),
  };
};

export type Section = "to-buy" | "cellar" | "recently-bought";

/** A section can only move stock its own way, so the tap never has to be told what it meant. */
const INTENT_FOR: Record<Section, Intent> = {
  "to-buy": "buy",
  cellar: "remove",
  "recently-bought": "relist",
};

/**
 * The order the sections render in, with `lead` promoted when the shopper arrived asking for it.
 * A lead the caller's list does not hold is no lead at all — a param naming a section this page
 * does not show must not invent a place for itself.
 */
export const orderSections = (sections: Section[], lead?: Section): Section[] =>
  lead !== undefined && sections.includes(lead)
    ? [lead, ...sections.filter((section) => section !== lead)]
    : sections;

/**
 * What a `section` URL param is allowed to mean. Expo Router hands repeated params back as an
 * array, so the raw value is wider than the union; anything that is not exactly one of the three
 * sections is no preference, and the page keeps its default order.
 */
export const sectionFromParam = (value: string | string[] | undefined): Section | undefined => {
  const first = Array.isArray(value) ? value[0] : value;

  return first === "to-buy" || first === "cellar" || first === "recently-bought" ? first : undefined;
};

/**
 * Where a food typed on this page goes, when the page was opened with a destination of its own —
 * apart from the section it leads with. The cellar after a dish is cooked carries "list": the food
 * a cook types next is one they just used up.
 */
export type AddTo = "list" | "cellar";

/** What an `addTo` URL param is allowed to mean — the same reading as `sectionFromParam`. */
export const addToFromParam = (value: string | string[] | undefined): AddTo | undefined => {
  const first = Array.isArray(value) ? value[0] : value;

  return first === "list" || first === "cellar" ? first : undefined;
};

export type QuantityOption = {
  amount: number;
  unit: Unit;
  /** Set on the first tile only — what makes it the answer rather than one choice among nine. */
  captionKey?: TranslationKeys<"Groceries">;
  /** Undo tiles are drawn apart: they take a purchase back rather than commit a new one. */
  type?: "undo" | "default";
};

/**
 * The ladder offered when no amount is obvious. Placeholder: real steps follow the ingredient,
 * which is also where the free-text input and the per-ingredient normalising will land.
 */
const STEPS: Record<Unit, number[]> = {
  g: [50, 100, 150, 200, 250, 300, 400, 500, 750],
  mg: [100, 250, 500, 750, 1000, 1500, 2000, 3000, 5000],
  kg: [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6],
  lb: [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6],
  oz: [1, 2, 3, 4, 5, 6, 8, 10, 12],
  cl: [10, 20, 25, 33, 50, 75, 100, 150, 200],
  ml: [50, 100, 150, 200, 250, 300, 500, 750, 1000],
  l: [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5],
  pcs: [1, 2, 3, 4, 5, 6, 7, 8, 9],
  tbsp: [1, 2, 3, 4, 5, 6, 7, 8, 9],
  tsp: [1, 2, 3, 4, 5, 6, 7, 8, 9],
};

const OPTION_COUNT = 9;

/**
 * What the quantity sheet offers, first tile first.
 *
 * The opening tile is the amount the shopper most likely means, so the common case is one tap:
 * everything still missing when adding, the purchase just made when undoing a mistap, the whole
 * row once it has settled, and the usual amount when pulling something back out of memory.
 *
 * Undoing proposes the *last* receipt rather than the live total — two trips to the same shelf are
 * two mistakes to unmake, not one. Removals are capped at what the cellar actually holds; adding
 * is not capped at all, since a shopper may come home with more than the week asks for.
 *
 * Pure, and computed for every row rather than only for the open sheet, because a row that leaves
 * the shopper no choice should not be asking the question at all.
 *
 * `needed` is what the tapped card showed — one plate's part of the row, in the by-plan view.
 * Buying opens on it, because the shopper tapped Monday's butter to buy Monday's butter; the whole
 * row follows as the second tile, so shopping for every plate at once is still one tap. An amount
 * that is not strictly inside the row says nothing the row does not, and is ignored.
 */
export const quantityOptions = (stock: Stock, unit: Unit, intent: Intent, needed?: number): QuantityOption[] => {
  /** At the unit's precision, as the ladder is: a tile below the row by float noise reads as the row. */
  const partial = intent === "buy" && needed !== undefined && needed > 0 &&
    roundGroceryQuantity(needed, unit) < roundGroceryQuantity(stock.toBuy, unit);

  const proposed = (): { amount: number; captionKey: TranslationKeys<"Groceries">; type: "undo" | "default" } => {
    if (intent === "buy") {
      return { amount: partial ? needed : stock.toBuy, captionKey: "Quantity.Captions.needed", type: "default" };
    }
    if (intent === "relist") {
      return { amount: stock.lastBought?.amount ?? 0, captionKey: "Quantity.Captions.last_time", type: "default" };
    }

    /** Inside the window the cellar row is still a purchase, so removing it is unmaking one. */
    return stock.lastPurchase
      ? { amount: stock.lastPurchase.amount, captionKey: "Quantity.Captions.just_added", type: "undo" }
      : { amount: stock.owned, captionKey: "Quantity.Captions.all_of_it", type: "default" };
  };

  const { amount, captionKey, type } = proposed();
  const ceiling = intent === "remove" ? stock.owned : null;
  const offered = partial ? [amount, stock.toBuy] : [amount];

  const ladder = STEPS[unit]
    .filter((step) =>
      offered.every((taken) => roundGroceryQuantity(step, unit) !== roundGroceryQuantity(taken, unit)) &&
      (ceiling === null || step <= ceiling))
    .map((step): QuantityOption => ({ amount: step, unit }));

  const suggestion: QuantityOption[] = amount > 0 ? [{ amount, unit, captionKey, type }] : [];
  if (partial) suggestion.push({ amount: stock.toBuy, unit });

  return [...suggestion, ...ladder].slice(0, OPTION_COUNT);
};

/** What a card draws. Structural on purpose — `src/ui` never learns these types (ADR 0002). */
export type StockRow = {
  /**
   * Stable across a change of section, which is what lets the card fly rather than fade.
   *
   * An ingredient usually holds one row, and that row keeps the bare `ingredient:unit` key
   * wherever it sits — so buying it moves the same mounted card from "To Buy" into the cellar and
   * React carries it there. A partly-owned ingredient holds two rows at once and they cannot both
   * be that key, so the extra one is section-scoped.
   *
   * Only one of the two can follow the ingredient's whole cycle, and the bare key follows buying:
   * a to-buy card carries into the cellar, and the leftover fades as the two rows merge. Emptying
   * a partly-owned cellar row is the direction that loses out — `cellar:carrots:pcs` unmounts and
   * the to-buy card grows instead. Nothing flies there, because there is no destination row: the
   * amount merges into a card that was already on screen.
   */
  id: string;
  section: Section;
  ingredientId: string;
  name: string;
  emoji: string;
  imageUrl?: string;
  amount: number;
  unit: Unit;
  /** A cellar row whose purchase is still reversible. Drawn as such, and tapped to undo. */
  undoable: boolean;
  /** What tapping this row does. Fixed by the section it sits in. */
  intent: Intent;
  /**
   * The single amount this row could possibly move, when the sheet would offer exactly one tile.
   * A one-tap answer to a question with one answer, so the card acts instead of asking.
   */
  onlyOption: number | null;
  updatedAt: Date;
  /** A cellar row close to its date — the card's clock (`expiresSoon`). Never set outside the cellar. */
  expiresSoon: boolean;
};

type Orderable = { name: string; updatedAt: Date };

/**
 * Recency first, then alphabetical.
 *
 * A list that reorders itself while it is being read is worse than one that is merely stale, so
 * a row only rides the recency sort while it is fresh; after that it settles into its name and
 * stays put. The newest touch sorts first — a smaller age is a more recent touch — so a row just
 * added or bumped rises to the top of its section instead of settling wherever the key walk left it.
 *
 * Narrowed to the two fields it reads, so a product orders exactly as a food does.
 */
export const compareRows = (a: Orderable, b: Orderable, now: Date) => {
  const ageOf = (row: Orderable) => now.getTime() - row.updatedAt.getTime();
  const [aAge, bAge] = [ageOf(a), ageOf(b)];

  if (aAge >= ALPHABETICAL_ORDERING_DELAY_MS && bAge >= ALPHABETICAL_ORDERING_DELAY_MS) {
    return a.name.localeCompare(b.name);
  }

  return aAge - bAge;
};

/** Every ingredient+unit pair mentioned anywhere in the snapshot, each once. */
const _stockKeys = (snapshot: Snapshot): StockRef[] => {
  const keys = new Map<string, StockRef>();

  const add = ({ ingredientId, unit }: StockRef) =>
    keys.set(stockKey(ingredientId, unit), { ingredientId, unit });

  snapshot.lines.forEach(add);
  snapshot.cellar.forEach(add);
  snapshot.receipts.forEach(add);
  snapshot.history.forEach(add);

  return [...keys.values()];
};

export type Sections = Record<Section, StockRow[]>;

/* -------------------------------------------------------------------------- */
/* Ghosts                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Why a ghost stopped resolving without becoming a grocery line.
 *
 * `unreadable` is the server's judgement on the word itself. Its other two refusals, not a food and
 * not an ingredient, are not failures at all: the word goes on the list as a product instead (see
 * `usePendingIngredients`). `error` is not a judgement: it means the resolve never finished, which
 * is our failure and not the shopper's word, and telling them their word was unreadable because a
 * provider was down would be a lie the card has no way to take back.
 *
 * `limited` is the server declining to look at all: the cook has used their allowance of lookups,
 * so no judgement was made about the word either. It is told apart from `error` because the cook
 * can read it as "wait a little", where an outage gives them nothing to act on.
 */
export type PendingFailure = "unreadable" | "error" | "limited";

/**
 * The two intents that can mint a ghost, and `remove` is deliberately not one of them.
 *
 * Taking stock out needs something to take it out of, and a word the catalog has never held has no
 * stock behind it. So a ghost is always something arriving — the only question is which shelf.
 */
export type PendingIntent = Extract<Intent, "buy" | "relist">;

/**
 * An ingredient the catalog does not hold yet, drawn on the list before it exists.
 *
 * `id` is client-minted and never an `Id<"ingredients">`, deliberately: nothing has been written,
 * so there is no document id to carry, and a shape that could hold one would invite a screen to
 * pass it to a mutation. `name` is what the shopper typed, drawn verbatim — inventing a prettier
 * label before the server has read the word would mean showing them something they did not write
 * and then changing it under them.
 *
 * `unit` and `amount` ride along because they are the shopper's answer, not the resolver's: the
 * action returns an id and nothing else, and the line still has to be added with the quantity they
 * picked.
 *
 * It lives here rather than beside the atom that holds it for the reason every other type in this
 * file does: `list-screen.grid.tsx` draws it and `usePendingIngredients` fills it, and a shape two
 * layers share belongs to neither of them.
 */
export type PendingIngredient = {
  id: string;
  name: string;
  unit?: Unit;
  amount?: number;
  /**
   * Where this word is headed, decided by the bar's mode when it was typed and carried here so the
   * card can be drawn there from the start. Spent again, unchanged, on the mutation that adds the
   * real line once the id arrives.
   */
  intent: PendingIntent;
  state: "resolving" | "failed";
  reason?: PendingFailure;
};

/**
 * What the grid draws: a real row, or a ghost still waiting on the server.
 *
 * A discriminated union rather than a ghost dressed up as a `StockRow`, because a ghost can answer
 * almost none of that shape honestly — it has no `ingredientId`, no `intent`, and no quantity
 * options, since there is nothing yet to move stock of. Filling those with placeholders would put
 * a card on screen that the quantity sheet would happily open on and write nothing.
 */
export type GroceryRow =
  | { kind: "stock"; stock: StockRow }
  | { kind: "ghost"; ghost: PendingIngredient };

/**
 * Where a ghost waits: the section its own intent will put it in once it resolves.
 *
 * The inverse of `INTENT_FOR`, and not a duplicate of it — that one answers "what does tapping a
 * card in this section do", which is a question about stock that already exists. This answers
 * "where is this word going", and the two run in opposite directions: tapping a to-buy card *buys*
 * it, while an intent to `buy` puts a word in the cellar.
 *
 * `relist` is the list and `buy` is the cellar, which is what makes a ghost appear under the
 * heading the shopper aimed it at. Drawing every ghost in "to-buy" would be a card that materialises
 * in the wrong section and then jumps to the right one — worse feedback than none, because the
 * shopper has to watch it move to learn where it went.
 */
const SECTION_FOR: Record<PendingIntent, Section> = {
  buy: "cellar",
  relist: "to-buy",
};

/** The ghosts waiting under one section. */
export const ghostsFor = (section: Section, pending: PendingIngredient[]) =>
  pending.filter((ghost) => SECTION_FOR[ghost.intent] === section);

/**
 * One section's rows, ghosts folded in.
 *
 * **A ghost sits where it is headed**, per `SECTION_FOR` — the cellar when the shopper reached the
 * bar from the cellar button, the list otherwise. Nothing is owned yet either way; what the card
 * promises is the shelf, and that promise is kept by the same `intent` the mutation spends later.
 *
 * "Recently bought" never holds one. It is defined by exclusion — bought before, owned by nobody,
 * wanted by nobody — and a word with no history cannot satisfy the first clause.
 *
 * **They lead their section**, ahead of the recency sort that orders everything else. A card the
 * shopper is actively waiting on is the one they are looking for, and it would otherwise sort by
 * an `updatedAt` it does not have.
 */
export const rowsOf = (
  section: Section,
  sections: Sections,
  pending: PendingIngredient[],
): GroceryRow[] => {
  const stock = sections[section].map((row): GroceryRow => ({ kind: "stock", stock: row }));

  const ghosts = ghostsFor(section, pending).map((ghost): GroceryRow => ({ kind: "ghost", ghost }));

  return [...ghosts, ...stock];
};

/**
 * The three sections, sorted and ready to render.
 *
 * "Recently bought" is defined by exclusion — bought before, not owned now, not wanted now — so
 * it needs no emptying and no expiry. An ingredient lands there the moment the cellar row and the
 * to-buy row are both gone, and leaves the instant either comes back.
 */
export function buildSections(snapshot: Snapshot): Sections {
  const rows = _stockKeys(snapshot).flatMap((ref): StockRow[] => {
    const ingredient = snapshot.ingredients.find(({ id }) => id === ref.ingredientId);
    if (!ingredient) return [];

    const stock = stockFor(snapshot, ref);

    /**
     * Neither owned nor wanted, but bought before: all that is left of it is the memory.
     *
     * Gated on the gap being closed as well as the cellar being empty, because taking stock out
     * reopens that gap: an ingredient a plate is still waiting for goes back on the list, and only
     * one nothing is waiting for ends the run here. That is the whole difference between the bread
     * and the carrots.
     */
    const forgotten = stock.owned === 0 && stock.toBuy === 0 ? stock.lastBought : null;

    /** In priority order — the first one standing is the row that carries the ingredient's key. */
    const present = [
      stock.toBuy > 0 ? { section: "to-buy" as const, amount: stock.toBuy, undoable: false } : null,
      stock.owned > 0 ? { section: "cellar" as const, amount: stock.owned, undoable: stock.live > 0 } : null,
      forgotten ? { section: "recently-bought" as const, amount: forgotten.amount, undoable: false } : null,
    ].filter((candidate) => candidate !== null);

    const key = stockKey(ref.ingredientId, ref.unit);

    /** The soonest date among the entries this row sums, the one that goes off first. */
    const soonest = Math.min(
      ...snapshot.cellar
        .filter((entry) => matchesRef(ref)(entry) && entry.amount > 0)
        .map((entry) => entry.expirationDate ?? Infinity),
    );
    const clock = expiresSoon(Number.isFinite(soonest) ? soonest : undefined, snapshot.now.getTime());

    return present.map(({ section, amount, undoable }, index): StockRow => {
      const intent = INTENT_FOR[section];
      const [only, ...rest] = quantityOptions(stock, ref.unit, intent);

      return {
        id: index === 0 ? key : `${section}:${key}`,
        section,
        ingredientId: ref.ingredientId,
        name: ingredient.name,
        emoji: ingredient.emoji,
        imageUrl: ingredient.imageUrl,
        amount,
        unit: ref.unit,
        undoable,
        intent,
        onlyOption: only && rest.length === 0 ? only.amount : null,
        updatedAt: stock.touchedAt,
        expiresSoon: section === "cellar" && clock,
      };
    });
  });

  const section = (name: Section) =>
    rows.filter((row) => row.section === name).sort((a, b) => compareRows(a, b, snapshot.now));

  return {
    "to-buy": section("to-buy"),
    cellar: section("cellar"),
    "recently-bought": section("recently-bought"),
  };
}

/**
 * Takes `amount` off the newest live receipts first.
 *
 * Last in, first out, because the receipt a shopper wants back is the one they just made — and
 * peeling from the newest end makes a partial undo the exact inverse of the purchase that
 * created it. Receipts drained to zero are dropped; expired ones are never touched, so asking
 * for more than was recently bought simply stops at the live edge.
 *
 * `undone` is how much came off live receipts: above zero, the removal took back a purchase rather
 * than only using stock up, which is what the server reports as `purchase undone`.
 */
export const peelReceipts = (
  receipts: Receipt[],
  ref: StockRef,
  amount: number,
  now: Date,
): { receipts: Receipt[]; restored: number; undone: number } => {
  const peelable = receipts
    .map((receipt, at) => ({ receipt, at }))
    .filter(({ receipt }) => matchesRef(ref)(receipt) && isLive(receipt, now))
    .sort((a, b) => b.receipt.at.getTime() - a.receipt.at.getTime());

  let remaining = amount;

  /** Keyed by position, for the reason `_discharge` is: an id is only as unique as its minter. */
  const drained = new Map<number, number>();

  for (const { receipt, at } of peelable) {
    if (remaining <= 0) break;

    const taken = Math.min(remaining, receipt.amount);
    remaining -= taken;
    drained.set(at, receipt.amount - taken);
  }

  let restored = 0;

  const left = receipts
    .map((receipt, at) => {
      const amountLeft = drained.get(at);

      if (amountLeft === undefined) return receipt;

      /**
       * A receipt is three bands stacked in the order they were allocated — the plates' gap at the
       * bottom, then the shopper's own lines, then whatever nobody had asked for — and peeling
       * takes from the top, so an undo is the exact inverse of the purchase.
       *
       * Surplus goes back first and costs nothing: buy six when the list asked for two, give four
       * back, and the list stays clear because the four returned were never on it. Past that the
       * settled band starts coming back as lines. The gap band is last and needs no help — giving
       * it back drops the cellar, and the plate's shortfall reopens by itself.
       *
       * Taking the settled band as the *bottom* was the bug: giving 300 g back out of an 1100 g
       * purchase left the cellar exactly covering the plates, restored nothing, and quietly lost
       * the 300 g the shopper had asked for on their own account.
       */
      const gapBand = receipt.amount - receipt.settled - receipt.surplus;
      const settled = Math.min(Math.max(amountLeft - gapBand, 0), receipt.settled);
      const surplus = amountLeft - Math.min(gapBand, amountLeft) - settled;

      restored += receipt.settled - settled;

      return { ...receipt, amount: amountLeft, settled, surplus };
    })
    .filter((receipt) => receipt.amount > 0);

  return { receipts: left, restored, undone: amount - Math.max(remaining, 0) };
};

/**
 * Moves the cellar by `delta`, creating the entry if the household has never owned this before
 * and never letting it fall below zero. The cellar is the only stored quantity the *gap* is
 * derived from, so this is the one place that number moves.
 *
 * Rows are found *and* written by ref. Ingredient plus unit is the real key here: at most one
 * cellar row can exist for it, whereas an id is only as unique as whatever minted it.
 */
export const adjustCellar = (
  entries: CellarEntry[],
  { ref, delta, now, id }: { ref: StockRef; delta: number; now: Date; id: string },
): CellarEntry[] => {
  const existing = entries.find(matchesRef(ref));

  if (!existing) {
    if (delta <= 0) return entries;

    return [...entries, { id, ...ref, amount: delta, updatedAt: now }];
  }

  const amount = Math.max(0, existing.amount + delta);

  return entries.map((entry) => (matchesRef(ref)(entry) ? { ...entry, amount, updatedAt: now } : entry));
};

/**
 * Records that this household deals in this ingredient.
 *
 * `amount` is only overwritten by a purchase — that is the one gesture that actually knows how much
 * the household buys at a time, so nothing else may talk over it. A first touch has to write
 * something regardless, and the caller picks what: an emptied cellar passes what it held, never
 * what happened to leave it.
 *
 * Keyed by *ingredient*, not by ref — the one place in this file that is — so a household that
 * buys tomatoes by the gram and then by the kilo is remembered once, in kilos. `unit` therefore
 * moves only when `amount` does: they are one fact, and rewriting either alone produces a number
 * measured in something nobody bought.
 */
export const rememberStock = (
  entries: HistoryEntry[],
  {
    ref,
    amount,
    at,
    id,
    overwriteAmount,
  }: { ref: StockRef; amount: number; at: Date; id: string; overwriteAmount: boolean },
): HistoryEntry[] => {
  const remembers = (entry: HistoryEntry) => entry.ingredientId === ref.ingredientId;

  if (!entries.some(remembers)) return [...entries, { id, ...ref, amount, at }];

  return entries.map((entry) =>
    remembers(entry) ? { ...entry, at, ...(overwriteAmount ? { unit: ref.unit, amount } : {}) } : entry,
  );
};

/** The four stored sets, as one value. What a write touches, and what it has to read to decide. */
export type StockSets = {
  lines: GroceryLine[];
  cellar: CellarEntry[];
  receipts: Receipt[];
  history: HistoryEntry[];
};

/**
 * Stock arriving, decided in one pass.
 *
 * A purchase does two things at once, and which is which depends on who was asking. What a plate
 * wanted is settled by the cellar rising — the gap is derived, so it closes itself and no line is
 * touched. What the shopper asked for outright has no gap to close, so buying it is the only thing
 * that takes it off the list, and the line is discharged here.
 *
 * How much of the purchase did that is written onto the receipt, because it is the one fact an
 * undo cannot work out for itself: the line it deleted is gone, and nothing is left to re-derive.
 *
 * **Which lines it settled is the server's answer, `struck`**, never matched here. The server strikes
 * a line in any unit it can convert to — 300 g of skyr crosses out "3 tbsp" through the skyr's
 * density — and this model knows no density (issue 53). It used to match the shopper's own lines of
 * the purchase's exact unit, a leftover from before the list lived on the server.
 */
export const putInCellar = (
  { lines, cellar, receipts, history }: StockSets,
  {
    ref,
    amount,
    at,
    cellarId,
    receiptId,
    historyId,
    struck,
  }: {
    ref: StockRef;
    amount: number;
    at: Date;
    cellarId: string;
    receiptId: string;
    historyId: string;
    /** What `addToCellar` struck off the shopper's own lines, in the purchase's unit. */
    struck: number;
  },
): StockSets | null => {
  if (amount <= 0) return null;

  const mine = matchesRef(ref);
  const claimed = _total(lines.filter((line) => mine(line) && line.meal));
  const owned = cellar.find(mine)?.amount ?? 0;

  /**
   * The plates are served first, and that order is forced rather than chosen.
   *
   * `toBuy` nets the whole cellar against the claims, so every unit that arrives closes the plate
   * gap whether anyone meant it to or not. Settling an own line out of the same units spends them
   * twice: 800 g claimed and 300 g asked for outright is a list of 1100, and buying 300 g used to
   * take it to 500 — the shopper bought 300 and the list fell by 600. Only what is left once the
   * gap is covered can settle a line, because only that part is not already spoken for. Clamped
   * so a `struck` the gap leaves no room for never makes the surplus negative. No line carries a
   * plate in production yet (`useSnapshot`), so the gap is 0 there and this reads settled = struck.
   */
  const gap = Math.max(0, claimed - owned);
  const settled = Math.max(0, Math.min(struck, amount - Math.min(amount, gap)));
  const surplus = amount - Math.min(amount, gap) - settled;

  return {
    lines: settled > 0 ? reduceOwnLines(lines, ref, settled, at) : lines,
    cellar: adjustCellar(cellar, { ref, delta: amount, now: at, id: cellarId }),
    receipts: [...receipts, { id: receiptId, ...ref, amount, at, settled, surplus }],
    history: rememberStock(history, { ref, amount, at, id: historyId, overwriteAmount: true }),
  };
};

/**
 * Taking stock out of the cellar, decided in one pass over all three sets.
 *
 * One function rather than three writes because the three are not independent: how much actually
 * leaves is capped by the cellar, and that same number drives which receipts are peeled and what
 * the memory records. Computed apart, each write is answering the question against its own idea of
 * "now" — which is exactly how two quick taps produced a live receipt for stock nobody owned.
 *
 * Pure, so the arithmetic can be tested without a store; `atoms.ts` owns the reading and writing.
 * Ids arrive from the caller for the same reason — minting one is not a decision this can make.
 *
 * Returns `null` when nothing moves, so the caller can leave every set untouched rather than
 * writing three identical values back and waking everything subscribed to them.
 */
export const takeFromCellar = (
  { lines, cellar, receipts, history }: StockSets,
  {
    ref,
    amount,
    at,
    historyId,
    lineId,
  }: { ref: StockRef; amount: number; at: Date; historyId: string; lineId: string },
): StockSets | null => {
  const owned = cellar.find(matchesRef(ref))?.amount ?? 0;
  const taken = Math.min(amount, owned);

  if (taken <= 0) return null;

  const peeled = peelReceipts(receipts, ref, taken, at);

  return {
    /**
     * Whatever the peel gave back was a line a purchase had deleted, so putting the stock back
     * has to put the asking back too — otherwise undoing a mistap quietly drops what the shopper
     * had written down. It returns as one fresh line: it carries no plate, so there is no identity
     * to preserve, and merging it into an existing line would lose nothing but say less.
     */
    lines: peeled.restored > 0
      ? [...lines, { id: lineId, ...ref, amount: peeled.restored, createdAt: at, updatedAt: at }]
      : lines,
    /** The id is dead weight here: a negative delta never creates a row, and `taken > 0` proves
     *  this one already exists. `adjustCellar` asks for it because adding is the other caller. */
    cellar: adjustCellar(cellar, { ref, delta: -taken, now: at, id: "" }),
    receipts: peeled.receipts,
    /** Seeded with what was held, not what left — see `rememberStock`. */
    history: rememberStock(history, { ref, amount: owned, at, id: historyId, overwriteAmount: false }),
  };
};

/**
 * The list without what one plate was asking for.
 *
 * The counterpart to putting a dish on a plate: swapping Tuesday's dinner or dropping it from the
 * week has to take its claims with it, or the list goes on shopping for a meal nobody is cooking.
 * Lines the shopper added by hand carry no plate and so are never caught by this — which is the
 * whole reason a hand-added line is stored without one.
 *
 * Deleted rather than reduced. A plate's claims are the plate's; there is no shared total to unpick,
 * which is exactly what keeping one line per ingredient × plate buys.
 */
export const dropMealLines = (lines: GroceryLine[], mealId: string): GroceryLine[] =>
  lines.filter((line) => line.meal?.id !== mealId);

/**
 * The list without this ingredient at all, whoever asked for it.
 *
 * The shopper striking a row off by hand, and the bluntest of the three: it takes plates' claims
 * with it, not just anything hand-added. That is the intent — the gesture means "I am not buying
 * this", and a claim left standing would put the row straight back on the list — but it is worth
 * being plain about the cost. The plates go on being cooked and the week stops shopping for them,
 * and nothing rebuilds a meal-bound line, so this cannot be undone from inside the app.
 *
 * The narrower `dropMealLines` is what a plate leaving the week uses; this one is keyed by
 * ingredient because that is all the tapped card knows.
 */
export const dropIngredientLines = (lines: GroceryLine[], ref: StockRef): GroceryLine[] =>
  lines.filter((line) => !matchesRef(ref)(line));

/**
 * Drains `amount` from the claims the caller says are eligible, oldest first.
 *
 * The shared half of `reduceLines` and `reduceOwnLines` — the predicate is the whole difference
 * between them, and it is what keeps a purchase from settling a plate's claim.
 */
const _discharge = (
  lines: GroceryLine[],
  eligible: (line: GroceryLine) => boolean,
  amount: number,
  at: Date,
): GroceryLine[] => {
  const claims = lines
    .map((line, position) => ({ line, position }))
    .filter(({ line }) => eligible(line))
    .sort((a, b) => a.line.createdAt.getTime() - b.line.createdAt.getTime());

  let remaining = amount;

  /**
   * Keyed by position, not by id. Two lines sharing an id is a bug wherever it comes from, but
   * keying on one turns it into a silent deletion — draining a bread line would take a tomato
   * line with the same id down with it — and a seed file is exactly where that typo happens.
   */
  const drained = new Map<number, number>();

  for (const { line, position } of claims) {
    if (remaining <= 0) break;

    const taken = Math.min(remaining, line.amount);
    remaining -= taken;
    drained.set(position, line.amount - taken);
  }

  return lines
    .map((line, position) => {
      const left = drained.get(position);

      /**
       * A drained line is a written line: its quantity changed, so `updatedAt` moves with it or
       * the row sorts as though nothing touched it. The purchase path hides this — `touchedAt`
       * also folds in the receipt and the history entry — but cooking will write neither.
       */
      return left === undefined ? line : { ...line, amount: left, updatedAt: at };
    })
    .filter((line) => line.amount > 0);
};

/**
 * Discharges `amount` of what was asked for, oldest claim first, plate-bound claims included.
 *
 * **Nothing calls this yet, and that is deliberate — do not delete it.** It is here for cooking:
 * the last step of a recipe will report what it actually used, settling those claims and taking
 * the same amount out of the cellar. Emptying a cellar row by hand is a different statement — the
 * food is no longer here, and a plate still waiting for it needs it bought again — so that path
 * deliberately leaves claims standing, which is why the only caller it ever had was removed.
 *
 * Reaching it from the recipe module goes through a groceries hook and `hooks.ts`; `_model/` is
 * private and lint R8 blocks the direct import.
 *
 * The pair with `dropMealLines` is the difference between a plate that got cooked and one that
 * left the week. Cooking discharges by ingredient, because that is what the step knows; a plate
 * dropped from the week takes its own lines whole, having fed nobody. Oldest first is the
 * placeholder half: until a step says which lines it drew on, the earliest claim is the guess.
 */
export const reduceLines = (lines: GroceryLine[], ref: StockRef, amount: number, at: Date): GroceryLine[] =>
  _discharge(lines, matchesRef(ref), amount, at);

/**
 * The same discharge, but only against what the shopper asked for themselves.
 *
 * What a purchase settles, and only out of what is left once the plates are covered — see
 * `putInCellar` for why that order is forced rather than chosen. A plate's claim is netted against
 * the cellar and so needs no touching when stock arrives; the gap closes on its own. An instruction
 * has no gap to close, so buying it is the only thing that can take it off the list, and it is
 * deleted rather than netted.
 *
 * Oldest first, and it never reaches a meal-bound line: buying bread cannot quietly settle the
 * ratatouille's claim on it, which would leave a dish being cooked with nothing shopping for it.
 */
const reduceOwnLines = (lines: GroceryLine[], ref: StockRef, amount: number, at: Date): GroceryLine[] =>
  _discharge(lines, (line) => matchesRef(ref)(line) && !line.meal, amount, at);

