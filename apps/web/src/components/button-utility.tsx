/** An icon-only button that says what it does. */

import type { FC } from "react";
import { Button } from "@/components/base/buttons/button";

export const ButtonUtility = ({ icon, label, onClick, isDisabled }: { icon: FC<{ className?: string }>; label: string; onClick: () => void; isDisabled?: boolean }) => (
  <Button size="sm" color="tertiary" iconLeading={icon} aria-label={label} onPress={onClick} {...(isDisabled ? { isDisabled } : {})} />
);
