# Blades and Souls

Ein Bleach-System für Foundry VTT auf Basis von D&D 5e. Fanprojekt, nicht offiziell.
Regeln und Zahlen kommen aus dem Spielerhandbuch „Blades and Souls“.

**Foundry:** Version 14 · **Stand:** 0.4.10 (Testversion)

## Installieren

Foundry → *Game Systems* → *Install System* → unten bei *Manifest URL* einfügen:

```
https://raw.githubusercontent.com/Kirai124/Blades-and-Souls/main/system.json
```

## Ersten Charakter bauen

1. Actor vom Typ *Character* anlegen.
2. Aus den Kompendien nacheinander **Rasse**, **Origin** und **Klasse** auf den Bogen ziehen. Die Rasse bringt die passende Spirit Weapon mit.
3. Reiter *Releases* → **Soul Forge**: Form, Aspect, Nature, Effects, Flaws, Name und Kommando.
4. Techniken aus dem Kompendium in den Reiter *Techniques* ziehen.
5. Optional: Sleeping Soul (Reiter *Details*) und ein Sealed Blade (eigenes Kompendium).

## Was automatisch läuft

- Tier nach Level, Current Tier durch Releases, Overlay und Sealed Blade, Holding Back
- Reiryoku, Stamina, Resolve, Rüstungsklasse mit Tier, Rettungswürfe mit halbem Tier, Spirit DC
- Der **Reiatsu Gap** beim Anwenden von Schaden, mit Opening, Combined Assault, Resolve und Final Release
- Hierro, Rüstungsreduktion, Guard, Living Armor
- Techniken: Rang wählen, Kosten, Würfel, Aufladen, Spoken Kido, Sterne, Rettungswürfe und Zustände per Knopf
- Releases: Kosten, Rising Heat, Upkeep, Dauer, Control, First Time, Boni der Effects auf Waffe und Bogen
- Sealed Blade: Command Check, Loyalty, Hunger, Takeover, Bite
- Trefferpunkte: jede Stufe gibt immer das Maximum des Hit Die
- Training: freie Tage, Training Checks, Marks, Boons und eigene Ziele (Reiter *Training*)
- Gemalte Bilder für alle Techniken, Feats, Klassen, Origins, Gegenstände und Wunden (aus den Symbolen, die Foundry selbst mitbringt)
- Eigene Bilder für Inner World und jede Form der Waffe, Voicelines (MP3) für jeden Release
- Feats und Merkmale: passive Boni zählen von selbst, Auswahl per Fenster, Nutzungen pro Rast mit Zähler
- Nach jedem Waffenangriff: Buttons für alles, was bei einem Treffer folgen kann
- Versteckte Seite für den GM im Overlay eines Hybriden (*Hidden form*)
- Bosse mit zweiter Phase: ein NPC löst seinen Second Release von selbst aus, wenn seine HP unter die Grenze fallen (Reiter *Releases*, nur GM); davor bebt der Bildschirm bei allen, auf Wunsch mit eigenem Schrei
- Noble Clans und Divisions (Kompendium *Origins*): auf den Bogen ziehen, ein Clan ersetzt den Perk der Origin
- Fertige Charaktere aus einer JSON-Datei: *Actors → Import character*, oder Rechtsklick auf einen Actor → *Import Data*
- Eigene Sealed Blades: *Items → New blade* oder im Reiter *Releases*
- Clash, Exert Pressure, Draw Breath, Maneuver, Rasten, Rundenbeginn

Die **Action Economy** bleibt absichtlich Handarbeit.

## Entwickeln

```
npm install
npm run build:css     # less/ → blades-and-souls.css
npm run build:packs   # packs-src/ → packs/
npm test
```

Eigener Code liegt in `module/bleach/`, `templates/bleach/` und `less/bleach.less`.

## Lizenz

Der Code basiert auf dem [dnd5e-System](https://github.com/foundryvtt/dnd5e) (MIT, siehe `LICENSE.txt`).
Bleach gehört Tite Kubo, Shueisha und den jeweiligen Rechteinhabern.
