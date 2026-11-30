import { readFile, writeFile } from "node:fs/promises";

const input = process.argv[2];
const url = new URL(input);
if (url.protocol !== "https:" || url.origin !== input) {
  throw new Error("Usa el origen HTTPS exacto de EVA, sin barra final.");
}
const folder = new URL("../integrations/netsuite-browser/", import.meta.url);
const manifestFile = new URL("manifest.json", folder);
const manifest = JSON.parse(await readFile(manifestFile, "utf8"));
manifest.externally_connectable.matches = ["http://localhost/*", "http://127.0.0.1/*", `${url.origin}/*`];
await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
await writeFile(new URL("eva-origin.mjs", folder), `export const EVA_ORIGIN = ${JSON.stringify(url.origin)};\n`);
console.log(`Extensión configurada para ${url.origin}. Recárgala en Chrome o Edge.`);
