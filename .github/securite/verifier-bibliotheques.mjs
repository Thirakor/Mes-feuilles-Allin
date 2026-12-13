// Demande à la base publique des failles (OSV, gérée par Google) si les bibliothèques
// copiées dans lib/ ont des failles connues. La liste est dans bibliotheques.txt :
// à mettre à jour quand on change une bibliothèque de version.
import { readFileSync, appendFileSync, existsSync } from "node:fs";

const liste = process.argv[2];
const OSV = process.env.OSV_URL || "https://api.osv.dev/v1/query";
const resume = (t) => process.env.GITHUB_STEP_SUMMARY ? appendFileSync(process.env.GITHUB_STEP_SUMMARY, t + "\n") : console.log(t);
const libs = readFileSync(liste, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
  .map((l) => { const [nom, version, fichier] = l.split(/\s+/); return { nom, version, fichier }; });

let probleme = false;
const lignes = [];
for (const { nom, version, fichier } of libs) {
  if (fichier && !existsSync(fichier)) {
    lignes.push(`- ⚠️ **${nom} ${version}** : le fichier ${fichier} n'existe plus. Mettre à jour bibliotheques.txt.`);
    probleme = true; continue;
  }
  const r = await fetch(OSV, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ package: { name: nom, ecosystem: "npm" }, version }) });
  if (!r.ok) throw new Error(`Base des failles injoignable (${r.status})`);
  const vulns = (await r.json()).vulns || [];
  if (!vulns.length) { lignes.push(`- ✅ **${nom} ${version}** : aucune faille connue`); continue; }
  probleme = true;
  const corrige = new Set();
  for (const v of vulns) for (const a of v.affected || []) for (const rg of a.ranges || []) for (const e of rg.events || []) if (e.fixed) corrige.add(e.fixed);
  const plus = [...corrige].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
  lignes.push(`- ❌ **${nom} ${version}** : ${vulns.length} faille(s) connue(s)`);
  for (const v of vulns) lignes.push(`  - [${v.id}](https://osv.dev/vulnerability/${v.id}) : ${v.summary || "voir le lien"}`);
  lignes.push(`  - Correction proposée : passer à la version ${plus || "la plus récente"} ou plus, puis relancer les tests et vérifier l'impression.`);
}
resume((probleme ? "### ❌" : "### ✅") + " Bibliothèques de l'appli (lib/)");
for (const l of lignes) resume(l);
if (probleme) process.exitCode = 1;
