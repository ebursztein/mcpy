// Regression: the usage log stored the URLs callers fetched whole, so the API
// keys other services take in the URL (antpool, etherscan, getblock) were
// readable by any admin. New rows are redacted; old ones are scrubbed once.
import { McpyError, ErrorCode, Operation } from "mcpy";
import { describe, expect, it } from "vitest";
import { insertRows, migrate, readLog } from "../../src/usage/log.js";
import { rowsFor } from "../../src/usage/recorder.js";
import { memorySql } from "../unit/harness.js";

const ctx = { client: "deepmine", callId: "c1", started: Date.parse("2026-12-07T10:00:00Z") };
const ANTPOOL = "https://v3.antpool.com/api/userWorkerList?coinType=BTC&accessKey=s3cretkey&pageNum=1";

describe("usage log secrets", () => {
  it("blanks a key in a fetched URL, an error's text and the args", () => {
    const [ok] = rowsFor(Operation.Fetch, { url: ANTPOOL, method: "https://x.example/?token=s3cretkey" }, { result: { meta: {} }, costUsd: 0 }, ctx);
    expect(ok!.query).toBe("https://v3.antpool.com/api/userWorkerList?coinType=BTC&accessKey=REDACTED&pageNum=1");
    const [failed] = rowsFor(Operation.Fetch, { url: ANTPOOL }, { error: new McpyError(ErrorCode.UpstreamFailed, `upstream failed: ${ANTPOOL}`), costUsd: 0 }, ctx);
    expect(JSON.stringify([ok, failed])).not.toContain("s3cretkey");
  });

  it("scrubs rows stored before, once", () => {
    const sql = memorySql();
    migrate(sql);
    const [row] = rowsFor(Operation.Fetch, { url: "https://example.com/" }, { result: { meta: {} }, costUsd: 0 }, ctx);
    insertRows(sql, [row!], ctx.started);
    sql.exec("UPDATE calls SET query = ?, error_detail = ?", ANTPOOL, `failed ${ANTPOOL}`);
    sql.exec("DELETE FROM fixes"); // a log from before the fix
    migrate(sql);
    const [stored] = readLog(sql, "deepmine", { days: 1, limit: 10 } as never, ctx.started, true).calls;
    expect(stored!.query).toContain("accessKey=REDACTED");
    expect(JSON.stringify(stored)).not.toContain("s3cretkey");
    sql.exec("UPDATE calls SET query = ?", ANTPOOL);
    migrate(sql); // already applied: a later cold start does not rescan the table
    expect(readLog(sql, "deepmine", { days: 1, limit: 10 } as never, ctx.started, true).calls[0]!.query).toBe(ANTPOOL);
  });
});
