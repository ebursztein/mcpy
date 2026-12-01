/** Signed in, and not let in yet. */

import { Clock } from "@untitledui/icons";
import { Button } from "@/components/base/buttons/button";
import { Brand } from "../components/shell";
import { Center } from "../components/states";
import { auth, type Me } from "../lib/api";

export function WaitingPage({ me, onCheck }: { me: Me; onCheck: () => void }) {
  return (
    <Center>
      <div className="flex w-full max-w-md flex-col gap-5 rounded-2xl bg-primary p-8 shadow-lg ring-1 ring-secondary">
        <Brand />
        <div>
          <h1 className="flex items-center gap-2 text-display-xs font-semibold text-primary">
            <Clock aria-hidden className="size-6 text-fg-warning-primary" />
            Not approved yet
          </h1>
          <p className="mt-2 text-sm text-secondary">
            You are signed in, and we have been told you are here. Nothing works until your account is approved.{" "}
            {me.emails ? <>We will let you know by email at <span className="break-all font-medium text-primary">{me.email}</span>.</> : "Come back to this page to see when it is."}
          </p>
          <p className="mt-2 text-sm text-tertiary">If you came here from Claude or ChatGPT, connect it again once you are approved.</p>
        </div>
        <div className="flex gap-3">
          <Button size="lg" color="secondary" className="flex-1" onPress={() => void auth.signOut().then(() => window.location.assign("/"))}>Sign out</Button>
          <Button size="lg" className="flex-1" onPress={onCheck}>Check again</Button>
        </div>
      </div>
    </Center>
  );
}
