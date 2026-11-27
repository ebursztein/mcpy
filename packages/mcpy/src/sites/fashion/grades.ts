/**
 * Fashion grades and condition facts from what a store or seller writes.
 * Ported from Shopishka: a grade word maps to our scale, a seller's own
 * claim ("excellent used condition") is found in the text, and disclosed
 * flaws and measurements are pulled from the description as sentences or
 * values, never inferred.
 */

import { FashionGrade } from "../../services/shopping/fashion-schema.js";
import { Condition } from "../../services/shopping/schema.js";

/** Brand and product names that contain a grade word: "Brand New Balance 550" claims nothing. */
const NAMES = /\bnew (?:balance|era|look|rock|york)\b/gi;
/** A negation just before a phrase ("not new with tags", "not in good condition") cancels it. */
const NEGATED = /\b(?:not|never|isn'?t|no longer)(?:\s+\w+){0,2}\s*$/i;
/** Blank out names, keeping every other character where it was. */
const unnamed = (text: string): string => text.replace(NAMES, (m) => " ".repeat(m.length));

/** Grade phrases; the earliest in the text wins, the longer on a tie ("new with tags" over "new"). */
const GRADE_PHRASES: ReadonlyArray<[RegExp, FashionGrade]> = [
  [/\b(?:new with tags?|new without (?:tags?|box)|nwt|nwot|brand new|new in box|new)\b/gi, FashionGrade.New],
  [/\b(?:pristine|unworn|never worn|unused|mint)\b/gi, FashionGrade.Pristine],
  [/\b(?:excellent|like new)\b/gi, FashionGrade.Excellent],
  [/\bvery good\b/gi, FashionGrade.VeryGood],
  [/\bgood\b/gi, FashionGrade.Good],
  [/\bfair\b/gi, FashionGrade.Fair],
  [/\b(?:poor|damaged|for parts|as is)\b/gi, FashionGrade.Poor],
];

/** A grade word ("Very Good", "like new", "NWT") on our scale; undefined when it is none. */
export function gradeOf(value: string | undefined | null): FashionGrade | undefined {
  const text = value?.trim() ? unnamed(value.trim()) : undefined;
  if (!text) return undefined;
  let best: { at: number; length: number; grade: FashionGrade } | undefined;
  for (const [re, grade] of GRADE_PHRASES) {
    for (const m of text.matchAll(re)) {
      if (NEGATED.test(text.slice(0, m.index))) continue;
      if (!best || m.index < best.at || (m.index === best.at && m[0].length > best.length)) best = { at: m.index, length: m[0].length, grade };
    }
  }
  return best?.grade;
}

const CLAIM = /\b(new with tags?|new without (?:tags?|box)|nwt|nwot|brand new|new in box|pristine|unworn|never worn|unused|mint|excellent(?: (?:used )?condition)?|like new|very good(?: (?:used )?condition)?|good(?: (?:used )?condition)?|fair(?: condition)?|poor(?: condition)?)\b/i;
/** Only a claim about the condition: "Condition: good", "good used condition", "excellent condition". */
const CONDITION_CLAIM = new RegExp(`(?:condition\\s*[:\\-]\\s*${CLAIM.source}|${CLAIM.source}\\s+(?:used\\s+|pre-?owned\\s+)?condition|\\b(?:nwt|nwot|new with tags?|new without tags?|brand new|never worn|like new)\\b)`, "gi");

/** The seller's own condition claim in a title or description, as written; a negated one is none. */
export function sellerClaim(text: string): string | undefined {
  const masked = unnamed(text);
  for (const m of masked.matchAll(CONDITION_CLAIM)) {
    if (!NEGATED.test(masked.slice(0, m.index))) return text.slice(m.index, m.index + m[0].length).trim();
  }
  return undefined;
}

/** The general condition a grade implies: new is new, every resale grade is used. */
export function conditionOf(grade: FashionGrade | undefined): Condition | undefined {
  if (!grade) return undefined;
  return grade === FashionGrade.New ? Condition.New : Condition.Used;
}

/** Wear counts only when it is described as wear on the item: "Perfect for everyday wear" and "Only worn once" disclose nothing. */
const WEAR = "(?:signs? of|light|minor|moderate|heavy|visible|some|general|normal|surface)\\s+wear|wear\\s+(?:to|on|at|and tear)|worn\\s+(?:edges?|corners?|soles?|heels?|out|down|spots?|areas?|in places)|heavily worn";
const DEFECT = new RegExp(`\\b(?:scuffs?|scuffing|scratch(?:es)?|stains?|discolou?r(?:ation|ed)?|${WEAR}|missing|damage[ds]?|defects?|tears?|creases?|cracks?|peeling|loose|frayed|fraying|pilling|holes?|residue|patina)\\b`, "i");
const NO_DEFECT = /\b(never worn|unworn|no (?:visible )?(?:signs? of )?(?:wear|scuffs?|scratches?|stains?|flaws?|defects?)|without (?:wear|damage|defects?)|no visible flaws)\b/i;

/** Sentences of a description that disclose wear or a flaw. */
export function defectsIn(description: string | undefined): string[] | undefined {
  if (!description) return undefined;
  const parts = description.split(/(?:\r?\n|(?<=[.!?;])\s+)/).map((p) => p.trim()).filter(Boolean);
  const found = [...new Set(parts.filter((p) => DEFECT.test(p) && !NO_DEFECT.test(p)).map((p) => p.replace(/[;,]$/, "").slice(0, 500)))].slice(0, 20);
  return found.length ? found : undefined;
}

/** 3.5, 3½, 3 ½ or 3 1/2, then a unit: never two numbers ("Size 8 3 inch heel" is 3 inch). */
const MEASURE = "([0-9]+(?:\\.[0-9]+|\\s?[¼½¾⅛⅜⅝⅞]|\\s[0-9]\\/[0-9]{1,2})?\\s*(?:inches|inch|in\\.?|cm|[\"″”]))";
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
