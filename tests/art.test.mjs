import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const media = fs.readFileSync("module/bleach/media.mjs", "utf8");
const items = fs.readdirSync("packs-src").flatMap(p => fs.readdirSync(`packs-src/${p}`).map(f => JSON.parse(fs.readFileSync(`packs-src/${p}/${f}`, "utf8"))));

test("every weapon icon of the compendiums is known as a default picture", () => {
  for ( const i of items.filter(i => i.type === "weapon") ) assert.ok(media.includes(`"${i.img}"`), i.name);
});

test("no compendium item uses a placeholder anymore", () => {
  assert.deepEqual(items.filter(i => i.img?.includes("/assets/icons/")).map(i => i.name), []);
});
