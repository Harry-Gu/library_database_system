import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(root, "dist");
mkdirSync(out, { recursive: true });
const assets = [
  ["node_modules/@electric-sql/pglite/dist/pglite.wasm", "pglite.wasm"],
  ["node_modules/@electric-sql/pglite/dist/initdb.wasm", "initdb.wasm"],
  ["node_modules/@electric-sql/pglite/dist/pglite.data", "pglite.data"],
  ["node_modules/@electric-sql/pglite/dist/btree_gist.tar.gz", "btree_gist.tar.gz"],
  ["node_modules/@electric-sql/pglite/dist/pgcrypto.tar.gz", "pgcrypto.tar.gz"],
  ["node_modules/@electric-sql/pglite-postgis/dist/postgis.tar.gz", "postgis.tar.gz"],
];
for (const [from, to] of assets) copyFileSync(resolve(root, from), resolve(out, to));
console.log(`Copied ${assets.length} PostgreSQL/PostGIS runtime assets.`);
