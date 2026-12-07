/** An MCP app asks to use the person's tools. Its name is its own claim; where it sends them back is checked. */

import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/base/buttons/button";
import { Brand } from "../components/shell";
import { Center, Failed } from "../components/states";
import { auth, type Me } from "../lib/api";
import { usd } from "../lib/format";

export function ConsentPage({ me }: { me: Me }) {
  const oauthQuery = window.location.search.slice(1);
  const params = new URLSearchParams(oauthQuery);
  const clientId = params.get("client_id") ?? "";
  const redirect = URL.parse(params.get("redirect_uri") ?? "");
  const app = useQuery({ queryKey: ["app", clientId], queryFn: () => auth.app(clientId), enabled: clientId !== "" });
  const answer = useMutation({ mutationFn: (accept: boolean) => auth.consent(accept, oauthQuery), onSuccess: ({ url }) => window.location.assign(url) });
  if (!clientId || !params.has("sig")) return <Center><p className="text-md text-secondary">This link is not complete. Start again from the app.</p></Center>;
  const name = app.data?.client_name || "An app";
  const local = redirect && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(redirect.hostname);
  return (
    <Center>
      <div className="flex w-full max-w-md flex-col gap-5 rounded-2xl bg-primary p-8 shadow-lg ring-1 ring-secondary">
        <Brand />
        <div>
          <h1 className="text-display-xs font-semibold text-balance text-primary">Let {name} use your tools?</h1>
          <p className="mt-1 text-sm text-tertiary">Signed in as {me.email}</p>
        </div>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-secondary">
          <li>It can call every tool you have ({me.tools.length} of them) as you.</li>
          <li>What it spends counts against your {usd(me.budget.cap_usd)} a day.</li>
          <li>It does not get your name, email or keys.</li>
          <li>You can disconnect it any time under Keys and budget.</li>
        </ul>
        <div className="rounded-lg bg-secondary p-3 text-sm text-secondary ring-1 ring-secondary">
          You will be sent to <strong className="break-all text-primary">{local ? "an app on this computer" : (redirect?.host ?? redirect?.protocol ?? "an unknown address")}</strong>.
          {" "}The app chose its own name: allow it only if you started this and know that address.
        </div>
        {app.error && <Failed error={app.error} />}
        {answer.error && <Failed error={answer.error} />}
        <div className="flex gap-3">
          <Button size="lg" color="secondary" className="flex-1" isDisabled={answer.isPending} onPress={() => answer.mutate(false)}>Cancel</Button>
          <Button size="lg" className="flex-1" isDisabled={answer.isPending || !app.data} onPress={() => answer.mutate(true)}>Allow</Button>
        </div>
      </div>
    </Center>
  );
}
