/**
 * shopping_cards: shopping_search for trading cards. Same service, same
 * result; the input adds the card parts (game, grade, printed language) and
 * drops condition, which describes general goods. Card marketplaces open a few
 * product pages per site per call and return every seller's offer on them;
 * the cursor walks the rest.
 */

import { z } from "zod";
import { retired, strictInput } from "../../api/input.js";
import { enumSet } from "../common.js";
import { MarketplaceSchema } from "./marketplace.js";
import { cardShape, PRICE_ORDER, priceOrder, RETIRED_SHOPPING_PARAMETERS, searchShape } from "./schema.js";

const { condition: _condition, marketplaces: _marketplaces, ...generic } = searchShape;

export const ShoppingCardsInputSchema = retired(
  strictInput(
    {
      marketplaces: enumSet(MarketplaceSchema, 10).describe("Sites to search: card marketplaces (cardmarket, tcgplayer, cardtrader), card shops (hareruya, yuyutei, cardrush...) or any other site, e.g. ebay with game set"),
      ...generic,
      ...cardShape,
    },
    { condition: "unsupported here, use card_condition (a card grade)" },
  ).refine(priceOrder, PRICE_ORDER),
  RETIRED_SHOPPING_PARAMETERS,
);

export type ShoppingCardsInput = z.input<typeof ShoppingCardsInputSchema>;
