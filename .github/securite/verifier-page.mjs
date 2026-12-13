// Vérifie que la page garde son « bouclier » (Content-Security-Policy) :
// il empêche la page d'envoyer tes données ailleurs que sur ton site et ton Supabase.
import { readFileSync, appendFileSync } from "node:fs";

const resume = (t) => process.env.GITHUB_STEP_SUMMARY ? appendFileSync(process.env.GITHUB_STEP_SUMMARY, t + "\n") : console.log(t);
for (const fichier of process.argv.slice(2).length ? process.argv.slice(2) : ["index.html"]) {
const html = readFileSync(fichier, "utf8");
const problemes = [];

const m = html.match(/<meta[^>]+http-equiv=["']?Content-Security-Policy["']?[^>]+content="([^"]*)"/i);
if (!m) {
  problemes.push([fichier + " n'a pas (ou plus) de bouclier (CSP)", "Remettre la balise <meta http-equiv=\"Content-Security-Policy\"> en haut de la page."]);
} else {
  const csp = m[1];
  const regle = (nom) => (csp.match(new RegExp("(?:^|;)\\s*" + nom + "\\s+([^;]*)")) || [])[1];
  const connect = regle("connect-src");
  if (!connect) problemes.push(["Plus de règle connect-src : la page peut envoyer des données n'importe où", "Remettre connect-src 'self' (+ l'adresse de ton Supabase si besoin)."]);
  else {
    const autorises = connect.trim().split(/\s+/).filter((s) => !/^('self'|blob:|data:|https:\/\/[a-z0-9]+\.supabase\.co|wss:\/\/[a-z0-9]+\.supabase\.co)$/.test(s));
    if (autorises.length) problemes.push(["La page peut maintenant envoyer des données vers : " + autorises.join(", "), "Vérifier que c'est voulu ; sinon retirer ces adresses de connect-src."]);
  }
  if (!/object-src\s+'none'/.test(csp)) problemes.push(["object-src 'none' a disparu du bouclier", "Le remettre."]);
}
if (/sk-ant-|service_role|sb_secret_/.test(html)) problemes.push(["Un mot qui ressemble à une clé secrète est dans " + fichier, "Le retirer : une clé secrète ne doit jamais être dans la page."]);

if (!problemes.length) resume("### ✅ Bouclier de la page " + fichier + " : en place");
else {
  resume("### ❌ Bouclier de la page " + fichier);
  for (const [p, c] of problemes) resume(`- **${p}**  \n  Correction proposée : ${c}`);
  process.exitCode = 1;
}
}
