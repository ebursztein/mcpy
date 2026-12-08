// Regression: callers fetch APIs that take their key in the URL (antpool's
// accessKey, etherscan's apikey, getblock's path token). The usage log stored
// those URLs whole, and the HTTP span carried getblock's path, so other
// services' credentials sat in the log and the traces. redactSecrets blanks them.
import { describe, expect, it } from "vitest";
import { LogLevel, redactSecrets, SpanName } from "mcpy";
import { Attr, MemorySink, Telemetry } from "mcpy/telemetry";
import { HttpClient } from "../../src/http/client.js";
import { responseAt, stubFetch } from "../helpers.js";

describe("redactSecrets", () => {
  it.each([
    ["https://v3.antpool.com/api/x?coinType=BTC&accessKey=abc123&pageNum=1", "https://v3.antpool.com/api/x?coinType=BTC&accessKey=REDACTED&pageNum=1"],
    ["https://api.etherscan.io/v2/api?module=account&apikey=K1", "https://api.etherscan.io/v2/api?module=account&apikey=REDACTED"],
    ["https://www.litecoinpool.org/api?api_key=K2", "https://www.litecoinpool.org/api?api_key=REDACTED"],
    ["https://api.pushover.net/1/receipts/r1.json?token=T1", "https://api.pushover.net/1/receipts/r1.json?token=REDACTED"],
    ["https://s3.example/o?X-Amz-Credential=c&X-Amz-Signature=s", "https://s3.example/o?X-Amz-Credential=REDACTED&X-Amz-Signature=REDACTED"],
    ["https://shared.eu-central-1.getblock.io/0123456789abcdef0123456789abcdef/", "https://shared.eu-central-1.getblock.io/REDACTED/"],
    ["https://mainnet.infura.io/v3/projectid", "https://mainnet.infura.io/v3/REDACTED"],
    ["https://user:pass@example.com/a", "https://example.com/a"],
    ["https://example.com/cb#access_token=t&state=1", "https://example.com/cb#access_token=REDACTED&state=1"],
  ])("blanks the credential in %s", (url, redacted) => {
    expect(redactSecrets(url)).toBe(redacted);
  });

  it("leaves a URL with nothing to hide exactly as written, and text that is not a URL alone", () => {
    for (const s of ["https://mempool.space/api/address/bc1qxyz?limit=5&q=a+b%20c", "charizard psa 10", "api_key=1 but no url"]) expect(redactSecrets(s)).toBe(s);
  });

  it("redacts every URL inside a longer text, such as an error message", () => {
    expect(redactSecrets("GET https://a.example/x?token=1 failed | retry https://b.example/?key=2")).toBe(
      "GET https://a.example/x?token=REDACTED failed | retry https://b.example/?key=REDACTED",
    );
  });
});

describe("HTTP spans", () => {
  it("never carry a path token", async () => {
    const sink = new MemorySink();
    const { fetch } = stubFetch((url) => responseAt(url, "{}", { status: 200 }));
    const ctx = { signal: new AbortController().signal, deadlineAt: Date.now() + 10_000, maxBytes: 1_000_000, telemetry: new Telemetry([sink], {}, LogLevel.Debug) };
    await new HttpClient({ fetch, retry: { retries: 0, baseDelayMs: 1, maxDelayMs: 1 } }).send({ url: "https://go.getblock.io/secret-token/" }, ctx);
    const span = sink.spans.find((s) => s.name === SpanName.HttpClient)!;
    expect(span.attributes[Attr.UrlPath]).toBe("/REDACTED/");
  });
});
