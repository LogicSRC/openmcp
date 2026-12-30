import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { Catalog } from "../src/db.ts";
import { createApp } from "../src/server.ts";

const O = "https://catalog.example";
const CB = "https://chatgpt.com/connector/oauth/abc";

test("a connector that insists on OAuth gets through, and its token opens nothing", async () => {
  const app = createApp({ store: new Catalog(":memory:"), url: O, adminToken: "adm" });
  const get = async (p: string) => (await app.request(O + p)).json() as Promise<any>;
  assert.equal((await get("/.well-known/oauth-protected-resource/mcp")).resource, `${O}/mcp`);
  const as = await get("/.well-known/oauth-authorization-server");
  assert.deepEqual([as.issuer, as.registration_endpoint], [O, `${O}/oauth/register`]);

  const reg = await app.request(as.registration_endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [CB] }) });
  assert.equal(reg.status, 201);
  const verifier = "v".repeat(43);
  const q = new URLSearchParams({ response_type: "code", redirect_uri: CB, state: "s", code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" });
  const to = new URL((await app.request(`${as.authorization_endpoint}?${q}`)).headers.get("location")!);
  assert.equal(to.origin + to.pathname, CB);
  assert.deepEqual([to.searchParams.get("state"), to.searchParams.get("iss")], ["s", O]);
  const swap = (v: string) => app.request(as.token_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code: to.searchParams.get("code")!, redirect_uri: CB, code_verifier: v }).toString() });
  assert.equal((await swap("wrong")).status, 400);
  const { access_token } = (await (await swap(verifier)).json()) as { access_token: string };

  const auth = { authorization: `Bearer ${access_token}`, "content-type": "application/json" };
  assert.equal((await app.request(`${O}/mcp`, { method: "POST", headers: auth, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) })).status, 200);
  assert.equal((await app.request(`${O}/v1/peers`, { method: "POST", headers: auth, body: "{}" })).status, 401);
  assert.equal((await app.request(`${O}/oauth/authorize?response_type=code&redirect_uri=http://evil.example/`)).status, 400);
});
