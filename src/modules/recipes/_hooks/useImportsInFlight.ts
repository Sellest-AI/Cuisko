import { useAtomValue } from "jotai";

import { useNow } from "@ui/hooks/useNow";

import { importCountdownOf, type ImportCountdown } from "../_model/importCountdown";

import { importsInFlightAtom } from "./atoms";
import { useImportedRecipes } from "./useImportedRecipes";

export type ImportCard = { key: string; url: string; countdown: ImportCountdown };

/**
 * The imports still running, newest first, each with the time left on its announcement: a reel's
 * minutes, or the 30 s of a web page added from the chat.
 *
 * Drawn in the grid ahead of the cook's recipes, so a reel they shared and closed the sheet on, or
 * pasted, is visibly on its way. A card leaves the moment a live recipe exists for its link
 * (`useImportedRecipes`), and the recipe takes its place through the list query. That holds even for
 * a `lost` import, whose connection dropped (the cook left the app): the app never hears its answer,
 * but the recipe existing is enough. Otherwise an entry leaves when its import settles
 * (`startImport`): on failure it simply goes, since the reason is the sheet's or the chat card's to
 * tell, and either may be long closed or, for a pasted reel, never open (`useImportPastedLink`).
 *
 * A hidden card's entry stays in the atom until it settles: it blocks nothing, since `startImport`
 * replaces a `lost` entry and joins an `importing` one, which answers into the same recipe.
 *
 * The clock ticks once a second, and only while something is importing. Between a start and the
 * next tick it can be older than the import itself, so it is read no earlier than the start.
 *
 * @limitation Memory only, like the atom: after a restart the cards are gone while the server keeps
 * importing, and the recipe still lands in the grid when it is done.
 *
 * @limitation Only the 5 newest entries are asked about, hidden ones included (a hidden card must
 * stay asked, or its match goes). **Accepted because** it takes six imports in flight at once.
 * **Until fixed**, a sixth import can bring the oldest card back with its countdown until it settles
 * or its `lostMs` ends. **The fix** is to drop a matched entry from the atom.
 */
export const useImportsInFlight = (): ImportCard[] => {
  const inFlight = useAtomValue(importsInFlightAtom);
  const now = useNow(inFlight.size > 0);

  const newestFirst = [...inFlight].sort(([, a], [, b]) => b.startedAt - a.startedAt);
  const imported = useImportedRecipes(newestFirst.map(([, { url }]) => url));

  return newestFirst
    .filter(([key]) => !imported.has(key))
    .map(([key, { url, startedAt, expectedMs }]) => ({
      key,
      url,
      countdown: importCountdownOf(startedAt, Math.max(now, startedAt), expectedMs),
    }));
};
