import { existsSync, readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** Local development signs in with the throwaway key from apps/api/scripts/dev-setup.mjs. */
const file = new URL("../api/.wrangler/dev-jwt.json", import.meta.url);
const who = process.env.DEV_USER ?? "admin";
const jwt = existsSync(file) ? JSON.parse(readFileSync(file, "utf8"))[who] : undefined;

export default defineConfig({
  base: "/admin/",
  plugins: [react()],
  publicDir: "public",
  build: { outDir: "dist/admin", emptyOutDir: true },
  server: { proxy: { "/v1": "http://localhost:8787", "/admin/api": { target: "http://localhost:8787", headers: jwt ? { "cf-access-jwt-assertion": jwt } : {} } } },
});
