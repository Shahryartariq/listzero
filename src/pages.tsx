/**
 * The front page and "How it works" as HTML text, made once per build by scripts/pages.mjs, so they can
 * be read before (or without) any script. Not part of the app's own download.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router";
import { publicConfig, readConfig } from "../server/env";
import { About, Screens } from "./App";
import { assumeAccounts } from "./account/config";
import { StoreProvider } from "./state/StoreProvider";

/** What this build's server will answer to /api/config: the text says only what is true for this copy. */
export const accountsFrom = (env: Record<string, string | undefined>) => publicConfig(readConfig(env).config);

export async function renderPage(path: string, accounts: ReturnType<typeof accountsFrom>): Promise<string> {
  assumeAccounts(accounts);
  await About.preload();
  return renderToStaticMarkup(
    <StoreProvider>
      <StaticRouter location={path}>
        <Screens />
      </StaticRouter>
    </StoreProvider>,
  );
}
