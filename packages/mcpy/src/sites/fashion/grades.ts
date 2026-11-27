/**
 * Fashion grades and condition facts from what a store or seller writes.
 * Ported from Shopishka: a grade word maps to our scale, a seller's own
 * claim ("excellent used condition") is found in the text, and disclosed
 * flaws and measurements are pulled from the description as sentences or
 * values, never inferred.
 */

import { FashionGrade } from "../../services/shopping/fashion-schema.js";
import { Condition } from "../../services/shopping/schema.js";

/** A grade word ("Very Good", "like new", "NWT") on our scale; undefined when it is none. */
export function gradeOf(value: string | undefined | null): FashionGrade | undefined {
  const text = value?.trim().toLowerCase();
  if (!text) return undefined;
  if (/\b(new with tags?|new without (?:tags?|box)|nwt|nwot|brand new|new in box|new)\b/.test(text) && !/\blike new\b/.test(text)) return FashionGrade.New;
  if (/\b(pristine|unworn|never worn|unused|mint)\b/.test(text)) return FashionGrade.Pristine;
  if (/\b(excellent|like new)\b/.test(text)) return FashionGrade.Excellent;
  if (/\bvery good\b/.test(text)) return FashionGrade.VeryGood;
  if (/\bgood\b/.test(text)) return FashionGrade.Good;
  if (/\bfair\b/.test(text)) return FashionGrade.Fair;
  if (/\b(poor|damaged|for parts|as is)\b/.test(text)) return FashionGrade.Poor;
  return undefined;
}

const CLAIM = /\b(new with tags?|new without (?:tags?|box)|nwt|nwot|brand new|new in box|pristine|unworn|never worn|unused|mint|excellent(?: (?:used )?condition)?|like new|very good(?: (?:used )?condition)?|good(?: (?:used )?condition)?|fair(?: condition)?|poor(?: condition)?)\b/i;
/** Only a claim about the condition: "Condition: good", "good used condition", "excellent condition". */
const CONDITION_CLAIM = new RegExp(`(?:condition\\s*[:\\-]\\s*${CLAIM.source}|${CLAIM.source}\\s+(?:used\\s+|pre-?owned\\s+)?condition|\\b(?:nwt|nwot|new with tags?|new without tags?|brand new|never worn|like new)\\b)`, "i");

/** The seller's own condition claim in a title or description, as written. */
export function sellerClaim(text: string): string | undefined {
  return CONDITION_CLAIM.exec(text)?.[0]?.trim();
}

/** The general condition a grade implies: new is new, every resale grade is used. */
export function conditionOf(grade: FashionGrade | undefined): Condition | undefined {
  if (!grade) return undefined;
  return grade === FashionGrade.New ? Condition.New : Condition.Used;
}

const DEFECT = /\b(scuffs?|scuffing|scratch(?:es)?|stains?|discolou?r(?:ation|ed)?|worn|wear|missing|damage[ds]?|defects?|tears?|creases?|cracks?|peeling|loose|frayed|fraying|pilling|holes?|residue|patina)\b/i;
const NO_DEFECT = /\b(never worn|unworn|no (?:visible )?(?:signs? of )?(?:wear|scuffs?|scratches?|stains?|flaws?|defects?)|without (?:wear|damage|defects?)|no visible flaws)\b/i;

/** Sentences of a description that disclose wear or a flaw. */
export function defectsIn(description: string | undefined): string[] | undefined {
  if (!description) return undefined;
  const parts = description.split(/(?:\r?\n|(?<=[.!?;])\s+)/).map((p) => p.trim()).filter(Boolean);
  const found = [...new Set(parts.filter((p) => DEFECT.test(p) && !NO_DEFECT.test(p)).map((p) => p.replace(/[;,]$/, "").slice(0, 500)))].slice(0, 20);
  return found.length ? found : undefined;
}

const MEASURE = "([0-9]+(?:[ .][0-9]+|[¼½¾⅛⅜⅝⅞])?\\s*(?:inches|inch|in\\.?|cm|[\"″”]))";
const MEASUREMENTS: ReadonlyArray<[string, RegExp[]]> = [
  ["Heel", [new RegExp(`${MEASURE}\\s*(?:stacked\\s+)?heel`, "i"), new RegExp(`heel(?: height)?\\s*(?:is|:|-)?\\s*${MEASURE}`, "i")]],
  ["Shaft", [new RegExp(`${MEASURE}\\s*(?:high\\s+)?shaft`, "i"), new RegExp(`shaft(?: height)?\\s*(?:is|:|-)?\\s*${MEASURE}`, "i")]],
  ["Calf circumference", [new RegExp(`${MEASURE}\\s*calf(?: circumference)?`, "i"), new RegExp(`calf(?: circumference)?\\s*(?:is|:|-)?\\s*${MEASURE}`, "i")]],
  ["Strap drop", [new RegExp(`(?:strap|handle) drop\\s*(?:is|:|-)?\\s*${MEASURE}`, "i"), new RegExp(`${MEASURE}\\s*(?:strap|handle) drop`, "i")]],
  ["Dimensions", [/\b(\d+(?:\.\d+)?\s*(?:"|”|in|cm)?\s*[x×]\s*\d+(?:\.\d+)?\s*(?:"|”|in|cm)?(?:\s*[x×]\s*\d+(?:\.\d+)?\s*(?:"|”|″|in(?:ches)?|cm)?)?)/i]],
];

/** Measurements a seller wrote in the description ("Heel height: 3.5 in", "7.75 x 4.5 x 1”"). */
export function measurementsIn(description: string | undefined): Record<string, string> | undefined {
  if (!description) return undefined;
  const out: Record<string, string> = {};
  for (const [label, patterns] of MEASUREMENTS) {
    for (const re of patterns) {
      const value = re.exec(description)?.[1]?.trim().replace(/\.$/, "");
      if (value) {
        out[label] = value;
        break;
      }
    }
  }
  return Object.keys(out).length ? out : undefined;
}
