/* Build the LevelDB compendiums from packs-src. Needs: npm install */
import fs from "node:fs";
import path from "node:path";
import { compilePack } from "@foundryvtt/foundryvtt-cli";

const ROOT = path.resolve(import.meta.dirname, "..");
const system = JSON.parse(fs.readFileSync(path.join(ROOT, "system.json"), "utf8"));
for ( const pack of system.packs ) {
  const target = path.join(ROOT, pack.path);
  fs.rmSync(target, { recursive: true, force: true });
  await compilePack(path.join(ROOT, "packs-src", pack.name), target, { log: false });
  for ( const f of ["LOCK", "LOG", "LOG.old"] ) fs.rmSync(path.join(target, f), { force: true });
  console.log(`${pack.name}: ${fs.readdirSync(path.join(ROOT, "packs-src", pack.name)).length} documents`);
}
