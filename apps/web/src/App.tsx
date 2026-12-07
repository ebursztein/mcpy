import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { Button } from "@/components/base/buttons/button";
import { Shell } from "./components/shell";
import { Center, Loading } from "./components/states";
import { api, ApiError, auth } from "./lib/api";
import { usePath } from "./lib/router";
import { AdminPage } from "./pages/admin";
import { ConsentPage } from "./pages/consent";
import { KeysPage } from "./pages/keys";
import { WaitingPage } from "./pages/waiting";
import { SignInPage } from "./pages/sign-in";

// The charts are most of the code: only the analytics page loads them.
const analytics = () => import("./pages/analytics");
const AnalyticsPage = lazy(analytics);
// On its own page, its code loads while we find out who is signed in.
if (window.location.pathname === "/") void analytics();

export function App() {
  const path = usePath();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me, refetchInterval: 60_000 });

  if (me.isPending) return <Center><Loading /></Center>;
  if (me.error) {
    if (me.error instanceof ApiError && me.error.status === 401) return <SignInPage />;
    const blocked = me.error instanceof ApiError && me.error.status === 403;
    return (
      <Center>
        <p className="text-md text-secondary">{blocked ? "This account is blocked." : `The site could not load: ${me.error.message}`}</p>
        {blocked ? (
          <Button color="secondary" onClick={() => void auth.signOut().then(() => window.location.assign("/"))}>Sign out</Button>
        ) : (
          <Button color="secondary" onClick={() => void me.refetch()}>Try again</Button>
        )}
      </Center>
    );
  }
  if (!me.data.approved) return <WaitingPage me={me.data} onCheck={() => void me.refetch()} />;
  if (path === "/consent") return <ConsentPage me={me.data} />;
  // Signed in already, sent here by an MCP app: go on with its request.
  if (path === "/sign-in" && new URLSearchParams(window.location.search).has("client_id")) return <SignInPage signedInAs={me.data.email} />;

  return (
    <Shell me={me.data} path={path}>
      {path === "/keys" ? (
        <KeysPage me={me.data} />
      ) : path === "/admin" && me.data.role === "admin" ? (
        <AdminPage me={me.data} />
      ) : (
        <Suspense fallback={<Loading />}>
          <AnalyticsPage me={me.data} />
        </Suspense>
      )}
    </Shell>
  );
}
