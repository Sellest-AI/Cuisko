import { View, StyleSheet, Platform } from "react-native";
import { router } from "expo-router";

import { Image } from "@ui/image";
import { Popover } from "@ui/popover";
import { Pressable } from "@ui/pressable";
import { Text } from "@ui/text";
import { ButtonIcon } from "@ui/button-icon";
import {
  BugOffIcon,
  CalendarPlus,
  CalendarPlusIcon,
  Ellipsis,
  ExternalLinkIcon,
  Heart,
  ImageIcon,
  Share2,
  Share2Icon,
  SquarePenIcon,
} from "@ui/icons";
import { theme } from "theme";
import { useTranslations } from "translations";

import type { Id } from "~/lib/convex/api";
import { CUISKO_HEAD } from "~/lib/mascots";
import { openInBrowser } from "~/lib/openInBrowser";
import { useRequireSignIn } from "~/modules/auth/hooks";

import { useRegenerateRecipeImages } from "../../_hooks/useRegenerateRecipeImages";
import { useSetRecipeFavorite } from "../../_hooks/useSetRecipeFavorite";
import { useShareRecipe } from "../../_hooks/useShareRecipe";
import { useVerifyRecipe } from "../../_hooks/useVerifyRecipe";
import { CONTENT_NEGATIVE_SPACE, SCREEN_PADDING } from "../../constants";

type Props = {
  /** The recipe the heart, the pencil and the share act on. Absent only before the route parameter has arrived. */
  recipeId?: string;
  /** From the `getOne` payload. The share message names it; absent until the recipe has arrived. */
  title?: string;
  /** From the `getOne` payload. The pencil renders only when this is exactly true. */
  isOwned?: boolean;
  /** From the `getOne` payload. Drives the heart's variant; absent until the recipe has arrived. */
  isFavorited?: boolean;
  /** From the `getOne` payload, which ships it only to the owner and to an admin. */
  sourceUrl?: string;
  /** The count on the ingredients tab's stepper, so Cuisko quotes the amounts the cook is reading. */
  servings?: number;
};

/**
 * What sits on top of the recipe photo: the planning action on one corner, the recipe's own
 * actions (edit, share, favorite) on the other.
 *
 * Both rows are absolutely positioned against a fixed-height box rather than laid out in flow,
 * because the parallax header scales and translates this whole view as the page scrolls — a flow
 * layout would reflow under the transform instead of moving with it.
 *
 * It takes the title and the two flags rather than fetching them. The chrome above it already holds
 * the recipe, and this view is re-rendered by the parallax on every scroll frame — a subscription
 * here would be a second reader of one cache entry for data its parent had in hand. The favorite,
 * share and verify WRITES are called from here, though: a mutation is not a subscription, and each
 * control is the only thing that sends its own.
 *
 * Someone with no account sees the same controls. The ones that write to an account ask them to sign
 * in when tapped (`useRequireSignIn`); sharing works as it is.
 *
 * The `…` menu holds what any cook may do, such as asking Cuisko about this recipe, and what only
 * some may: edit for the author, the original page for the author and an admin (the only ones the
 * server ships it to), the check against it and a new render of the images for an admin. The check's
 * bar and its results stay at the bottom of the overview (`overview/verify.tsx`), which reads the
 * same entry.
 */
export const RecipeHeader = ({ recipeId, title, isOwned, isFavorited, sourceUrl, servings }: Props) => {
  const t = useTranslations("Recipe");
  const { set } = useSetRecipeFavorite();
  const { share } = useShareRecipe();
  const { canVerify, isVerifying, verify } = useVerifyRecipe(recipeId);
  const { canRegenerate, isRegenerating, error: imagesError, regenerate } = useRegenerateRecipeImages(recipeId);
  const { isSignedOut, signIn, requireSignIn } = useRequireSignIn();

  /** Guarded on the title: the message names the recipe, and a link with no name reads as spam. */
  const onShare = recipeId && title ? () => share({ id: recipeId, title }) : undefined;

  /**
   * Guarded on the flag having arrived, not only on the id: before the payload lands there is no
   * state to send the opposite of, and a tap then would favorite or unfavorite at random. Signed
   * out the flag never arrives, and the tap asks for the sign-in whatever it would have been.
   */
  const onHeart = isSignedOut
    ? signIn
    : recipeId && isFavorited !== undefined
      ? () => set(recipeId as Id<"recipes">, !isFavorited)
      : undefined;

  const onPlan = requireSignIn(() => router.push({ pathname: "/plan-recipe", params: { recipeId } }));

  /**
   * Opened with no question: the cook has not said what they want to know, and the id in the URL
   * goes with whatever they type (`cookingContextOf`).
   */
  const onAskCuisko = requireSignIn(() =>
    router.push({
      pathname: "/assistant",
      params: { recipeId, ...(servings !== undefined && { servings }) },
    }),
  );

  const canEdit = recipeId !== undefined && isOwned === true;

  return (
    <View style={styles.header}>
      <View style={[styles.actions, styles.leftActions]}>
        <ButtonIcon
          onPress={onPlan}
          variant="primary"
          elevated
          size="sm"
        >
          {CalendarPlus}
        </ButtonIcon>
      </View>
      <View style={[styles.actions, styles.rightActions]}>
        {/*
          * The kept state is the brand disc, not `danger`: that variant is documented as
          * destructive and is the only place in the app that fills a control with red.
          */}
        <ButtonIcon
          onPress={onHeart}
          haptic
          disabled={onHeart === undefined}
          variant={isFavorited ? "primary" : "neutral"}
          filled={isFavorited}
          size="sm"
        >
          {Heart}
        </ButtonIcon>
        {/*
          * Anyone may share, not only the author: a recipe is readable by anyone holding its link
          * (ADR 0014), account or not.
          */}
        <ButtonIcon onPress={onShare} disabled={onShare === undefined} variant="neutral" size="sm">
          {Share2}
        </ButtonIcon>
        {recipeId !== undefined && (
          <Popover
            minWidth={232}
            trigger={(open, isOpen) => (
              <ButtonIcon
                onPress={open}
                haptic
                disabled={isOpen}
                variant="neutral"
                size="sm"
                accessibilityLabel={t("Chrome.more")}
              >
                {Ellipsis}
              </ButtonIcon>
            )}
          >
            {/*
              * Every row closes the sheet, and hands its action over to run once it is gone: the
              * editor and the in-app browser each present over the screen, never over the Modal.
              */}
            {(close) => (
              <View style={styles.popover}>
                {/*
                  * Only the author gets Edit. The read no longer proves ownership, and offering to
                  * edit a recipe whose save `updateOne` will refuse is a form the cook cannot submit.
                  */}
                {canEdit && (
                  <Pressable
                    style={styles.popoverItem}
                    onPress={() => close(() => router.push(`/recipe/edit/${recipeId}`))}
                  >
                    <SquarePenIcon size={22} />
                    <Text.Base>{t("Chrome.menu_edit")}</Text.Base>
                  </Pressable>
                )}
                <Pressable
                  style={styles.popoverItem}
                  onPress={() => close(onPlan)}
                >
                  <CalendarPlusIcon size={22} />
                  <Text.Base>{t("Chrome.menu_plan")}</Text.Base>
                </Pressable>
                {sourceUrl !== undefined && (
                  <Pressable
                    style={styles.popoverItem}
                    /**
                     * Three platforms, three orders. Android opens once the sheet is gone. iOS opens
                     * at once and leaves the sheet up: the browser crashes if the Modal is dismissed
                     * under it too quickly. Web opens inside the tap itself, since a browser blocks a
                     * tab opened after the gesture has ended, and only then closes.
                     */
                    onPress={() => {
                      if (Platform.OS === "android")
                        close(() => openInBrowser(sourceUrl));
                      else {
                        openInBrowser(sourceUrl);
                        if (Platform.OS !== "ios") close();
                      }
                    }}
                  >
                    <ExternalLinkIcon size={22} />
                    <Text.Base>{t("Chrome.menu_source")}</Text.Base>
                  </Pressable>
                )}
                {onShare && (
                  <Pressable
                    style={styles.popoverItem}
                    onPress={async () => {
                      await onShare();
                      close();
                    }}
                  >
                    <Share2Icon size={22} />
                    <Text.Base>{t("Chrome.menu_share")}</Text.Base>
                  </Pressable>
                )}
                <Pressable style={styles.popoverItem} onPress={() => close(onAskCuisko)}>
                  <View style={styles.cuiskoIcon}>
                    <Image source={CUISKO_HEAD} style={styles.cuiskoHead} contentFit="contain" />
                  </View>
                  <Text.Base>{t("Chrome.menu_ask_cuisko")}</Text.Base>
                </Pressable>
                {/*
                  * A running check keeps its row, disabled and saying so, rather than vanishing:
                  * the bar is at the bottom of the overview, out of sight from up here.
                  */}
                {canVerify && (
                  <Pressable
                    style={styles.popoverItem}
                    disabled={isVerifying}
                    onPress={() => close(() => void verify())}
                  >
                    <BugOffIcon size={22} />
                    <Text.Base>
                      {t(isVerifying ? "Chrome.menu_verifying" : "Chrome.menu_verify")}
                    </Text.Base>
                  </Pressable>
                )}
                {/*
                  * Same as the check above: a running render keeps its row, disabled and saying so.
                  * A failed one says so on the row itself, the only place this action shows.
                  */}
                {canRegenerate && (
                  <Pressable
                    style={styles.popoverItem}
                    disabled={isRegenerating}
                    onPress={() => close(() => void regenerate())}
                  >
                    <ImageIcon size={22} />
                    <Text.Base>
                      {t(
                        isRegenerating
                          ? "Chrome.menu_images_regenerating"
                          : imagesError
                            ? "Chrome.menu_images_failed"
                            : "Chrome.menu_images",
                      )}
                    </Text.Base>
                  </Pressable>
                )}
              </View>
            )}
          </Popover>
        )}
      </View>
    </View>
  );
};

/** Tall enough for the photo to read as a photo before the content starts covering it. */
const HEADER_HEIGHT = 240;

const styles = StyleSheet.create({
  header: {
    height: HEADER_HEIGHT,
    padding: SCREEN_PADDING,
    paddingBottom: SCREEN_PADDING + CONTENT_NEGATIVE_SPACE,
  },
  actions: {
    position: "absolute",
    top: SCREEN_PADDING / 2,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[12],
  },
  rightActions: {
    right: SCREEN_PADDING,
    justifyContent: "flex-end",
  },
  leftActions: {
    left: SCREEN_PADDING,
    justifyContent: "flex-start",
  },
  popover: {
    paddingVertical: theme.spacing[16],
    paddingHorizontal: theme.spacing[20],
    gap: theme.spacing[24],
  },
  popoverItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[20],
  },
  /** The head sits in an icon's box and overflows it a little: a face reads smaller than a glyph. */
  cuiskoIcon: {
    width: 22,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  cuiskoHead: {
    width: 26,
    height: 26,
  },
});
