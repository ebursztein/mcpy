import { useEffect, useState } from "react";

const DELAY_MS = 300;

/** `value`, trimmed, once it has stopped changing. */
export function useSettled(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value.trim()), DELAY_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}
