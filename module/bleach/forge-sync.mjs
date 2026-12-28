import * as R from "./rules.mjs";
import { activeEffects, choiceFor, DATA, forgeOf, hasFeature, ID } from "./state.mjs";
import { currentForm } from "./schema.mjs";
import { currentPicture } from "./media.mjs";

/** Everything of Blades and Souls that is added to attack rolls with this weapon. */
export function soulAttackBonus(item, actor=item.actor) {
  const forge = forgeOf(item);
  let bonus = forge?.kind === "spirit" ? (actor?.bleach?.attack ?? 0) : 0;
  const form = forge ? currentForm(item, actor) : "";
  if ( form && (choiceFor(actor, "weapon-devotion")?.form === form) ) bonus += 1;
  return bonus;
}

/** The weapon values that belong to a form, with all die steps and extra dice of the current state. */
export function weaponValues(item, actor=item.actor) {
  const forge = forgeOf(item);
  const form = DATA.forms.get(currentForm(item, actor)) ?? DATA.forms.get("katana");
  const b = actor?.bleach;
  const own = forge.kind === "spirit";
  const parse = s => R.parseDice(s) ?? { number: 1, faces: 8 };
  let { number, faces } = parse(form.damage);
  if ( form.unarmed && b?.unarmed ) ({ number, faces } = parse(b.unarmed));
  const steps = own ? (b?.dieSteps ?? 0) : 0;
  ({ number, faces } = R.stepDice(number, faces, steps));
  const effects = actor ? activeEffects(actor).filter(e => e.itemId === item.id).map(e => e.effect.id) : [];
  const long = effects.includes("long-reach");
  const props = new Set(Array.from(item.system.properties ?? []).filter(p => !["fin", "two", "ver", "rch"].includes(p)));
  props.add("mgc");
  if ( !form.ranged ) props.add("fin");
  if ( form.hands === "2" ) props.add("two");
  if ( form.versatile ) props.add("ver");
  const reach = form.ranged ? null : form.range + (own ? (b?.reach ?? 0) : (long ? 10 : 0));
  if ( reach > 5 ) props.add("rch");
  const range = form.ranged ? Math.floor(form.range * (long ? 2 : 1) * (b?.rangeHalf ? 1.5 : 1)) : null;
  const versatile = form.versatile ? { ...R.stepDice(1, 10, steps) } : null;
  const ability = form.ranged && actor
    ? ((actor.system.abilities[actor.system.attributes.soul.spirit]?.mod ?? 0) > actor.system.abilities.dex.mod ? actor.system.attributes.soul.spirit : "dex")
    : actor && ["spirit-caster-school-of-the-drawn-blade-battle-scholar", "medic-calling-of-the-battle-surgeon-scalpel"].some(f => hasFeature(actor, f))
      && ((actor.system.abilities[actor.system.attributes.soul.spirit]?.mod ?? 0) > Math.max(actor.system.abilities.str.mod, actor.system.abilities.dex.mod)) ? actor.system.attributes.soul.spirit : "";
  return { form, number, faces, versatile, properties: Array.from(props), reach, range, ability };
}

export function weaponUpdate(item, actor=item.actor) {
  const v = weaponValues(item, actor);
  const update = {
    "system.type.value": v.form.unarmed ? "natural" : v.form.ranged ? "martialR" : "martialM",
    "system.properties": v.properties, "system.proficient": 1,
    "system.damage.base.number": v.number, "system.damage.base.denomination": v.faces,
    "system.range.value": v.range, "system.range.long": v.range ? v.range * 3 : null, "system.range.reach": v.reach, "system.range.units": "ft"
  };
  const types = Array.from(item.system.damage.base.types ?? []);
  if ( !types.length ) update["system.damage.base.types"] = [v.form.type];
  if ( v.versatile ) {
    update["system.damage.versatile.number"] = v.versatile.number;
    update["system.damage.versatile.denomination"] = v.versatile.faces;
  }
  const picture = currentPicture(item, actor);
  if ( picture ) update.img = picture;
  const activity = item.system.activities?.find?.(a => a.type === "attack");
  if ( activity ) {
    const p = `system.activities.${activity.id}.attack`;
    update[`${p}.ability`] = v.ability;
    update[`${p}.type.value`] = v.form.ranged ? "ranged" : "melee";
    update[`${p}.type.classification`] = v.form.unarmed ? "unarmed" : "weapon";
  }
  return update;
}

/** Write the current form of all forged weapons of an actor into the items, so attacks use them. */
export async function syncWeapons(actor) {
  const updates = [];
  for ( const item of actor.items ) {
    if ( (item.type !== "weapon") || !forgeOf(item) ) continue;
    const update = weaponUpdate(item, actor);
    const changed = Object.entries(update).some(([k, v]) => {
      const now = foundry.utils.getProperty(item._source, k);
      return Array.isArray(v) ? (JSON.stringify([...v].sort()) !== JSON.stringify([...(now ?? [])].sort())) : (v ?? null) !== (now ?? null);
    });
    if ( changed ) updates.push({ _id: item.id, ...update });
  }
  if ( updates.length ) await actor.updateEmbeddedDocuments("Item", updates, { bnsSync: true });
}

export { ID };
