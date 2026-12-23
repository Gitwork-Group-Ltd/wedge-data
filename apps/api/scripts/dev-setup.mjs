/**
 * Local development only. Creates a throwaway signing key that stands in for Cloudflare
 * Access, writes .dev.vars (gitignored) and dev sign-in tokens to .wrangler/dev-jwt.json.
 * The Worker refuses this key override when ENVIRONMENT is production.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const team = "local-dev.cloudflareaccess.com";
const aud = "local-dev-aud";
const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: "local", alg: "RS256", use: "sig" };
const sign = (email) =>
  new SignJWT({ email }).setProtectedHeader({ alg: "RS256", kid: "local" }).setIssuedAt().setIssuer(`https://${team}`).setAudience(aud).setExpirationTime("7d").sign(privateKey);

mkdirSync(".wrangler", { recursive: true });
writeFileSync(".dev.vars", [
  "ENVIRONMENT=development",
  `ACCESS_TEAM_DOMAIN=${team}`,
  `ACCESS_AUD=${aud}`,
  "BOOTSTRAP_ADMIN_EMAIL=admin@example.test",
  `ACCESS_JWKS_OVERRIDE='${JSON.stringify({ keys: [jwk] })}'`,
  "",
].join("\n"), { mode: 0o600 });
const jwts = {};
for (const who of ["admin", "reviewer", "viewer", "stranger"]) jwts[who] = await sign(`${who}@example.test`);
writeFileSync(".wrangler/dev-jwt.json", JSON.stringify(jwts), { mode: 0o600 });
console.log("Wrote .dev.vars and .wrangler/dev-jwt.json (both gitignored).");
