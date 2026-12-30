import { ID } from "./state.mjs";
import { playVoice } from "./media.mjs";

/**
 * Exert Pressure on the screens of all players: the world loses its color, rain-like streaks run through the picture,
 * and everybody who is crushed throws a white, torn shadow. The stronger the soul, the longer it lasts. No strobing.
 */

const STEP = 1000 / 12; // Drawn like an anime: twelve pictures per second
const BONE = "#f8f3ee";
const rnd = (a, b) => a + (Math.random() * (b - a));

/** The data every screen needs. Runs on the computer of the one who exerts the Pressure. */
export function pressureScene(actor, self, hit) {
  const hidden = !!self?.document.hidden;
  return {
    tier: actor.system.attributes.tier?.current ?? 1, caster: hidden ? "" : (self?.document.uuid ?? ""), img: hidden ? "" : (actor.img || ""),
    hits: hit.map(h => ({ uuid: h.uuid, gap: h.gap }))
  };
}

/** Where a token is on this screen right now, or null if this user cannot see it. */
function place(uuid) {
  const token = uuid ? canvas.tokens?.placeables.find(t => t.document.uuid === uuid) : null;
  if ( !token?.visible ) return null;
  const { x, y } = canvas.clientCoordinatesFromCanvas({ x: token.center.x, y: token.center.y });
  const scale = canvas.stage.scale.x;
  return { x, y, w: token.w * scale, h: token.h * scale };
}

/** A torn shape from (0, 0) downwards. Every picture has a new edge. */
function torn(width, length, lean) {
  const left = [], right = [];
  const n = 9;
  for ( let i = 0; i <= n; i++ ) {
    const t = i / n;
    const half = width * (0.32 + (0.34 * Math.sqrt(t)));
    const x = lean * t;
    left.push([x - half - (i % 2 ? rnd(0, width * 0.16) : 0), length * t]);
    right.push([x + half + (i % 2 ? 0 : rnd(0, width * 0.16)), length * t]);
  }
  const bottom = [];
  const [x0] = left.at(-1), [x1] = right.at(-1);
  for ( let i = 1; i < 8; i++ ) bottom.push([x0 + ((x1 - x0) * (i + rnd(-0.25, 0.25)) / 8), length * (i % 2 ? rnd(0.6, 0.84) : rnd(0.98, 1.2))]);
  const top = [[width * 0.2, rnd(-0.16, -0.06) * width], [0, width * 0.05], [-width * 0.18, rnd(-0.2, -0.08) * width]];
  return [...left, ...bottom, ...right.reverse(), ...top];
}
/** A flame that burns upwards around a token. */
function flame(size, power) {
  const points = [[-size * 0.56, size * 0.6]];
  for ( const y of [0.35, 0.1, -0.15, -0.4] ) points.push([-size * (0.56 + rnd(0.02, 0.13)), size * y], [-size * 0.55, size * (y - 0.1)]);
  const n = 7;
  for ( let i = 0; i < n; i++ ) {
    const t = i / (n - 1);
    const x = (t - 0.5) * 1.12;
    const high = Math.sin(Math.PI * (0.16 + (t * 0.68)));
    points.push([size * (x - 0.05), -size * (0.54 + (0.12 * high))]);
    points.push([size * ((x * 0.82) + rnd(-0.05, 0.05)), -size * (0.6 + (high * rnd(0.45, 1.15) * power))]);
  }
  for ( const y of [-0.4, -0.15, 0.1, 0.35] ) points.push([size * 0.55, size * (y - 0.1)], [size * (0.56 + rnd(0.02, 0.13)), size * y]);
  points.push([size * 0.56, size * 0.6]);
  for ( let i = 1; i < 8; i++ ) points.push([size * (0.56 - (i * 0.14)), size * (i % 2 ? rnd(0.62, 0.74) : 0.57)]);
  return points;
}
function shape(g, points, x, y, fill, alpha) {
  g.globalAlpha = alpha;
  g.fillStyle = fill;
  g.beginPath();
  points.forEach(([px, py], i) => i ? g.lineTo(x + px, y + py) : g.moveTo(x + px, y + py));
  g.closePath();
  g.fill();
}
/** White with a thin edge of color, like an old film. */
function burn(g, points, x, y, alpha) {
  shape(g, points, x - 3, y, "#e8562f", alpha * 0.5);
  shape(g, points, x + 3, y, "#2fb7c4", alpha * 0.45);
  shape(g, points, x, y, BONE, alpha);
}

function draw(g, w, h, fx, strength, streaks) {
  g.globalAlpha = 1;
  g.clearRect(0, 0, w, h);
  const caster = place(fx.caster);
  if ( caster ) {
    burn(g, flame(caster.w, fx.power), caster.x, caster.y, strength);
    // The person in the middle stays visible
    g.globalAlpha = 1;
    g.globalCompositeOperation = "destination-out";
    g.beginPath();
    g.roundRect(caster.x - (caster.w * 0.5), caster.y - (caster.h * 0.5), caster.w, caster.h, caster.w * 0.06);
    g.fill();
    g.globalCompositeOperation = "source-over";
  }
  for ( const hit of fx.hits ) {
    const p = place(hit.uuid);
    if ( !p ) continue;
    const length = p.h * (1 + (0.4 * Math.min(4, hit.gap))) * strength;
    burn(g, torn(p.w * 0.95, length, -p.w * 0.3), p.x, p.y + (p.h * 0.5), strength);
  }
  // Streaks run through the light and through the dark
  g.globalCompositeOperation = "source-atop";
  for ( const s of streaks ) if ( s.dark ) { g.globalAlpha = 0.16 * strength; g.fillStyle = "#1a1210"; g.fillRect(s.x, 0, s.width, h); }
  g.globalCompositeOperation = "source-over";
  for ( const s of streaks ) if ( !s.dark ) {
    g.globalAlpha = s.alpha * strength;
    g.fillStyle = "#cdbfb6";
    g.fillRect(s.x + rnd(-1, 1), s.y, s.width, s.length);
  }
  g.fillStyle = "#e9dfd8";
  for ( let i = 0; i < 260; i++ ) { g.globalAlpha = rnd(0.05, 0.28) * strength; g.fillRect(rnd(0, w), rnd(0, h), rnd(1, 2), rnd(1, 4)); }
  g.globalAlpha = 1;
}

/* -------------------------------------------- */
/*  Pressure the GM holds                       */
/* -------------------------------------------- */

/** The Pressure that stays until the GM ends it, or null. Every computer knows it, also after a reload. */
export function heldPressure() {
  const held = game.settings.get(ID, "heldPressure");
  return held?.id ? held : null;
}
export async function holdPressure(scene, actor) {
  await endPressure();
  return game.settings.set(ID, "heldPressure", { ...scene, id: foundry.utils.randomID(), actor: actor.uuid, name: actor.name });
}
/** Conditions of a Pressure end. Whoever lies on the ground still has to stand up. */
export async function clearPressure(actor) {
  const pressed = actor?.getFlag(ID, "pressed");
  if ( !pressed ) return;
  await actor.unsetFlag(ID, "pressed");
  for ( const c of pressed.conditions ?? [] ) {
    if ( (c === "prone") || !actor.statuses.has(c) || ((c === "unconscious") && (actor.system.attributes.hp.value <= 0)) ) continue;
    await actor.toggleStatusEffect(c, { active: false });
  }
}
/** Is the Pressure on this creature the one the GM is holding right now? */
const isHeld = pressed => !!pressed?.held && (pressed.held === heldPressure()?.id);
export async function endPressure() {
  const held = heldPressure();
  if ( !held || !game.user.isGM ) return;
  await game.settings.set(ID, "heldPressure", {});
  for ( const h of held.hits ?? [] ) {
    const actor = (await fromUuid(h.uuid))?.actor;
    if ( actor?.getFlag(ID, "pressed")?.held === held.id ) await clearPressure(actor);
  }
}
/** At the start of the turn of the one who exerted it, or at the end of the fight. */
export async function expirePressure(combat, source=null) {
  for ( const c of combat?.combatants ?? [] ) {
    const pressed = c.actor?.getFlag(ID, "pressed");
    if ( pressed && (!source || (pressed.by === source.uuid)) && !isHeld(pressed) ) await clearPressure(c.actor);
  }
}

/** The setting has changed: start or end the scene on this computer. */
export function onHeldPressure(held, { resume=false }={}) {
  document.querySelectorAll(".bns-pressure-end").forEach(el => el.remove());
  if ( !held?.id ) return letGo();
  if ( game.user.isGM ) {
    const button = document.createElement("button");
    Object.assign(button, { type: "button", className: "bns-pressure-end" });
    button.innerHTML = `<i class="fa-solid fa-stop" inert></i> <span></span>`;
    button.querySelector("span").textContent = `End Pressure: ${held.name}`;
    button.addEventListener("click", () => { button.disabled = true; endPressure(); });
    document.body.append(button);
  }
  return pressureFx(held, { hold: true, resume });
}

/* -------------------------------------------- */
/*  Sound                                       */
/* -------------------------------------------- */

const LOOP_VOLUME = 0.5; // Quieter than the beginning, so everybody can hear the GM speak
let sounds = [];
let soundRun = 0;

async function silence(duration=0) {
  soundRun++;
  const old = sounds;
  sounds = [];
  await Promise.all(old.map(async sound => {
    try { if ( duration ) await Promise.race([sound.fade(0, { duration }), new Promise(r => setTimeout(r, duration + 200))]); sound.stop(); }
    catch ( error ) { console.warn("Blades and Souls | The sound could not be stopped", error); }
  }));
}
async function rumble({ hold, resume }) {
  silence(resume ? 0 : 300);
  if ( !game.settings.get(ID, "voiceLines") ) return;
  const run = soundRun;
  const path = `systems/${ID}/assets/sounds/`;
  const keep = sound => { if ( !sound ) return; if ( run === soundRun ) sounds.push(sound); else sound.stop?.(); };
  if ( !resume ) playVoice(`${path}pressure.ogg`).then(keep);
  if ( !hold ) return;
  // The endless rumbling takes over before the first sound has faded
  if ( !resume ) await new Promise(r => setTimeout(r, 6200));
  if ( run !== soundRun ) return;
  const loop = await playVoice(`${path}pressure-loop.ogg`, { loop: true, volume: 0.01 });
  keep(loop);
  if ( run === soundRun ) loop?.fade?.(LOOP_VOLUME, { duration: 2600 });
}

/* -------------------------------------------- */

let current = null;
const LET_GO = 1600;

/** The held scene fades. */
function letGo() {
  if ( !current?.hold ) return;
  current.ending = performance.now();
  silence(LET_GO);
  if ( !current.el.isConnected ) return;
  current.el.classList.add("ending");
  document.body.classList.add("bns-pressed-ending");
}

export async function pressureFx(data, { hold=false, resume=false }={}) {
  rumble({ hold, resume });
  document.querySelectorAll(".bns-pressure").forEach(el => el.remove());
  document.body.classList.remove("bns-pressed", "bns-pressed-held", "bns-pressed-ending");
  const tier = Math.clamp(Number(data.tier) || 1, 1, 8);
  const fx = { ...data, hits: data.hits ?? [], power: Math.clamp(0.4 + (tier * 0.1), 0.5, 1) };
  const length = 8000 + (tier * 250);
  const el = document.createElement("div");
  const run = current = { el, hold, ending: 0 };
  if ( !game.settings.get(ID, "releaseFx") ) return;
  el.className = `bns-pressure${hold ? " held" : ""}${resume ? " calm" : ""}`;
  el.style.setProperty("--all", `${length}ms`);
  el.style.setProperty("--power", fx.power);
  el.innerHTML = `<div class="veil"></div><div class="face"></div><canvas></canvas>`;
  if ( fx.img && (tier >= 4) && !resume ) {
    const img = document.createElement("img");
    Object.assign(img, { src: fx.img, alt: "" });
    el.querySelector(".face").append(img);
    // The face appears where there are fewer tokens in the way
    const spots = [fx.caster, ...fx.hits.map(x => x.uuid)].map(place).filter(Boolean);
    const middle = window.innerWidth / 2;
    if ( spots.filter(p => p.x < middle).length > spots.filter(p => p.x >= middle).length ) el.classList.add("right");
  }
  const sheet = el.querySelector("canvas");
  const g = sheet.getContext("2d");
  let w, h, streaks;
  const measure = () => {
    w = sheet.width = window.innerWidth;
    h = sheet.height = window.innerHeight;
    streaks = Array.from({ length: 70 }, (_, i) => ({
      dark: i % 3 === 0, x: rnd(0, w), y: rnd(-h * 0.3, h * 0.6), width: rnd(1, i % 9 ? 3 : 14), length: rnd(h * 0.3, h), alpha: i % 9 ? rnd(0.04, 0.16) : 0.05
    }));
  };
  measure();
  document.body.append(el);
  document.body.classList.add(hold ? "bns-pressed-held" : "bns-pressed");
  document.body.style.setProperty("--bns-pressed", `${length}ms`);
  document.body.style.setProperty("--bns-sway", `${length / 12}ms`);
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const start = performance.now();
  await new Promise(resolve => {
    let last = -STEP;
    const frame = now => {
      const t = now - start;
      const left = hold ? (run.ending ? run.ending + LET_GO - now : Infinity) : length - t;
      if ( !el.isConnected || (left <= 0) ) return resolve();
      // After the first moment the sheets and the chat can be read again
      if ( hold && (t >= length) ) el.classList.add("calm");
      if ( (t - last >= STEP) && !(still && (last >= 900) && (t - last < 1000)) ) {
        last = t;
        if ( (w !== window.innerWidth) || (h !== window.innerHeight) ) measure();
        // It comes in quickly, stays, and lets go slowly
        const strength = Math.clamp(Math.min(t / 800, left / 1600), 0, 1);
        if ( Math.random() < 0.3 ) for ( const s of streaks ) if ( Math.random() < 0.15 ) s.x = rnd(0, w);
        draw(g, w, h, fx, strength, streaks);
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  if ( !el.isConnected ) return; // A newer one has taken over
  el.remove();
  document.body.classList.remove("bns-pressed", "bns-pressed-held", "bns-pressed-ending");
  // Somebody else has shown their power in between
  const held = hold ? null : heldPressure();
  if ( held ) pressureFx(held, { hold: true, resume: true });
}

export function registerPressure() {
  Hooks.on("deleteCombat", combat => { if ( game.users.activeGM?.isSelf ) expirePressure(combat); });
  const held = heldPressure();
  if ( held ) onHeldPressure(held, { resume: true });
}
