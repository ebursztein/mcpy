/** How each section of an answer was covered: what failed and what was missing, said once each. */

import { ErrorCode } from "../../enums.js";
import { McpyError } from "../../errors.js";
import { SectionStatus, type Coverage, type Section } from "../../schemas-realestate.js";

export class CoverageNotes {
  private readonly failed = new Map<Section, Set<string>>();
  private readonly missing = new Map<Section, Set<string>>();
  private readonly thin = new Map<Section, Set<string>>();

  /** A source of this section did not answer. */
  fail(section: Section, reason: string): void {
    add(this.failed, section, reason);
  }

  /** This section could not be asked in full: an input to pass, a place the sources do not cover. */
  lack(section: Section, reason: string): void {
    add(this.missing, section, reason);
  }

  /** The sources answered, with too little to say more. */
  found(section: Section, reason: string): void {
    add(this.thin, section, reason);
  }

  /** Run one source's part; a failure is noted and answers undefined. Programming errors are not failures. */
  async attempt<T>(section: Section, what: string, part: () => Promise<T>): Promise<T | undefined> {
    try {
      return await part();
    } catch (err) {
      if (!(err instanceof McpyError)) throw err;
      this.fail(section, `${what}: ${err.code === ErrorCode.NoProviders ? "not configured" : err.code === ErrorCode.Timeout ? "timed out" : "did not answer"}`);
      return undefined;
    }
  }

  of(section: Section, answered: boolean): Coverage {
    const unasked = [...(this.failed.get(section) ?? []), ...(this.missing.get(section) ?? [])];
    const reasons = [...unasked, ...(this.thin.get(section) ?? [])];
    const status = answered ? (reasons.length ? SectionStatus.Partial : SectionStatus.Ok) : unasked.length ? SectionStatus.Unavailable : SectionStatus.Empty;
    return { section, status, ...(reasons.length ? { reasons } : {}) };
  }
}

function add(map: Map<Section, Set<string>>, section: Section, reason: string): void {
  map.set(section, (map.get(section) ?? new Set()).add(reason));
}
