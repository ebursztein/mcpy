/** A value to copy: shown whole, one click to the clipboard. */

import { Check, Copy01 } from "@untitledui/icons";
import { useState } from "react";
import { Button } from "@/components/base/buttons/button";

export function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 2_000);
  };
  return (
    <div>
      <p className="mb-1.5 text-sm font-medium text-secondary">{label}</p>
      <div className="flex items-center gap-2 rounded-lg bg-secondary p-1.5 pl-3 ring-1 ring-secondary">
        <code className="min-w-0 flex-1 font-mono text-sm break-all text-primary">{value}</code>
        <Button size="sm" color="secondary" iconLeading={copied ? Check : Copy01} aria-label={`Copy ${label}`} onPress={() => void copy()}>
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}
