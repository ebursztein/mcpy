/** Fashion resale stores (Shopishka's, ported). Add each new site to this list. */

import type { ShoppingSite } from "../types.js";
import { gilt } from "./gilt.js";
import { poshmark } from "./poshmark.js";
import { therealreal } from "./therealreal.js";

export const fashionSites: readonly ShoppingSite[] = [therealreal, poshmark, gilt];
