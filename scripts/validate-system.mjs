import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const ROOT = path.resolve(import.meta.dirname, "..");
const SYSTEM_ID = "blades-and-souls";
const failures = [];

function read(relative) {
  return fs.readFileSync(path.join(ROOT, relative), "utf8");
}

function walk(dir) {
  const out = [];
  for ( const entry of fs.readdirSync(dir, { withFileTypes: true }) ) {
    if ( ["node_modules", ".git"].includes(entry.name) ) continue;
    const full = path.join(dir, entry.name);
    if ( entry.isDirectory() ) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const system = JSON.parse(read("system.json"));
const pkg = JSON.parse(read("package.json"));
const lock = JSON.parse(read("package-lock.json"));

if ( system.id !== SYSTEM_ID ) failures.push(`system.json id is ${system.id}, expected ${SYSTEM_ID}`);
if ( system.version !== pkg.version ) {
  failures.push(`Version mismatch: system.json=${system.version}, package.json=${pkg.version}`);
}
if ( pkg.version !== lock.version || pkg.version !== lock.packages?.[""]?.version ) {
  failures.push(`Version mismatch in package-lock.json (expected ${pkg.version})`);
}
if ( !system.esmodules?.includes(`${SYSTEM_ID}.mjs`) ) {
  failures.push(`system.json must load ${SYSTEM_ID}.mjs`);
}
if ( !system.styles?.includes(`${SYSTEM_ID}.css`) ) {
  failures.push(`system.json must load ${SYSTEM_ID}.css from the system root`);
}

// Items and compendiums
for ( const type of ["technique", "subrace"] ) {
  if ( !(type in (system.documentTypes?.Item ?? {})) ) failures.push(`Missing Item document type in system.json: ${type}`);
}
// Pictures that Foundry itself ships with
const coreIcons = new Set(fs.readFileSync(path.join(ROOT, "scripts", "core-icons.txt"), "utf8").split("\n"));
let compendiumDocuments = 0;
let compendiumReferences = 0;
const compendiumIds = new Map();
const sources = [];
for ( const pack of system.packs ?? [] ) {
  if ( !fs.existsSync(path.join(ROOT, pack.path, "CURRENT")) ) failures.push(`Compendium is not built: ${pack.path}`);
  const dir = path.join(ROOT, "packs-src", pack.name);
  const ids = new Set();
  for ( const file of fs.readdirSync(dir) ) {
    const text = fs.readFileSync(path.join(dir, file), "utf8");
    const doc = JSON.parse(text);
    if ( doc._key.startsWith("!folders!") ) continue;
    if ( !/^[a-z0-9]{16}$/.test(doc._id) || ids.has(doc._id) ) failures.push(`Bad or duplicate _id in ${pack.name}/${file}`);
    if ( !(doc.type in system.documentTypes.Item) ) failures.push(`Undeclared Item type ${doc.type} in ${pack.name}/${file}`);
    ids.add(doc._id);
    compendiumDocuments++;
    sources.push([`${pack.name}/${file}`, text]);
    const own = doc.img.match(/^systems\/blades-and-souls\/(.*)$/)?.[1];
    if ( doc.img.startsWith("icons/") ? !coreIcons.has(doc.img) : (!own || !fs.existsSync(path.join(ROOT, own))) ) failures.push(`Missing image in ${pack.name}/${file}: ${doc.img}`);
  }
  compendiumIds.set(pack.name, ids);
}
for ( const [file, text] of sources ) {
  for ( const [link, target, id] of text.matchAll(/Compendium\.blades-and-souls\.([\w-]+)\.Item\.([A-Za-z0-9]+)/g) ) {
    compendiumReferences++;
    if ( !compendiumIds.get(target)?.has(id) ) failures.push(`Broken compendium UUID in ${file}: ${link}`);
  }
}

// Handlebars partials: Foundry only knows the names from preloadHandlebarsTemplates and the "templates" of a sheet part
const utilsText = read("module/utils.mjs");
const preload = utilsText.slice(utilsText.indexOf("function preloadHandlebarsTemplates"), utilsText.indexOf("const paths = {};"));
const partialNames = new Set();
for ( const [, file] of preload.matchAll(/"(systems\/blades-and-souls\/[^"]+\.hbs)"/g) ) {
  if ( !fs.existsSync(path.join(ROOT, file.replace(`systems/${SYSTEM_ID}/`, ""))) ) failures.push(`Missing preloaded partial: ${file}`);
  const name = `dnd5e.${path.basename(file, ".hbs")}`;
  if ( partialNames.has(name) ) failures.push(`Two preloaded partials share the name ${name}`);
  partialNames.add(name);
  partialNames.add(file.replace(".hbs", ".html"));
}
const moduleText = walk(path.join(ROOT, "module")).filter(f => f.endsWith(".mjs")).map(f => fs.readFileSync(f, "utf8")).join("\n");
for ( const [, file] of moduleText.replace(preload, "").matchAll(/"(systems\/blades-and-souls\/[^"{]+\.hbs)"/g) ) {
  if ( !fs.existsSync(path.join(ROOT, file.replace(`systems/${SYSTEM_ID}/`, ""))) ) failures.push(`Missing template: ${file}`);
  partialNames.add(file);
}
for ( const file of walk(path.join(ROOT, "templates")).filter(f => f.endsWith(".hbs")) ) {
  const text = fs.readFileSync(file, "utf8");
  const inline = new Set([...text.matchAll(/\{\{#\*inline\s+["']([^"']+)["']/g)].map(m => m[1]));
  for ( const [, name] of text.matchAll(/\{\{#?>\s*["']?([\w./@-]+)["']?/g) ) {
    if ( /^(@|\.|templates\/)/.test(name) || inline.has(name) ) continue; // Runtime, inline and Foundry core partials
    if ( name.includes("templates/bleach/") || !partialNames.has(name) ) failures.push(`Unknown partial ${name} in ${path.relative(ROOT, file)}`);
  }
}

// Language keys of this system
const lang = JSON.parse(read("lang/en.json"));
const keyFiles = [...walk(path.join(ROOT, "module")), ...walk(path.join(ROOT, "templates"))];
for ( const file of keyFiles ) {
  for ( const [, key] of fs.readFileSync(file, "utf8").matchAll(/["'`](BNS\.[A-Za-z.]*[A-Za-z])["'`]/g) ) {
    if ( !(key in lang) ) failures.push(`Missing language key ${key} in ${path.relative(ROOT, file)}`);
  }
}

const textExtensions = new Set([".mjs", ".js", ".json", ".hbs", ".html", ".css", ".less", ".md"]);
const files = walk(ROOT).filter(file => textExtensions.has(path.extname(file)));
const oldPathHits = [];
const oldSettingsHits = [];
const oldTemplateFlagHits = [];
const inheritedSystemPath = `systems/${"dnd5e"}/`;

for ( const file of files ) {
  const relative = path.relative(ROOT, file);
  if ( relative === path.join("scripts", "validate-system.mjs") ) continue;
  const text = fs.readFileSync(file, "utf8");
  if ( text.includes(inheritedSystemPath) ) oldPathHits.push(relative);
  if ( /game\.settings\.(?:get|set|register|registerMenu)\(\s*["']dnd5e["']/.test(text) ) {
    oldSettingsHits.push(relative);
  }
  if ( relative.startsWith(`templates${path.sep}`) && text.includes("flags.dnd5e") ) {
    oldTemplateFlagHits.push(relative);
  }
}

if ( oldPathHits.length ) failures.push(`Old inherited system paths remain in: ${oldPathHits.join(", ")}`);
if ( oldSettingsHits.length ) failures.push(`Old dnd5e settings namespace remains in: ${oldSettingsHits.join(", ")}`);
if ( oldTemplateFlagHits.length ) failures.push(`Old dnd5e template flags remain in: ${oldTemplateFlagHits.join(", ")}`);


// Validate local asset references used by the loaded stylesheet and explicit system URLs.
const assetExtensions = new Set([
  ".avif", ".gif", ".ico", ".jpeg", ".jpg", ".otf", ".png", ".svg", ".ttf", ".webp", ".woff", ".woff2"
]);
const missingAssets = new Map();
const noteMissingAsset = (asset, source) => {
  if ( !missingAssets.has(asset) ) missingAssets.set(asset, new Set());
  missingAssets.get(asset).add(source);
};
const checkLocalAsset = (asset, source, baseDirectory=ROOT) => {
  asset = asset.trim().replace(/^['"]|['"]$/g, "");
  if ( !asset || asset.startsWith("data:") || asset.startsWith("http:") || asset.startsWith("https:")
    || asset.startsWith("var(") || asset.startsWith("#") ) return;
  asset = asset.split(/[?#]/, 1)[0];
  let target;
  const prefix = `systems/${SYSTEM_ID}/`;
  if ( asset.startsWith(prefix) ) target = path.join(ROOT, asset.slice(prefix.length));
  else if ( asset.startsWith("/") ) return; // Foundry/Core absolute URL, not owned by this system.
  else target = path.resolve(baseDirectory, asset);
  if ( assetExtensions.has(path.extname(target).toLowerCase()) && !fs.existsSync(target) ) {
    noteMissingAsset(asset, source);
  }
};

for ( const style of system.styles ?? [] ) {
  const stylePath = path.join(ROOT, style);
  if ( !fs.existsSync(stylePath) ) {
    failures.push(`Stylesheet listed in system.json does not exist: ${style}`);
    continue;
  }
  const css = fs.readFileSync(stylePath, "utf8");
  for ( const match of css.matchAll(/url\(\s*([^)]+?)\s*\)/g) ) {
    checkLocalAsset(match[1], style, path.dirname(stylePath));
  }
}

// Explicit system asset paths in runtime templates/source must resolve locally. Ignore migration/mapping data because those
// files intentionally contain historical asset aliases that are not loaded by the standard character sheet.
const runtimeAssetFiles = files.filter(file => {
  const relative = path.relative(ROOT, file);
  return !relative.startsWith(`json${path.sep}`) && !relative.startsWith(`utils${path.sep}`);
});
const explicitAssetPattern = new RegExp(`systems/${SYSTEM_ID}/[^\\"'\`<>\s)]+`, "g");
for ( const file of runtimeAssetFiles ) {
  const relative = path.relative(ROOT, file);
  const text = fs.readFileSync(file, "utf8");
  for ( const match of text.matchAll(explicitAssetPattern) ) checkLocalAsset(match[0], relative);
}

if ( missingAssets.size ) {
  const details = [...missingAssets.entries()]
    .map(([asset, sources]) => `${asset} (${[...sources].slice(0, 3).join(", ")})`)
    .join("; ");
  failures.push(`Missing local runtime assets: ${details}`);
}

const main = read(`${SYSTEM_ID}.mjs`);
const helperRegistration = main.indexOf("utils.registerHandlebarsHelpers();");
const settingsRegistration = main.indexOf("registerSystemSettings();");
if ( helperRegistration < 0 ) failures.push("Handlebars helper registration is missing from main module");
else if ( settingsRegistration >= 0 && helperRegistration > settingsRegistration ) {
  failures.push("Handlebars helpers are registered too late (after settings initialization)");
}

const templates = walk(path.join(ROOT, "templates")).filter(file => file.endsWith(".hbs"));
const helperPattern = /{{[#/~]?\s*(dnd5e-[\w-]+)/g;
const usedHelpers = new Set();
for ( const file of templates ) {
  const text = fs.readFileSync(file, "utf8");
  for ( const match of text.matchAll(helperPattern) ) usedHelpers.add(match[1]);
}
const utils = read("module/utils.mjs");
const registeredHelpers = new Set(
  Array.from(utils.matchAll(/["'](dnd5e-[\w-]+)["']\s*:/g), match => match[1])
);
const missingHelpers = [...usedHelpers].filter(helper => !registeredHelpers.has(helper));
if ( missingHelpers.length ) failures.push(`Template helpers used but not registered: ${missingHelpers.join(", ")}`);

if ( failures.length ) {
  console.error("Blades and Souls validation FAILED:\n- " + failures.join("\n- "));
  process.exit(1);
}

console.log(`Blades and Souls ${system.version} validation passed.`);
console.log(`Checked ${files.length} text/source files and ${templates.length} Handlebars templates.`);
console.log(`Registered dnd5e-compatible template helpers: ${registeredHelpers.size}; used: ${usedHelpers.size}.`);
console.log(`Validated ${compendiumDocuments} compendium items and ${compendiumReferences} compendium UUID links.`);
