/** Ads on the portals callers paste: which portal and ad a URL is, and the facts its page states. Never the seller's contact. */

import type { FoundAd } from "../../../providers/realestate-fr-types.js";
import { fold, repairMojibake } from "../../../providers/realestate-fr-read.js";
import { DpeClassSchema, FrHomeType, Transaction } from "../../../schemas-realestate-fr.js";

export const Portal = { Bienici: "bienici", Pap: "pap", Seloger: "seloger" } as const;
export type Portal = (typeof Portal)[keyof typeof Portal];

export interface AdRef {
  portal: Portal;
  id: string;
  /** The ad's address without tracking: what is fetched and cached. */
  url: string;
}

const PATTERNS: readonly (readonly [RegExp, RegExp, Portal])[] = [
  [/^(www\.)?bienici\.com$/, /^\/annonce\/(?:.+\/)?([^/]+)$/, Portal.Bienici],
  [/^(www\.)?pap\.fr$/, /^\/annonces\/[^/]*-(r\d+)$/, Portal.Pap],
  // Ids mix letters with digits, which keeps plain words (achat) from passing as one.
  [/^(www\.)?seloger\.com$/, /^\/(?:annonce|annonces)\/(?:.+\/)?([A-Za-z0-9]*\d[A-Za-z0-9]*)(?:\.htm)?$/, Portal.Seloger],
];

/** The ad a URL names, or undefined for any other page. */
export function recognizeAd(raw: string): AdRef | undefined {
  const url = new URL(raw);
  if (url.port) return undefined;
  for (const [host, path, portal] of PATTERNS) {
    const id = host.test(url.hostname) ? path.exec(url.pathname.replace(/\/$/, ""))?.[1] : undefined;
    if (id) return { portal, id, url: `https://${url.hostname}${url.pathname}` };
  }
  return undefined;
}

/** "239.000", "1 880", "41,21" (French thousands and decimals, any space) as a number. */
export function frenchNumber(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const n = Number(text.replace(/[\s  ]/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

const first = (text: string, re: RegExp) => re.exec(text)?.[1];
const numberIn = (text: string, re: RegExp) => frenchNumber(first(text, re));
const letterIn = (text: string, re: RegExp) => DpeClassSchema.optional().catch(undefined).parse(first(text, re));

/** True or false only when the text says so: what an ad does not mention is unknown. */
function stated(folded: string, yes: RegExp, no: RegExp): boolean | undefined {
  return no.test(folded) ? false : yes.test(folded) ? true : undefined;
}

function amenities(text: string): Pick<FoundAd, "elevator" | "balcony" | "cellar" | "parking"> {
  const t = fold(text);
  return {
    elevator: stated(t, /\bascenseur\b/, /\b(sans|pas d')\s?ascenseur\b/),
    balcony: stated(t, /\bbalcon\b/, /\b(sans|pas de) balcon\b/),
    cellar: stated(t, /\bcave\b/, /\b(sans|pas de) cave\b/),
    parking: stated(t, /\b(parking|stationnement|garage)\b/, /\b(sans|pas de) (parking|garage|stationnement)\b/),
  };
}

const typeOf = (title: string): FrHomeType | undefined => (/\b(appartement|studio|duplex|loft)\b/i.test(title) ? FrHomeType.Apartment : /\b(maison|villa|pavillon)\b/i.test(title) ? FrHomeType.House : undefined);
const yearIn = (text: string) => numberIn(text, /(?:année de construction|construite? en|immeuble de)\s*:?\s*(1[6-9]\d{2}|20\d{2})\b/i);

const MONTHS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
function dayIn(text: string, label: RegExp): string | undefined {
  const m = new RegExp(`${label.source}\\s+(\\d{1,2})(?:er)?\\s+([a-zéûô]+)\\s+(\\d{4})`, "i").exec(text);
  const month = m ? MONTHS.indexOf(fold(m[2]!)) + 1 : 0;
  return m && month ? `${m[3]}-${String(month).padStart(2, "0")}-${m[1]!.padStart(2, "0")}` : undefined;
}

/** What follows the ad on the page (other ads, loan offers) is not the ad's. */
const until = (text: string, end: RegExp) => text.slice(0, end.exec(text)?.index ?? text.length);

export function readPap(ref: AdRef, markdown: string): FoundAd | undefined {
  const text = repairMojibake(markdown);
  const title = first(text, /^#\s+(.+?)\s+\d[\d.   ]*\s*€/m);
  if (!title) return undefined;
  const ad = until(text, /^Appeler le propriétaire|^Financement$/m);
  const place = /^##\s+(.+?)\s*\((\d{5})\)\s*$/m.exec(ad);
  return {
    id: ref.id,
    url: ref.url,
    transaction: /^location/i.test(title) ? Transaction.Rent : Transaction.Sale,
    type: typeOf(title),
    title,
    priceEur: numberIn(text, /^#\s+.+?\s+(\d[\d.   ]*)\s*€/m),
    areaM2: numberIn(ad, /^- \*\*([\d.,]+) m²\*\*/m) ?? numberIn(title, /([\d.,]+)\s*m²/),
    landM2: numberIn(ad, /\*\*Terrain ([\d. ]+) m²\*\*/i),
    rooms: numberIn(ad, /\*\*(\d+) pièces?\*\*/i) ?? (/\bstudio\b/i.test(title) ? 1 : undefined),
    bedrooms: numberIn(ad, /\*\*(\d+) chambres?\*\*/i),
    constructionYear: yearIn(ad),
    ...amenities(ad),
    city: place?.[1] ?? first(title, /m²\s+(.+?)\s*\(\d{5}\)/),
    postcode: place?.[2] ?? first(title, /\((\d{5})\)/),
    published: dayIn(text, /Publié le/),
  };
}

export function readSeloger(ref: AdRef, markdown: string, pageTitle: string | undefined): FoundAd | undefined {
  const text = repairMojibake(markdown);
  const ad = until(text, /^## (Prix dans la région|Quartier)\s*$/m);
  const title = pageTitle ?? "";
  const strip = /(\d+)\s*pièces?\s*•\s*(?:(\d+)\s*chambres?\s*•\s*)?([\d.,]+)\s*m²(?:\s*•\s*(?:Étage\s*)?(RDC|\d+)(?=\s*\/))?/i.exec(ad);
  const priceEur = numberIn(ad, /Prix du bien\s+([\d\s  .]+?)\s*€/) ?? numberIn(ad, /^\s*(\d[\d   .]*)\s*€\s*$/m);
  if (!strip && !priceEur) return undefined;
  const place = /([^\n,]*?)(?:,\s*([^\n(]+?))?\s*\((\d{5})\)/.exec(ad);
  return {
    id: ref.id,
    url: ref.url,
    transaction: /\b(à louer|location)\b/i.test(title) ? Transaction.Rent : Transaction.Sale,
    type: typeOf(title),
    title: title || undefined,
    priceEur,
    areaM2: frenchNumber(strip?.[3]) ?? numberIn(title, /([\d.,]+)\s*m²/),
    rooms: frenchNumber(strip?.[1]),
    bedrooms: frenchNumber(strip?.[2]),
    floor: strip?.[4] === undefined ? undefined : /rdc/i.test(strip[4]) ? 0 : Number(strip[4]),
    constructionYear: numberIn(ad, /Année de construction\s*(1[6-9]\d{2}|20\d{2})/) ?? yearIn(ad),
    energyClass: letterIn(ad, /\(DPE\)\s+([A-G])\b/),
    emissionsClass: letterIn(ad, /\(GES\)\s+([A-G])\b/),
    feesEurYear: numberIn(ad, /Charges de copropriété\s+([\d\s.,  ]+?)\s*€/),
    ...amenities(ad),
    city: (place?.[2] ?? place?.[1])?.replace(/\s\d+(er|e|è|ème|eme)\s+arrondissement$/i, "").replace(/!\[.*\]\(.*\)/, "").trim() || undefined,
    postcode: place?.[3],
  };
}
