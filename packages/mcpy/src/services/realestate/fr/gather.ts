/** Everything the sources know about one located home, asked as early as each question can be. */

import { ErrorCode, PageFormat, UserAgentProfile } from "../../../enums.js";
import { McpyError } from "../../../errors.js";
import type { CallScope, Engine } from "../../../engine/engine.js";
import type { FoundAd, FoundCapRow, FoundCapTown, FoundSale, Point, RentSegment } from "../../../providers/realestate-fr-types.js";
import { Section } from "../../../schemas-realestate.js";
import { FrHomeType, PlacePrecision, Transaction, type FrPropertyQuery } from "../../../schemas-realestate-fr.js";
import type { CoverageNotes } from "../coverage.js";
import { Portal, readPap, readSeloger, recognizeAd, type AdRef } from "./ad-pages.js";
import { Parts, pointId, type FrSources } from "./parts.js";
import { departmentOf, type Located } from "./place.js";
import { zoneAt } from "./rent-cap.js";

/** How far sales are gathered from: houses sell further apart. */
const RADIUS_M = { [FrHomeType.Apartment]: 600, [FrHomeType.House]: 1_500 } as const;
/** A dense city has dozens of sections in reach: the nearest ones are enough, and each may weigh megabytes. */
const MAX_SECTIONS = 8;
const SECTIONS_AT_ONCE = 2;
/** Sales beyond this would not change an estimate drawn from the nearest. */
const ENOUGH_SALES = 600;
/** Sections searched together when the type is not known yet. */
const UNKNOWN_TYPE_RADIUS_M = RADIUS_M[FrHomeType.Apartment];
const AD_MAX_AGE_SECONDS = 3_600;
/** Ads are asked for within this share of the home's area, then filtered closer. */
const AD_AREA_BAND = 0.3;

/** DVF does not cover Alsace-Moselle (its own land register) nor Mayotte. */
export const NO_SALES_DEPARTMENTS: ReadonlySet<string> = new Set(["57", "67", "68", "976"]);

/** The ad a caller pasted. An unreadable page is an error: the caller asked about it. */
export async function readAd(engine: Engine, scope: CallScope, s: FrSources, input: FrPropertyQuery): Promise<FoundAd | undefined> {
  if (!input.url) return undefined;
  const ref = recognizeAd(input.url);
  if (!ref) throw new McpyError(ErrorCode.InvalidInput, "invalid input", ["url: not a listing page this tool reads (one ad on bienici.com, pap.fr or seloger.com); pass the address and what you know of the home instead"]);
  const ad = ref.portal === Portal.Bienici ? await s.ask(Parts.ad, "ad", ref.id, (p, call) => p.ad!(ref.id, call)) : await readAdPage(engine, scope, s, ref, input.max_age);
  if (!ad) throw new McpyError(ErrorCode.NotFound, "this listing is no longer published, or its page could not be read; pass the address instead");
  return ad;
}

async function readAdPage(engine: Engine, scope: CallScope, s: FrSources, ref: AdRef, maxAge: number): Promise<FoundAd | undefined> {
  const request = { url: ref.url, format: PageFormat.Markdown, userAgent: UserAgentProfile.Default };
  const served = await engine.page(request, scope, Math.min(maxAge, AD_MAX_AGE_SECONDS));
  s.note("ad", served);
  const { content, title, status } = served.value;
  if (status === 404 || status === 410) return undefined;
  return ref.portal === Portal.Pap ? readPap(ref, content) : readSeloger(ref, content, title);
}

export interface Around {
  sales: FoundSale[];
  /** Sections asked and answered: none answered means sales are unknown, not absent. */
  answered: number;
}

export async function salesAround(s: FrSources, notes: CoverageNotes, at: Located, type: FrHomeType | undefined): Promise<Around> {
  const department = departmentOf(at.found.citycode);
  if (NO_SALES_DEPARTMENTS.has(department)) {
    for (const section of [Section.Value, Section.History]) notes.lack(section, `recorded sales are not published for département ${department}`);
    return { sales: [], answered: 0 };
  }
  if (at.precision === PlacePrecision.Town) {
    for (const section of [Section.Value, Section.History]) notes.lack(section, "only the town is known: pass the address to compare with sales nearby");
    return { sales: [], answered: 0 };
  }
  const radius = type ? RADIUS_M[type] : UNKNOWN_TYPE_RADIUS_M;
  const sections = await notes.attempt(Section.Value, "land register sections", () => s.ask(Parts.sections, "sectionsNear", `${pointId(at.point)}:${radius}`, (p, call) => p.sectionsNear!(at.point, radius, call)));
  const found: (FoundSale[] | undefined)[] = [];
  // Nearest first, a few at a time: a section's text is in memory while it is read.
  for (let i = 0; i < Math.min(sections?.length ?? 0, MAX_SECTIONS) && found.flat().length < ENOUGH_SALES; i += SECTIONS_AT_ONCE) {
    const batch = sections!.slice(i, i + SECTIONS_AT_ONCE).map((section) =>
      notes.attempt(Section.Value, "recorded sales of a nearby section", () => s.ask(Parts.sales, "sales", `${section.citycode}:${section.code}`, (p, call) => p.sales!(section, call))),
    );
    found.push(...(await Promise.all(batch)));
  }
  const answered = found.filter((f): f is FoundSale[] => f !== undefined);
  // Past sales come from the same answers: a section that failed may hold them.
  if (!sections || answered.length < found.length) notes.fail(Section.History, "recorded sales nearby: did not all answer");
  return { sales: [...new Map(answered.flat().map((sale) => [sale.id, sale])).values()], answered: answered.length };
}

export async function pricesAround(s: FrSources, notes: CoverageNotes, citycode: string) {
  const department = departmentOf(citycode);
  if (NO_SALES_DEPARTMENTS.has(department)) return [];
  const series = (level: "commune" | "departement", code: string) =>
    notes.attempt(Section.Value, `price series of the ${level}`, () => s.ask(Parts.prices, "prices", `${level}:${code}`, (p, call) => p.prices!({ level, code }, call)));
  return Promise.all([series("commune", citycode), series("departement", department)]);
}

export function adsAround(s: FrSources, notes: CoverageNotes, at: Located, transaction: Transaction, type: FrHomeType, areaM2: number | undefined) {
  const search = {
    postcode: at.found.postcode,
    citycode: at.found.citycode,
    transaction,
    type,
    // Rounded, so homes of about one size share an entry.
    ...(areaM2 ? { minAreaM2: Math.floor((areaM2 * (1 - AD_AREA_BAND)) / 5) * 5, maxAreaM2: Math.ceil((areaM2 * (1 + AD_AREA_BAND)) / 5) * 5 } : {}),
  };
  const id = [search.citycode, transaction, type, search.minAreaM2 ?? "", search.maxAreaM2 ?? ""].join(":");
  return notes.attempt(transaction === Transaction.Rent ? Section.Rent : Section.Value, `current ${transaction} ads`, () => s.ask(Parts.ads, "ads", id, (p, call) => p.ads!(search, call)));
}

export function segmentOf(type: FrHomeType, rooms: number | undefined): RentSegment {
  if (type === FrHomeType.House) return "house";
  return rooms === undefined ? "apartment" : rooms <= 2 ? "apartment_1_2" : "apartment_3_plus";
}

export interface CapSources {
  town: FoundCapTown;
  zone?: string;
  rows: FoundCapRow[];
}

/** The order that covers this home today, where rents are controlled; undefined elsewhere. */
export async function capAround(s: FrSources, citycode: string, point: Point, precise: boolean, day: string): Promise<CapSources | undefined> {
  const town = await s.ask(Parts.capTown, "capTown", citycode, (p, call) => p.capTown!(citycode, call));
  if (!town) return undefined;
  const zone =
    town.zones.length === 1 ? town.zones[0] : precise ? zoneAt(point, await s.ask(Parts.capZones, "capZones", town.territory, (p, call) => p.capZones!(town.territory, call)), day) : undefined;
  if (zone === undefined) return { town, rows: [] };
  const query = { territory: town.territory, zone, day };
  return { town, zone, rows: await s.ask(Parts.capRows, "capRows", `${town.territory}:${zone}:${day}`, (p, call) => p.capRows!(query, call)) };
}
