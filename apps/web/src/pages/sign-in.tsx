/** Signing in: for the site, or for the MCP app that sent the person here. */

import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/base/buttons/button";
import { PROVIDERS } from "../components/provider-marks";
import { Brand } from "../components/shell";
import { Center, Failed, Loading } from "../components/states";
import { api, auth } from "../lib/api";

export function SignInPage({ signedInAs }: { signedInAs?: string }) {
  const config = useQuery({ queryKey: ["config"], queryFn: api.config });
  const search = new URLSearchParams(window.location.search);
  const oauthQuery = search.has("client_id") && search.has("sig") ? window.location.search.slice(1) : undefined;
  const failed = search.get("error");
  const start = useMutation({
    mutationFn: (provider: string) => auth.start(provider, window.location.pathname === "/sign-in" ? "/" : window.location.pathname, oauthQuery),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  return (
    <Center>
      <div className="flex w-full max-w-sm flex-col gap-6 rounded-2xl bg-primary p-8 shadow-lg ring-1 ring-secondary">
        <Brand />
        <div>
          <h1 className="text-display-xs font-semibold text-primary">Sign in</h1>
          <p className="mt-1 text-sm text-tertiary">
            {oauthQuery ? "An app wants to use your Omni Toolkit tools. Sign in to choose whether it may." : "Web, shopping, paper, crypto and stock tools for your AI agents. See what they used and what it cost."}
          </p>
          {signedInAs && <p className="mt-1 text-sm text-tertiary">You are signed in as {signedInAs}; the app asked you to sign in again.</p>}
        </div>
        {failed && <p role="alert" className="text-sm text-error-primary">Sign-in did not complete ({failed.replace(/_/g, " ")}).</p>}
        {config.isPending && <Loading />}
        {config.error && <Failed error={config.error} />}
        <div className="flex flex-col gap-3">
          {(config.data?.providers ?? []).map((id) => {
            const provider = PROVIDERS[id];
            return (
              <Button key={id} size="lg" color="secondary" className="w-full" iconLeading={provider?.mark} isDisabled={start.isPending} onPress={() => start.mutate(id)}>
                Continue with {provider?.label ?? id}
              </Button>
            );
          })}
          {config.data?.providers.length === 0 && <p className="text-sm text-tertiary">No sign-in is set up on this server yet.</p>}
        </div>
        {start.error && <Failed error={start.error} />}
      </div>
    </Center>
  );
}
