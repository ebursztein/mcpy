/** Light or dark, as the system is. The charts read the theme when drawn, so they redraw when it changes. */

import { useEffect, useState } from "react";

const DARK = "(prefers-color-scheme: dark)";

export function applyTheme(): void {
  document.documentElement.classList.toggle("dark-mode", window.matchMedia(DARK).matches);
}

export function useTheme(): "light" | "dark" {
  const [dark, setDark] = useState(() => window.matchMedia(DARK).matches);
  useEffect(() => {
    const media = window.matchMedia(DARK);
    const change = () => {
      applyTheme();
      setDark(media.matches);
    };
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return dark ? "dark" : "light";
}
