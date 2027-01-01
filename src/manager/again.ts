/** Asks for the passkey once more, right before a yes that changes the live site. Loaded only then. */
import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "better-auth/client";

const client = createAuthClient({ plugins: [passkeyClient()] });

export async function showPasskey(): Promise<boolean> {
  const { error } = await client.signIn.passkey();
  return !error;
}
