/**
 * Downloads Clash Display from Fontshare, its official home, into public/fonts (gitignored).
 * The file stays out of this public repo because we haven't confirmed its licence allows sharing it.
 * Without it the app still works, in the fallback font.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const URL_600 = "https://cdn.fontshare.com/wf/FPDAZ2S6SW4QMSRIIKNNGTPM6VIXYMKO/5HNPQ453FRLIQWV2FNOBUU3FKTDZQVSG/Z3MGHFHX6DCTLQ55LJYRJ5MDCZPMFZU6.woff2";
const SHA256 = "e748ea11c49f39ae2375dce4fbda8dc971c5ca8b64ac8a838b5daba96f61a10a";
const dir = fileURLToPath(new URL("../public/fonts/", import.meta.url));
const file = `${dir}clash-display-600.woff2`;
const hash = (b) => createHash("sha256").update(b).digest("hex");

if (existsSync(file) && hash(readFileSync(file)) === SHA256) {
  console.log("Clash Display is already here.");
} else {
  const res = await fetch(URL_600);
  if (!res.ok) throw new Error(`Fontshare answered ${res.status}`);
  const body = Buffer.from(await res.arrayBuffer());
  if (hash(body) !== SHA256) throw new Error("The font file has changed. Check it, then update SHA256.");
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, body);
  console.log("Saved Clash Display to public/fonts.");
}
