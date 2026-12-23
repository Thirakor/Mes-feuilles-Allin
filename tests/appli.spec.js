// Tests automatiques de « Mes feuilles Allin ».
// Chaque test ouvre l'appli comme toi sur ton téléphone, avec un faux compte et de fausses données.
const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");

const RACINE = path.join(__dirname, "..");
const ADRESSE = "http://appli.test/";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png" };

// Ouvre l'appli. « compte » joue le rôle de Supabase : une simple liste en mémoire.
// « relais » (facultatif) : faux relais IA. Avec lui, l'appli utilise le vrai supabase-shim.js
// branché sur un faux Supabase connecté ; le relais reçoit ce que l'appli enverrait à Claude.
async function ouvrir(page, compte, { pageDeConnexion = false, relais = null } = {}) {
  const erreurs = [];
  page.on("pageerror", e => erreurs.push(String(e)));
  await page.clock.setFixedTime(new Date("2026-03-10T09:00:00+01:00")); // toujours le mardi 10 mars 2026
  await page.exposeFunction("__srvSet", (id, data) => { if (compte.coupe) throw new Error("réseau coupé"); compte.docs.set(id, data); });
  await page.exposeFunction("__srvDel", id => { if (compte.coupe) throw new Error("réseau coupé"); compte.docs.delete(id); });
  await page.exposeFunction("__srvAll", () => [...compte.docs].map(([id, data]) => ({ id, data })));
  if (relais) await page.exposeFunction("__relais", (nom, body) => relais(nom, body));
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin + "/" !== ADRESSE) return route.abort(); // rien ne sort vers Internet
    let f = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
    if (pageDeConnexion) { if (f.startsWith("lib/supabase-")) f = "tests/faux-supabase.js"; } // vrai fichier de connexion, faux Supabase
    else if (relais) { if (f.startsWith("lib/supabase-")) f = "tests/faux-supabase-connecte.js"; } // vrai fichier de liaison, faux Supabase + faux relais IA
    else if (f === "supabase-shim.js") f = "tests/faux-compte.js";
    const fichier = path.join(RACINE, f);
    if (!fichier.startsWith(RACINE) || !fs.existsSync(fichier)) return route.fulfill({ status: 404, body: "" });
    route.fulfill({ body: fs.readFileSync(fichier), contentType: TYPES[path.extname(fichier)] || "application/octet-stream" });
  });
  await page.goto(ADRESSE);
  if (!pageDeConnexion) await expect(page.locator("#syncInfo")).toContainText("Enregistré dans ton compte");
  return erreurs;
}
const nouveauCompte = () => ({ docs: new Map(), coupe: false });

// Les boutons « Télécharger le PDF » sont cachés (la barre du bas les remplace) : on les déclenche directement.
const telecharger = (page, id) => page.evaluate(i => document.getElementById(i).click(), id);

async function saisirIntervention(page, client) {
  await page.click("#addTask");
  await page.selectOption("#tStart", "08:00");
  await page.selectOption("#tEnd", "10:00");
  await page.fill("#tOt", "62618");
  await page.fill("#tClient", client);
  await page.click("#tSave");
}

test("l'appli s'ouvre sans erreur", async ({ page }) => {
  const erreurs = await ouvrir(page, nouveauCompte());
  await expect(page.locator("#vHeures")).toBeVisible();
  for (const onglet of ["#tabF", "#tabO", "#btnProfil", "#tabH"]) await page.click(onglet);
  expect(erreurs).toEqual([]);
});

test("connexion : la page s'affiche avec le logo, et refuse un mauvais mot de passe", async ({ page }) => {
  const erreurs = await ouvrir(page, nouveauCompte(), { pageDeConnexion: true });
  const porte = page.locator("#loginGate");
  await expect(porte).toBeVisible();
  await expect(porte.locator("h1")).toHaveText("Bonjour,");
  await expect(porte).toContainText("tes heures, tes frais et tes OT");
  await expect(porte).toContainText("Allin · Groupe Hisma");
  expect(await porte.locator(".logo img").evaluate(i => i.complete && i.naturalWidth > 0)).toBe(true);
  const carte = await porte.locator(".lg").boundingBox(); // la carte blanche garde une marge de chaque côté de l'écran
  expect(carte.x).toBeGreaterThanOrEqual(16);
  expect(carte.x + carte.width).toBeLessThanOrEqual(390 - 16);
  for (const b of ["#lgIn", "#lgForgot"]) await expect(page.locator(b)).toBeVisible();
  await expect(page.locator("#lgUp")).toHaveCount(0); // inscriptions fermées : pas de bouton « Créer mon compte »
  await page.click("#lgIn"); // rien de rempli
  await expect(page.locator("#lgMsg")).toContainText("Indique ton e-mail");
  await page.fill("#lgMail", "test@exemple.fr");
  await page.fill("#lgPass", "mauvais-mot-de-passe");
  await page.click("#lgIn");
  await expect(page.locator("#lgMsg")).toContainText("incorrect");
  expect(erreurs).toEqual([]);
});

test("profil : les deux cases de la pause midi sont alignées", async ({ page }) => {
  await ouvrir(page, nouveauCompte());
  await page.click("#btnProfil"); await auRepos(page);
  const debut = await page.locator("#pMidiS").boundingBox();
  const fin = await page.locator("#pMidiE").boundingBox();
  expect(Math.abs(debut.y - fin.y)).toBeLessThan(1);
  expect(Math.abs(debut.height - fin.height)).toBeLessThan(1);
});

test("heures : une intervention saisie est enregistrée et retrouvée", async ({ page }) => {
  const compte = nouveauCompte();
  await ouvrir(page, compte);
  await saisirIntervention(page, "GAEC DU TEST");
  await expect(page.locator("#tasks")).toContainText("GAEC DU TEST");
  await expect(page.locator("#dTotal")).toContainText("2h");
  const jour = compte.docs.get("j_2026-03-10");
  expect(jour.tasks).toHaveLength(1);
  expect(jour.tasks[0]).toMatchObject({ start: "08:00", end: "10:00", ot: "62618", client: "GAEC DU TEST" });
  await page.reload(); // on ferme et on rouvre l'appli
  await expect(page.locator("#tasks")).toContainText("GAEC DU TEST");
});

test("heures : une intervention qui chevauche une autre est découpée autour d'elle, sans heures comptées deux fois", async ({ page }) => {
  const compte = nouveauCompte();
  await ouvrir(page, compte);
  const saisir = async (debut, fin, ot) => {
    await page.click("#addTask");
    await page.selectOption("#tStart", debut);
    await page.selectOption("#tEnd", fin);
    await page.fill("#tOt", ot);
    await page.fill("#tClient", "Client " + ot);
  };
  await saisir("10:30", "11:00", "111");
  await page.click("#tSave");
  await page.clock.setFixedTime(new Date("2026-03-10T09:05:00+01:00")); // l'horloge du test est figée : on l'avance pour que la 2e intervention ait son propre identifiant
  await saisir("08:15", "12:15", "222");
  await expect(page.locator("#tCalc")).toContainText("Chevauche l'OT 111");
  await page.click("#tSave");
  const taches = compte.docs.get("j_2026-03-10").tasks.map(t => `${t.ot} ${t.start}-${t.end}`).sort();
  expect(taches).toEqual(["111 10:30-11:00", "222 08:15-10:30", "222 11:00-12:15"]);
  await expect(page.locator("#dTotal")).toContainText("3h45"); // 0h30 + 2h15 + 1h00 (pause midi 12h-13h déduite)
  // un créneau déjà entièrement pris est refusé
  await saisir("10:30", "11:00", "333");
  await page.click("#tSave");
  await expect(page.locator("#tErr")).toContainText("entièrement pris");
  expect(compte.docs.get("j_2026-03-10").tasks).toHaveLength(3);
});

test("heures : une fin avant le début est refusée", async ({ page }) => {
  const compte = nouveauCompte();
  await ouvrir(page, compte);
  await page.click("#addTask");
  await page.selectOption("#tStart", "10:00");
  await page.selectOption("#tEnd", "09:00");
  await page.click("#tSave");
  await expect(page.locator("#tErr")).toBeVisible();
  expect(compte.docs.size).toBe(0);
});

test("frais : un repas saisi à la main est enregistré, et plafonné à 15 € dans le total", async ({ page }) => {
  const compte = nouveauCompte();
  await ouvrir(page, compte);
  await page.click("#tabF");
  await page.click("#addManual");
  await page.fill("#eTtc", "23,50");
  await page.fill("#eTva", "2,14");
  await page.click("#eSave");
  await expect(page.locator("#expList")).toContainText("23,50");
  await expect(page.locator("#sTot")).toContainText("15,00"); // règle Allin : repas plafonné à 15 € par jour
  const frais = [...compte.docs].filter(([id]) => id.startsWith("f_")).map(([, d]) => d);
  expect(frais).toHaveLength(1);
  expect(frais[0]).toMatchObject({ date: "2026-03-10", cat: "repas", ttc: 23.5, tva: 2.14 });
});

test("OT : une fiche créée est enregistrée et apparaît dans la liste", async ({ page }) => {
  const compte = nouveauCompte();
  await ouvrir(page, compte);
  await page.click("#tabO");
  await page.fill("#otNew", "62618");
  await page.click("#otNewBtn");
  await expect(page.locator("#otTitle")).toContainText("62618");
  await page.fill("#oClient", "GAEC DU TEST");
  await page.fill("#oPanne", "Fuite hydraulique");
  await page.click("#otBack");
  await page.click("#fcT"); // filtre « toutes »
  await expect(page.locator("#otList")).toContainText("62618");
  expect(compte.docs.get("ot_62618")).toMatchObject({ client: "GAEC DU TEST", panne: "Fuite hydraulique" });
});

test("OT : une fiche prête à imprimer repasse dans « À rédiger » quand on ajoute des heures, pas une terminée", async ({ page }) => {
  const compte = nouveauCompte(); // on est le 10 mars 2026
  compte.docs.set("j_2026-03-09", { tasks: [{ id: "a", start: "08:00", end: "12:00", ot: "62618", client: "GAEC DU TEST" }], hs: [] });
  compte.docs.set("ot_62618", { num: "62618", client: "GAEC DU TEST", travaux: "Remplacement capteur" });
  compte.docs.set("ot_100", { num: "100", client: "EARL FINIE", travaux: "Vidange", printed: "2026-03-09" });
  const erreurs = await ouvrir(page, compte);
  await page.click("#tabO");
  const carte = page.locator('#otList .task[data-n="62618"]');
  await expect(carte).toContainText("Prête à imprimer");
  await page.click("#tabH");
  await saisirIntervention(page, "GAEC DU TEST"); // 2 h de plus sur l'OT 62618
  await expect(page.locator("#toast")).toContainText("remis dans « À rédiger »");
  expect(compte.docs.get("ot_62618").rouvert).toBe("2026-03-10");
  await page.click("#tabO");
  await expect(carte).toContainText("Heures ajoutées");
  await expect(page.locator("#otList")).not.toContainText("Prêtes à imprimer");
  // on complète la fiche : elle reprend sa place dans « Prêtes à imprimer »
  await carte.click();
  await page.fill("#oTravaux", "Remplacement capteur, essai OK");
  await page.click("#otBack");
  await expect(carte).toContainText("Prête à imprimer");
  expect(compte.docs.get("ot_62618").rouvert).toBeUndefined();
  expect(compte.docs.get("ot_100").rouvert).toBeUndefined(); // une fiche terminée ne bouge pas
  expect(erreurs).toEqual([]);
});

test("OT : une fiche terminée sans modification depuis 3 semaines est supprimée, les heures restent", async ({ page }) => {
  const compte = nouveauCompte(); // on est le 10 mars 2026
  compte.docs.set("j_2026-02-10", { tasks: [{ start: "08:00", end: "10:00", ot: "100", client: "EARL ANCIENNE" }], hs: [] });
  compte.docs.set("ot_100", { num: "100", client: "EARL ANCIENNE", travaux: "Vidange", printed: "2026-02-11" }); // PDF il y a 27 jours
  compte.docs.set("ot_101", { num: "101", client: "SCEA RECENTE", travaux: "x", printed: "2026-03-01" });     // il y a 9 jours
  compte.docs.set("ot_102", { num: "102", client: "MODIFIEE", travaux: "x", printed: "2026-02-01", modif: "2026-03-05" });
  compte.docs.set("ot_103", { num: "103", client: "PAS FINIE", created: "2026-01-01" });                          // pas terminée
  const erreurs = await ouvrir(page, compte);
  await expect(page.locator("#toast")).toContainText("1 fiche terminée supprimée");
  expect(compte.docs.has("ot_100")).toBe(false);
  expect(compte.docs.has("j_2026-02-10")).toBe(true); // les heures sont gardées
  expect(compte.docs.get("otpurge")).toEqual({ "100": "2026-03-10" });
  await page.click("#tabO");
  await page.click("#fcT"); // filtre « toutes »
  const liste = page.locator("#otList");
  await expect(liste).not.toContainText("OT : 100"); // ne revient pas dans « À rédiger » à cause des heures
  await expect(liste).toContainText("101");
  await expect(liste).toContainText("supprimée auto. le 22 mars");
  await expect(liste).toContainText("102");
  await expect(liste).toContainText("103");
  // ouvrir puis fermer une fiche sans rien changer ne compte pas comme une modification
  await page.locator('#otList .task[data-n="101"]').click();
  await page.click("#otBack");
  await page.waitForTimeout(900);
  expect(compte.docs.get("ot_101").modif).toBeUndefined();
  // une vraie modification, elle, relance le délai
  await page.locator('#otList .task[data-n="101"]').click();
  await page.fill("#oDiag", "Contrôle");
  await page.click("#otBack");
  await expect.poll(() => compte.docs.get("ot_101").modif).toBe("2026-03-10");
  expect(erreurs).toEqual([]);
});

test("OT atelier : le 1er du mois suivant, l'OT atelier du mois passé quitte « Mes OT », les heures restent", async ({ page }) => {
  const compte = nouveauCompte(); // on est le 10 mars 2026
  compte.docs.set("j_2026-02-26", { tasks: [{ start: "08:00", end: "10:00", ot: "700", client: "Atelier" }, { start: "10:00", end: "11:00", ot: "200", client: "EARL CLIENT" }], hs: [] });
  compte.docs.set("j_2026-02-27", { tasks: [{ start: "08:00", end: "09:00", ot: "700", client: "Allin" }], hs: [] }); // même n°, sans le mot atelier
  compte.docs.set("ot_700", { num: "700", client: "Atelier", created: "2026-02-02" });
  compte.docs.set("j_2026-03-02", { tasks: [{ start: "08:00", end: "10:00", ot: "750", client: "Atelier" }], hs: [] }); // OT atelier du mois en cours
  const erreurs = await ouvrir(page, compte);
  await expect(page.locator("#toast")).toContainText("1 OT atelier du mois passé retiré");
  expect(compte.docs.has("ot_700")).toBe(false);
  expect(compte.docs.get("j_2026-02-26").tasks.length).toBe(2); // les heures sont gardées
  expect(compte.docs.get("otpurge")).toEqual({ "700": "2026-03-10" });
  await page.click("#tabO");
  await page.click("#fcT"); // filtre « toutes »
  const liste = page.locator("#otList");
  await expect(liste).not.toContainText("OT : 700");
  await expect(liste).toContainText("OT : 200");
  expect(erreurs).toEqual([]);
});

test("OT : une fiche supprimée à la main ne revient pas, sauf si on remet des heures un autre jour", async ({ page }) => {
  const compte = nouveauCompte(); // on est le 10 mars 2026
  compte.docs.set("j_2026-03-10", { tasks: [{ id: "a", start: "08:00", end: "10:00", ot: "62618", client: "GAEC DU TEST" }], hs: [] }); // heures du jour
  compte.docs.set("ot_62618", { num: "62618", client: "GAEC DU TEST", panne: "Fuite" });
  const erreurs = await ouvrir(page, compte);
  await page.click("#tabO");
  await page.click("#fcT"); // filtre « toutes »
  const liste = page.locator("#otList");
  await page.locator('#otList .task[data-n="62618"]').click();
  await page.click("#oDel");
  await page.click("#oDel"); // « Confirmer la suppression ? »
  await expect(page.locator("#toast")).toContainText("Fiche supprimée");
  await expect(liste).not.toContainText("62618"); // ne revient pas à cause des heures
  expect(compte.docs.has("ot_62618")).toBe(false);
  expect(compte.docs.get("j_2026-03-10").tasks.length).toBe(1); // les heures sont gardées
  expect(compte.docs.get("otpurge")).toEqual({ "62618": "2026-03-10" });
  await page.reload();
  await expect(page.locator("#syncInfo")).toContainText("Enregistré dans ton compte");
  await page.click("#tabO");
  await page.click("#fcT");
  await expect(liste).not.toContainText("62618"); // toujours partie après rechargement
  expect(erreurs).toEqual([]);
});

test("PDF : feuilles de la semaine, note de frais et fiche OT sont produites", async ({ page }) => {
  await ouvrir(page, nouveauCompte());
  await saisirIntervention(page, "GAEC DU TEST");
  await telecharger(page, "wPdf");
  await page.click("#tabF");
  await page.click("#addForfait");
  await page.click("#eSave");
  await telecharger(page, "mPdf");
  await page.click("#tabO");
  await page.fill("#otNew", "62618");
  await page.click("#otNewBtn");
  await telecharger(page, "oPdf");
  await expect.poll(() => page.evaluate(() => window.__pdfs.length)).toBe(3);
  const pdfs = await page.evaluate(() => window.__pdfs);
  expect(pdfs[0].filename).toBe("Heures_S11_2026.pdf");
  expect(pdfs[1].filename).toBe("Note_de_frais_03_2026.pdf");
  expect(pdfs[2].filename).toContain("62618");
  for (const p of pdfs) { expect(p.debut).toBe("%PDF"); expect(p.taille).toBeGreaterThan(2000); }
});

test("jours fériés : rien à saisir, pas imprimés, sauf si « J'ai travaillé ce jour »", async ({ page }) => {
  const compte = nouveauCompte();
  compte.docs.set("j_2026-11-10", { tasks: [{ id: "a1", start: "08:00", end: "12:00", ot: "62618", client: "GAEC DU TEST" }], hs: [] });
  const erreurs = await ouvrir(page, compte);
  // le calcul des fériés (Pâques et ce qui en découle) est juste sur plusieurs années
  expect(await page.evaluate(() => ["2026-04-06", "2026-05-14", "2026-05-25", "2027-03-29", "2027-05-06", "2027-05-17", "2026-11-11", "2026-12-25"].map(ferie).every(Boolean))).toBe(true);
  expect(await page.evaluate(() => ferie("2026-11-10"))).toBeNull();
  // semaine du 11 novembre 2026 (Armistice)
  await page.evaluate(() => { weekStart = mondayOf(new Date(2026, 10, 11)); selDay = "2026-11-11"; closeTask(); loadDayExtras(); renderWeek(); });
  await expect(page.locator("#days .day.fer")).toHaveCount(1);
  await expect(page.locator("#days .day.fer")).toContainText("férié");
  await expect(page.locator("#tasks")).toContainText("Armistice 1918");
  await expect(page.locator("#addTask")).toBeHidden();
  await page.evaluate(() => document.getElementById("addTask").click()); // même via la barre du bas, pas de saisie
  await expect(page.locator("#taskForm")).toBeHidden();
  const pages = () => page.evaluate(() => weekDoc(undefined, true).doc.getNumberOfPages());
  expect(await pages()).toBe(1); // seul le mardi 10 est imprimé
  await page.click("#ferWork");
  await expect(page.locator("#addTask")).toBeVisible();
  expect(compte.docs.get("j_2026-11-11").ferieTravail).toBe(true);
  await saisirIntervention(page, "ELEVAGE ASTREINTE");
  await expect(page.locator("#tasks")).toContainText("ELEVAGE ASTREINTE");
  expect(await pages()).toBe(2); // le férié travaillé est imprimé
  expect(erreurs).toEqual([]);
});

test("hors ligne : la saisie attend sur le téléphone puis part au retour du réseau", async ({ page }) => {
  const compte = nouveauCompte();
  await ouvrir(page, compte);
  compte.coupe = true; // plus de réseau
  await saisirIntervention(page, "CLIENT SANS RESEAU");
  await expect(page.locator("#tasks")).toContainText("CLIENT SANS RESEAU");
  await expect(page.locator("#syncInfo")).toContainText("1 saisie en attente");
  expect(compte.docs.size).toBe(0);
  compte.coupe = false; // le réseau revient
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.locator("#syncInfo")).toContainText("Enregistré dans ton compte");
  expect(compte.docs.get("j_2026-03-10").tasks[0].client).toBe("CLIENT SANS RESEAU");
});

test("installation : tous les fichiers gardés hors ligne existent bien", () => {
  const sw = fs.readFileSync(path.join(RACINE, "sw.js"), "utf8");
  const liste = JSON.parse(sw.match(/const SHELL = (\[[^\]]*\]);/)[1]);
  for (const f of liste) expect(fs.existsSync(path.join(RACINE, f === "./" ? "index.html" : f)), f).toBe(true);
  const page = fs.readFileSync(path.join(RACINE, "index.html"), "utf8");
  for (const m of page.matchAll(/<script src="([^"]+)"/g)) expect(fs.existsSync(path.join(RACINE, m[1])), m[1]).toBe(true);
});

/* ---------- IA (lecture des tickets, des fiches OT, mise au propre) ----------
   Un faux relais IA répond à la place de Claude : on vérifie ce que l'appli envoie
   et ce qu'elle fait de la réponse. Rien ne part vers Anthropic. */
const PHOTO = path.join(RACINE, "icons", "icon-192.png"); // n'importe quelle image fait l'affaire

// Crée un faux relais. « repondre(body) » donne la réponse de « Claude » ; tout est noté dans « appels ».
function fauxRelais(repondre, { cle = true } = {}) {
  const appels = [];
  const relais = (nom, body) => {
    if (nom !== "claude") return { status: 404 };
    if (body.ping) return { status: 200, data: { ok: true, ai: cle } };
    appels.push(body);
    return repondre(body);
  };
  return { relais, appels };
}

test("IA : un ticket photographié remplit la date, le montant, la TVA et le type", async ({ page }) => {
  const compte = nouveauCompte();
  const { relais, appels } = fauxRelais(() => ({ status: 200, data: {
    text: 'Voici :\n```json\n{"date":"2026-03-08","total_ttc":61.2,"tva":10.2,"categorie":"carburant","commerce":"Total Niort"}\n```' } }));
  const erreurs = await ouvrir(page, compte, { relais });
  await page.click("#tabF");
  await expect(page.locator("#scanHint")).toBeHidden(); // la lecture automatique est disponible
  await page.setInputFiles("#scanInput", PHOTO);
  await expect(page.locator("#eStatus")).toContainText("Total Niort");
  await expect(page.locator("#eDate")).toHaveValue("2026-03-08");
  await expect(page.locator("#eCat")).toHaveValue("carburant");
  await expect(page.locator("#eTtc")).toHaveValue("61,2");
  await expect(page.locator("#eTva")).toHaveValue("10,2");
  // ce qui part vers le relais : une seule photo, réduite en JPEG, et la consigne de lecture
  expect(appels).toHaveLength(1);
  expect(appels[0].images).toHaveLength(1);
  expect(appels[0].images[0].media_type).toBe("image/jpeg");
  expect(appels[0].images[0].data.length).toBeGreaterThan(100);
  expect(appels[0].prompt).toContain("ticket de caisse");
  await page.click("#eSave");
  await expect.poll(() => [...compte.docs.keys()].filter(id => id.startsWith("f_")).length).toBe(1);
  const frais = [...compte.docs].find(([id]) => id.startsWith("f_"))[1];
  expect(frais).toMatchObject({ date: "2026-03-08", cat: "carburant", ttc: 61.2, tva: 10.2 });
  expect(erreurs).toEqual([]);
});

test("IA : si le relais refuse, on peut toujours saisir le ticket à la main", async ({ page }) => {
  const { relais } = fauxRelais(() => ({ status: 403 }));
  await ouvrir(page, nouveauCompte(), { relais });
  await page.click("#tabF");
  await page.setInputFiles("#scanInput", PHOTO);
  await expect(page.locator("#eStatus")).toContainText("refusée");
  await expect(page.locator("#eSave")).toBeEnabled();
});

test("IA : une réponse illisible de Claude ne bloque pas la saisie", async ({ page }) => {
  const { relais } = fauxRelais(() => ({ status: 200, data: { text: "Désolé, je ne vois pas de ticket." } }));
  await ouvrir(page, nouveauCompte(), { relais });
  await page.click("#tabF");
  await page.setInputFiles("#scanInput", PHOTO);
  await expect(page.locator("#eStatus")).toContainText("illisible");
  await expect(page.locator("#eSave")).toBeEnabled();
});

test("IA : sans clé Anthropic dans Supabase, l'appli prévient que la lecture est indisponible", async ({ page }) => {
  const { relais, appels } = fauxRelais(() => ({ status: 503 }), { cle: false });
  await ouvrir(page, nouveauCompte(), { relais });
  await page.click("#tabF");
  await expect(page.locator("#scanHint")).toBeVisible();
  await expect(page.locator("#scanHint")).toContainText("pas disponible");
  expect(appels).toHaveLength(0);
});

test("IA : la photo du recto d'une fiche OT crée la fiche avec le client et la panne", async ({ page }) => {
  const compte = nouveauCompte();
  const { relais, appels } = fauxRelais(() => ({ status: 200, data: { text: JSON.stringify({
    ot: "CZ00062618", client: "EARL BOBINET", materiel: "Tracteur Valtra", type: "N104H5", serie: "HV123",
    compteur: "5367 h", immat: null, annee: null, garantie: true, travaux_demandes: ["Fuite hydraulique F", "Vidange"] }) } }));
  await ouvrir(page, compte, { relais });
  await page.click("#tabO");
  await page.setInputFiles("#otScan", PHOTO);
  await expect(page.locator("#otTitle")).toContainText("62618");
  await expect(page.locator("#oClient")).toHaveValue("EARL BOBINET");
  await expect(page.locator("#oPanne")).toHaveValue("Fuite hydraulique\nVidange"); // le « F » de la marge est retiré
  expect(appels[0].prompt).toContain("FICHE INTERVENTION CLIENT");
  await page.click("#otBack");
  await expect.poll(() => compte.docs.get("ot_62618")?.client).toBe("EARL BOBINET");
});

test("IA : « Mettre au propre » réécrit les notes, et « Revenir à mes notes » les rend", async ({ page }) => {
  const { relais, appels } = fauxRelais(() => ({ status: 200, data: { text: "Fuite constatée sur le flexible hydraulique du relevage arrière." } }));
  await ouvrir(page, nouveauCompte(), { relais });
  await page.click("#tabO");
  await page.fill("#otNew", "62618");
  await page.click("#otNewBtn");
  await page.fill("#oPanne", "fuite flexible relevage ar");
  const bouton = page.locator('[data-ai="oPanne"]');
  const revenir = page.locator('[data-undo-ai="oPanne"]');
  await expect(revenir).toBeHidden();
  await bouton.click();
  await expect(page.locator("#oPanne")).toHaveValue("Fuite constatée sur le flexible hydraulique du relevage arrière.");
  await expect(revenir).toHaveText("Revenir à mes notes");
  await expect(bouton).toHaveText("Mettre au propre");
  expect(appels[0].prompt).toContain("fuite flexible relevage ar");
  expect(appels[0].images || []).toHaveLength(0);
  await revenir.click();
  await expect(page.locator("#oPanne")).toHaveValue("fuite flexible relevage ar");
  // et on peut retrouver le texte propre
  await expect(revenir).toHaveText("Revoir le texte propre");
  await revenir.click();
  await expect(page.locator("#oPanne")).toHaveValue("Fuite constatée sur le flexible hydraulique du relevage arrière.");
});

test("IA : après un ajout de texte, on peut remettre au propre le texte complet", async ({ page }) => {
  const { relais, appels } = fauxRelais(() => ({ status: 200, data: { text: "Texte mis au propre." } }));
  await ouvrir(page, nouveauCompte(), { relais });
  await page.click("#tabO");
  await page.fill("#otNew", "62619");
  await page.click("#otNewBtn");
  await page.fill("#oTravaux", "remplace capteur nox");
  const bouton = page.locator('[data-ai="oTravaux"]');
  await bouton.click();
  await expect(page.locator('[data-undo-ai="oTravaux"]')).toBeVisible();
  await page.locator("#oTravaux").press("End");
  await page.locator("#oTravaux").pressSequentially(" essai 20 min ok");
  await bouton.click();
  await expect.poll(() => appels.length).toBe(2);
  expect(appels[1].prompt).toContain("Texte mis au propre. essai 20 min ok");
  // une autre fiche : rien à rendre
  await page.click("#otBack");
  await page.fill("#otNew", "62620");
  await page.click("#otNewBtn");
  await expect(page.locator('[data-undo-ai="oTravaux"]')).toBeHidden();
});

test("IA : la consigne demande de tout garder, sans limite de lignes", async ({ page }) => {
  const { relais, appels } = fauxRelais(() => ({ status: 200, data: { text: "Remplacement du capteur NOx aval." } }));
  await ouvrir(page, nouveauCompte(), { relais });
  await page.click("#tabO");
  await page.fill("#otNew", "62621");
  await page.click("#otNewBtn");
  await page.fill("#oTravaux", "remplace capteur nox aval");
  await page.click('[data-ai="oTravaux"]');
  await expect.poll(() => appels.length).toBe(1);
  expect(appels[0].prompt).toContain("Ne résume pas");
  expect(appels[0].prompt).not.toContain("lignes maximum");
});

test("IA : ce qu'on écrit pendant la rédaction n'est jamais écrasé", async ({ page }) => {
  let lacher; const attente = new Promise(r => lacher = r);
  const { relais } = fauxRelais(async () => { await attente; return { status: 200, data: { text: "Remplacement du capteur NOx aval." } }; });
  await ouvrir(page, nouveauCompte(), { relais });
  await page.click("#tabO");
  await page.fill("#otNew", "62622");
  await page.click("#otNewBtn");
  await page.fill("#oTravaux", "remplace capteur nox aval");
  await page.click('[data-ai="oTravaux"]');
  // pendant « Rédaction… », la zone est bloquée
  await expect(page.locator("#oTravaux")).toHaveJSProperty("readOnly", true);
  // même si le texte change quand même (ex : synchro, dictée), la réponse ne l'écrase pas
  await page.evaluate(() => { document.getElementById("oTravaux").value += " efface defauts"; });
  lacher();
  await expect(page.locator("#toast")).toContainText("rien n'a été remplacé");
  await expect(page.locator("#oTravaux")).toHaveValue("remplace capteur nox aval efface defauts");
  await expect(page.locator("#oTravaux")).toHaveJSProperty("readOnly", false);
});

test("IA : mes notes d'origine restent après une retouche, et après fermeture de la fiche", async ({ page }) => {
  const compte = nouveauCompte();
  const notes = "demontage carter, roulement hs, remplace roulement 6205 + joint spi 40x62, remontage, essai ok";
  const { relais } = fauxRelais(() => ({ status: 200, data: { text: "Démontage du carter : roulement HS. Remplacement du roulement 6205 et du joint spi 40x62. Remontage, essai OK." } }));
  await ouvrir(page, compte, { relais });
  await page.click("#tabO");
  await page.fill("#otNew", "62623");
  await page.click("#otNewBtn");
  await page.fill("#oTravaux", notes);
  await page.click('[data-ai="oTravaux"]');
  const revenir = page.locator('[data-undo-ai="oTravaux"]');
  await expect(revenir).toHaveText("Revenir à mes notes");
  await page.locator("#oTravaux").press("End");
  await page.locator("#oTravaux").pressSequentially(" Client prévenu.");
  await expect(revenir).toBeVisible(); // la retouche ne fait plus disparaître le bouton
  await page.click("#otBack");
  await expect.poll(() => compte.docs.get("ot_62623")?.avantIA?.oTravaux?.t).toBe(notes);
  await page.locator("#otList .task", { hasText: "62623" }).click();
  await expect(revenir).toHaveText("Revenir à mes notes");
  await revenir.click();
  await expect(page.locator("#oTravaux")).toHaveValue(notes);
});

test("IA : une réponse bien plus courte que les notes déclenche un avertissement", async ({ page }) => {
  const { relais } = fauxRelais(() => ({ status: 200, data: { text: "Roulement remplacé." } }));
  await ouvrir(page, nouveauCompte(), { relais });
  await page.click("#tabO");
  await page.fill("#otNew", "62624");
  await page.click("#otNewBtn");
  await page.fill("#oTravaux", "demontage carter, roulement hs, remplace roulement 6205 + joint spi 40x62, remontage, essai ok");
  await page.click('[data-ai="oTravaux"]');
  await expect(page.locator("#toast")).toContainText("bien plus court");
});

test("frais : un repas formation est remboursé en entier, sans écrire « Formation » sur la note de frais", async ({ page }) => {
  await ouvrir(page, nouveauCompte());
  await page.evaluate(() => { // on note tous les textes écrits dans le PDF
    window.__textes = [];
    const Vrai = window.jspdf.jsPDF;
    window.jspdf.jsPDF = function (...a) {
      const doc = new Vrai(...a), ecrire = doc.text.bind(doc);
      doc.text = (t, ...r) => { window.__textes.push(...[].concat(t)); return ecrire(t, ...r); };
      return doc;
    };
  });
  await page.click("#tabF");
  await page.click("#addManual");
  await page.selectOption("#eCat", "formation");
  await page.fill("#eTtc", "25,00");
  await page.fill("#eTva", "2,27");
  await page.click("#eSave");
  await telecharger(page, "mPdf");
  await expect.poll(() => page.evaluate(() => window.__pdfs.length)).toBe(1);
  const textes = (await page.evaluate(() => window.__textes)).join(" | ");
  expect(textes).toContain("25,00"); // montant entier, pas plafonné à 15 €
  expect(textes).not.toMatch(/Formation/);
});

test("frais : dans la liste, les dépenses d'un même jour sont regroupées sous une seule date", async ({ page }) => {
  await ouvrir(page, nouveauCompte());
  await page.click("#tabF");
  const ajout = async (date, cat, ttc) => { await page.click("#addManual"); await page.fill("#eDate", date); await page.selectOption("#eCat", cat); await page.fill("#eTtc", ttc); await page.click("#eSave"); };
  await ajout("2026-03-10", "repas", "12,50");
  await ajout("2026-03-10", "carburant", "60,00");
  await ajout("2026-03-05", "repas", "14,00");
  const dates = (await page.locator("#expList .exp .dt").allInnerTexts()).map(t => t.split("\n")[0]);
  expect(dates).toEqual(["5", "10", ""]); // le 10 n'est écrit qu'une fois
  await page.locator("#expList .exp.meme").click(); // la dépense sans date s'ouvre toujours
  await expect(page.locator("#expForm")).toBeVisible();
});

test("sécurité : des données piégées (fausse sauvegarde) s'affichent comme du texte, sans exécuter de code", async ({ page }) => {
  const piege = '"><img src=x onerror="window.__pirate=1">';
  const compte = nouveauCompte();
  compte.docs.set("j_2026-03-10", { tasks: [{ id: "t1" + piege, start: "08:00" + piege, end: "10:00", ot: "62618", client: "EARL Test" }] });
  compte.docs.set("f_piege", { date: "2026-03-10", cat: "repas" + piege, ttc: "12,50", commerce: "Boulangerie" });
  compte.docs.set("ot_62618", { client: "EARL Test" });
  const erreurs = await ouvrir(page, compte);
  await expect(page.locator("#tasks")).toContainText("EARL Test");
  await page.click("#tabF");
  await expect(page.locator("#expList")).toContainText("Boulangerie");
  await page.click("#tabO");
  await expect(page.locator("#otList")).toContainText("EARL Test");
  expect(await page.evaluate(() => window.__pirate)).toBeUndefined();
  expect(await page.locator("img[src=x]").count()).toBe(0);
  expect(erreurs).toEqual([]);
});

test("heures : le temps de trajet saisi avec l'intervention va sur la fiche OT et revient à la modification", async ({ page }) => {
  const compte = nouveauCompte();
  const erreurs = await ouvrir(page, compte);
  await page.click("#addTask");
  await page.selectOption("#tStart", "08:15");
  await page.selectOption("#tEnd", "12:00");
  await page.fill("#tOt", "62618");
  await page.fill("#tClient", "EARL Test");
  await page.selectOption("#tTraj", "50");
  await expect(page.locator("#tCalc")).toContainText("dont trajet 0h50");
  await page.click("#tSave");
  await expect.poll(() => compte.docs.get("ot_62618")?.trajet?.["2026-03-10"]).toBe(50);
  await page.locator("#tasks .task", { hasText: "EARL Test" }).click();
  await expect(page.locator("#tTraj")).toHaveValue("50");
  // un trajet sans n° d'OT est refusé
  await page.click("#tCancel");
  await page.click("#addTask");
  await page.selectOption("#tStart", "13:00");
  await page.selectOption("#tEnd", "14:00");
  await page.selectOption("#tTraj", "30");
  await page.click("#tSave");
  await expect(page.locator("#tErr")).toContainText("n° d'OT");
  // la feuille de la semaine se fabrique toujours
  await page.click("#tCancel");
  await telecharger(page, "wView");
  await expect(page.locator("#wPreview canvas").first()).toBeVisible();
  expect(erreurs).toEqual([]);
});

test("profil : plus de case adresse mail, l'ancienne adresse est effacée, et le bouton Mail fabrique quand même le PDF", async ({ page }) => {
  const compte = nouveauCompte();
  compte.docs.set("profil", { prenom: "Lucas", nom: "Sanguina", matricule: "ALSA", lieu: "CZ", mail: "chef@exemple.fr" });
  const erreurs = await ouvrir(page, compte);
  await expect.poll(() => "mail" in (compte.docs.get("profil") || {})).toBe(false);
  expect(compte.docs.get("profil").matricule).toBe("ALSA");
  await page.click("#btnProfil");
  await expect(page.locator("#pMail")).toHaveCount(0);
  await page.click("#tabH");
  await saisirIntervention(page, "EARL Test");
  await telecharger(page, "wMail");
  await expect(page.locator("#vProfil")).toBeHidden();
  expect(erreurs).toEqual([]);
});

test("barre du bas : seulement « Aperçu » et « Partager », et « Partager » fabrique le PDF (heures, frais, fiche OT)", async ({ page }) => {
  const erreurs = await ouvrir(page, nouveauCompte());
  const barre = page.locator("#abarIn button");
  // heures : une journée fictive
  await saisirIntervention(page, "GAEC DU TEST");
  await expect(barre).toHaveText(["Aperçu", "Partager"]);
  await barre.filter({ hasText: "Partager" }).click();
  // frais : un ticket fictif (forfait repas), plus de bouton « Ticket » en bas mais toujours le gros cadre en haut
  await page.click("#tabF");
  await expect(barre).toHaveText(["Aperçu", "Partager"]);
  await expect(page.locator("#scanBox")).toBeVisible();
  await page.click("#addForfait");
  await page.click("#eSave");
  await barre.filter({ hasText: "Partager" }).click();
  // fiche OT fictive
  await page.click("#tabO");
  await page.fill("#otNew", "62618");
  await page.click("#otNewBtn");
  await expect(barre).toHaveText(["Aperçu", "Partager"]);
  await barre.filter({ hasText: "Partager" }).click();
  await expect.poll(() => page.evaluate(() => window.__pdfs.length)).toBe(3);
  const pdfs = await page.evaluate(() => window.__pdfs);
  expect(pdfs.map(p => p.filename)).toEqual(["Heures_S11_2026.pdf", "Note_de_frais_03_2026.pdf", "Fiche_OT_62618.pdf"]);
  for (const p of pdfs) { expect(p.debut).toBe("%PDF"); expect(p.taille).toBeGreaterThan(2000); }
  expect(erreurs).toEqual([]);
});

test("OT : pas de barre en bas sur la liste des fiches, Aperçu + Partager sur une fiche ouverte", async ({ page }) => {
  const erreurs = await ouvrir(page, nouveauCompte());
  await page.click("#tabO");
  await expect(page.locator("#abar")).toBeHidden();
  await page.fill("#otNew", "62618");
  await page.click("#otNewBtn");
  await expect(page.locator("#abar")).toBeVisible();
  await expect(page.locator("#abarIn button")).toHaveText(["Aperçu", "Partager"]);
  await page.click("#otBack");
  await expect(page.locator("#abar")).toBeHidden();
  await page.click("#tabH");
  await expect(page.locator("#abarIn button")).toHaveText(["Aperçu", "Partager"]);
  expect(erreurs).toEqual([]);
});

test("heures sup : choisies dans l'intervention, affichées, imprimées en bas de la feuille, pas recopiées avec la veille", async ({ page }) => {
  const compte = nouveauCompte();
  await ouvrir(page, compte);
  await page.click("#addTask");
  await page.selectOption("#tStart", "08:00");
  await page.selectOption("#tEnd", "10:00");
  await page.fill("#tOt", "62618");
  await page.fill("#tClient", "GAEC DU TEST");
  await page.selectOption("#tHs", "90");
  await page.click("#tSave");
  await expect(page.locator("#tasks")).toContainText("dont 1h30 sup");
  expect(compte.docs.get("j_2026-03-10").tasks[0].hs).toBe(90);
  // ce qui est écrit sur la feuille du jour
  const textes = await page.evaluate(() => { const out = []; weekDoc(() => { const d = new window.jspdf.jsPDF({ unit: "mm", format: "a4" }); const t = d.text.bind(d); d.text = (s, ...a) => { out.push(String(s)); return t(s, ...a); }; return d; }); return out; });
  expect(textes).toContain("62618");
  expect(textes).toContain("1h30");
  // le lendemain : « Recopier la veille » ne recopie pas les heures sup
  await page.locator("#days .day").nth(2).click();
  await page.click("#copyPrev");
  await expect.poll(() => (compte.docs.get("j_2026-03-11") || { tasks: [] }).tasks.length).toBe(1);
  expect(compte.docs.get("j_2026-03-11").tasks[0].hs).toBeUndefined();
});

test("absence : un appui sur le motif, enregistré, résumé sur le bouton et gardé à la réouverture (plus de case lieu)", async ({ page }) => {
  const compte = nouveauCompte();
  await ouvrir(page, compte);
  await page.click("#addAbs");
  await page.click("#absSug >> text=RTT");
  await expect(page.locator("#dLieu")).toHaveCount(0);
  await page.click("#dSave");
  await expect(page.locator("#addAbs")).toHaveText("Absence : RTT");
  expect(compte.docs.get("j_2026-03-10")).toMatchObject({ absence: "RTT", absDuree: "jour" });
  await page.reload();
  await page.click("#addAbs");
  await expect(page.locator("#dAbs")).toHaveValue("RTT");
  // toucher « Ajouter une intervention » referme le formulaire
  await page.click("#aCancel");
  await expect(page.locator("#absForm")).toBeHidden();
});

test("anciennes heures sup (saisies avant) : visibles dans « Absence, autre lieu » et toujours imprimées", async ({ page }) => {
  const compte = nouveauCompte();
  compte.docs.set("j_2026-03-10", { tasks: [{ id: "a", start: "08:00", end: "10:00", ot: "1" }], hs: [{ ot: "62618", h: "2h" }] });
  await ouvrir(page, compte);
  await page.click("#addAbs");
  await expect(page.locator("#hsOld")).toBeVisible();
  await expect(page.locator(".hsOt")).toHaveValue("62618");
});

test("semaine : jours vides sans tiret, total de la semaine affiché une seule fois", async ({ page }) => {
  await ouvrir(page, nouveauCompte());
  await saisirIntervention(page, "GAEC DU TEST");
  const valeurs = await page.locator("#days em.hv").allTextContents();
  expect(valeurs.filter(v => v === "")).toHaveLength(6);
  await expect(page.locator("#wInfo")).toHaveText("");
});

// ce qui est écrit sur les feuilles de la semaine
const textesFeuille = page => page.evaluate(() => { const out = []; weekDoc(() => { const d = new window.jspdf.jsPDF({ unit: "mm", format: "a4" }); const t = d.text.bind(d); d.text = (s, ...a) => { out.push(String(s)); return t(s, ...a); }; return d; }); return out; });

test("absence : congé d'une demi-journée (matin), affiché dans la journée et imprimé", async ({ page }) => {
  const compte = nouveauCompte();
  await ouvrir(page, compte);
  await page.click("#addAbs");
  await expect(page.locator("#absDurBox")).toBeHidden(); // pas de motif : pas de durée à choisir
  await page.click("#absSug >> text=Congé");
  await expect(page.locator("#absDur button[data-v=jour]")).toHaveAttribute("aria-pressed", "true"); // journée par défaut
  await page.click("#absDur button[data-v=matin]");
  await page.click("#dSave");
  expect(compte.docs.get("j_2026-03-10")).toMatchObject({ absence: "Congé", absDuree: "matin" });
  await expect(page.locator("#addAbs")).toHaveText("Absence : Congé (matin)");
  await expect(page.locator("#tasks .task.abs")).toContainText("Matin");
  // l'après-midi travaillé reste saisissable normalement
  await page.click("#addTask");
  await page.selectOption("#tStart", "13:30");
  await page.selectOption("#tEnd", "17:15");
  await page.fill("#tClient", "GAEC DU TEST");
  await page.click("#tSave");
  await expect(page.locator("#dTotal")).toContainText("3h45");
  const textes = await textesFeuille(page);
  expect(textes).toContain("Congé (matin)");
  expect(textes).toContain("ABSENCE : CONGÉ"); // écrit dans la grille, de 8h15 à la pause midi
  expect(textes).toContain("08h15 - 12h00");
});

test("absence : récup d'heures, on choisit ses heures, non comptées, dans la frise et sur la feuille", async ({ page }) => {
  const compte = nouveauCompte();
  await ouvrir(page, compte);
  await saisirIntervention(page, "GAEC DU TEST"); // 8h-10h
  await page.click("#addAbs");
  await page.click("#absSug >> text=Récup");
  await expect(page.locator("#absDur button[data-v=heures]")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#absHBox")).toBeVisible();
  // fin avant le début : refusé
  await page.selectOption("#absDe", "16:00");
  await page.selectOption("#absA", "14:00");
  await page.click("#dSave");
  await expect(page.locator("#aErr")).toBeVisible();
  await page.selectOption("#absDe", "14:00");
  await page.selectOption("#absA", "16:30");
  await expect(page.locator("#absCalc")).toContainText("2h30");
  await page.click("#dSave");
  expect(compte.docs.get("j_2026-03-10")).toMatchObject({ absence: "Récup", absDuree: "heures", absDe: "14:00", absA: "16:30" });
  await expect(page.locator("#addAbs")).toHaveText("Absence : Récup de 14h00 à 16h30 (2h30)");
  await expect(page.locator("#dTotal")).toContainText("2h00"); // la récup n'est pas comptée comme du travail
  await expect(page.locator("#days .day.sel .mj i.abs")).toHaveCount(1); // visible aussi dans la miniature du jour
  const textes = await textesFeuille(page);
  expect(textes).toContain("Récup de 14h00 à 16h30 (2h30)");
  expect(textes).toContain("ABSENCE : RÉCUP");
  // retour au formulaire : tout est relu
  await page.click("#tasks .task.abs");
  await expect(page.locator("#absDe")).toHaveValue("14:00");
  await expect(page.locator("#absA")).toHaveValue("16:30");
  // effacer le motif efface aussi la durée
  await page.fill("#dAbs", "");
  await page.click("#dSave");
  const j = compte.docs.get("j_2026-03-10");
  expect(j.absence).toBe("");
  expect(j.absDuree).toBeUndefined();
  expect(j.absDe).toBeUndefined();
});

test("absence : un congé d'une journée entière s'imprime dans la grille de la feuille, même sans intervention", async ({ page }) => {
  const compte = nouveauCompte();
  await ouvrir(page, compte);
  await page.click("#addAbs");
  await page.click("#absSug >> text=Congé");
  await page.click("#dSave");
  await expect(page.locator("#tasks .task.abs")).toContainText("Journée");
  const textes = await textesFeuille(page);
  expect(textes).toContain("Congé");
  expect(textes).toContain("ABSENCE : CONGÉ");
  expect(textes).toContain("08h15 - 17h15");
});

// Glisse un doigt sur l'écran (comme un vrai toucher), de (x, y) jusqu'à dy pixels plus bas.
async function glisser(page, x, y, dy, { pas = 10, attente = 16 } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const t = (type, yy) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: yy }] });
  await t("touchStart", y);
  for (let i = 1; i <= pas; i++) { await t("touchMove", y + dy * i / pas); await page.waitForTimeout(attente); }
  await t("touchEnd", y + dy);
}
test.describe("formulaire en feuille", () => {
  test.use({ hasTouch: true });
  test("on le ferme en le descendant avec le doigt, n'importe où dessus ; un petit mouvement lent ne le ferme pas", async ({ page }) => {
    const erreurs = await ouvrir(page, nouveauCompte());
    await page.click("#addTask");
    await expect(page.locator("#taskForm")).toBeVisible();
    await page.waitForTimeout(500);
    const box = await page.locator("#tfTitle").boundingBox(); // le doigt sur le titre, pas sur la petite barre grise
    await glisser(page, box.x + 40, box.y + 5, 30, { pas: 6, attente: 60 });
    await page.waitForTimeout(400);
    await expect(page.locator("#taskForm")).toBeVisible();
    await glisser(page, box.x + 40, box.y + 5, 250);
    await expect(page.locator("#taskForm")).toBeHidden();
    await expect(page.locator("#addTask")).toBeVisible();
    expect(erreurs).toEqual([]);
  });
});

test("fiche OT imprimée : même taille d'écriture dans toutes les cases, et la case TOTAL ne dépasse pas du tableau", async ({ page }) => {
  const erreurs = await ouvrir(page, nouveauCompte());
  const r = await page.evaluate(() => {
    const o = { diag: "Puissance trop faible au banc.", travaux: Array.from({ length: 14 }, (_, i) => `Opération ${i + 1} : dépose, contrôle et remontage de la pièce, puis essai sur route et vérification complète des réglages avec le client.`).join("\n"), fonctionnel: "oui" };
    const doc = new window.jspdf.jsPDF({ unit: "mm", format: "a4" });
    const tailles = {}, traits = [];
    const t0 = doc.text.bind(doc), l0 = doc.line.bind(doc);
    doc.text = (t, ...a) => { const s = String(t); if (s.startsWith("Puissance")) tailles.diag = doc.getFontSize(); if (s.startsWith("Opération 1 ")) tailles.travaux = doc.getFontSize(); return t0(t, ...a); };
    const r0 = doc.rect.bind(doc);
    doc.line = (x1, y1, x2, y2, ...a) => { traits.push([x1, y1, x2, y2]); return l0(x1, y1, x2, y2, ...a); };
    doc.rect = (x, y, w, h, ...a) => { traits.push([x, y, x, y + h], [x + w, y, x + w, y + h]); return r0(x, y, w, h, ...a); };
    otSheet(doc, o, [{ date: "2026-03-09", min: 240 }], { matricule: "ALSA" });
    // bord droit du tableau : le trait le plus à droite au-dessus de la ligne du bas, comparé à celui de la ligne du bas
    const droite = (ya, yb) => Math.max(...traits.filter(([, y1, , y2]) => Math.min(y1, y2) >= ya && Math.max(y1, y2) <= yb).flatMap(([x1, , x2]) => [x1, x2]));
    return { tailles, haut: droite(185, 201.5), bas: droite(200.5, 207.5) };
  });
  expect(r.tailles.diag).toBeDefined();
  expect(r.tailles.diag).toBe(r.tailles.travaux); // le diagnostic court est écrit à la même taille que les travaux longs
  expect(r.bas).toBeLessThanOrEqual(r.haut + 0.3); // la case TOTAL s'arrête au bord du tableau
  expect(erreurs).toEqual([]);
});

/* ---------- interface « Anthracite » ---------- */
test("journée à l'échelle : un trou se remplit d'un appui, avec les bonnes heures déjà choisies", async ({ page }) => {
  const compte = nouveauCompte();
  compte.docs.set("j_2026-03-10", { tasks: [{ id: "a", start: "08:15", end: "10:00", ot: "1", client: "PREMIER" }, { id: "b", start: "11:30", end: "12:00", ot: "2", client: "SECOND" }], hs: [] });
  const erreurs = await ouvrir(page, compte);
  const trou = page.locator("#tasks .libre");
  await expect(trou).toHaveCount(1);
  await expect(trou).toContainText("1h30");
  await trou.click();
  await expect(page.locator("#tStart")).toHaveValue("10:00");
  await expect(page.locator("#tEnd")).toHaveValue("11:30");
  await page.fill("#tClient", "ENTRE DEUX");
  await page.click("#tSave");
  await expect(trou).toHaveCount(0);
  await expect(page.locator("#dTotal")).toContainText("3h45");
  // une longue intervention prend plus de place qu'une courte
  const h = async t => (await page.locator("#tasks .task", { hasText: t }).boundingBox()).height;
  expect(await h("PREMIER")).toBeGreaterThan(await h("SECOND"));
  expect(erreurs).toEqual([]);
});

test("journée à l'échelle : la pause midi coupe une longue intervention en deux morceaux de la même couleur, comptés une seule fois", async ({ page }) => {
  const compte = nouveauCompte();
  compte.docs.set("j_2026-03-10", { tasks: [{ id: "a", start: "08:00", end: "17:00", ot: "62618", client: "GAEC DU TEST" }], hs: [] });
  await ouvrir(page, compte);
  await expect(page.locator("#dTotal")).toContainText("8h00");
  await expect(page.locator("#tasks .suite")).toContainText("Suite : GAEC DU TEST");
  await expect(page.locator("#days .day.sel .mj i")).toHaveCount(2);
  const c = s => page.locator(s).evaluate(e => getComputedStyle(e).backgroundColor);
  expect(await c('#tasks .task[data-id="a"] .c')).toBe(await c("#tasks .suite .c"));
  await page.click("#tasks .suite"); // le deuxième morceau ouvre la même intervention
  await expect(page.locator("#tEnd")).toHaveValue("17:00");
});

test("barre du bas : frais du mois et nombre d'OT à rédiger, visibles depuis toutes les rubriques", async ({ page }) => {
  const compte = nouveauCompte();
  compte.docs.set("j_2026-03-10", { tasks: [{ id: "a", start: "08:00", end: "10:00", ot: "62618", client: "GAEC DU TEST" }], hs: [] });
  compte.docs.set("f_1", { date: "2026-03-04", cat: "carburant", ttc: 61.2, tva: 10.2 });
  await ouvrir(page, compte);
  for (const onglet of ["#tabH", "#tabF", "#btnProfil", "#tabO"]) {
    await page.click(onglet);
    await expect(page.locator("#bdgF")).toHaveText("61 €");
    await expect(page.locator("#bdgO")).toHaveText("1");
  }
});

test("OT : un n° inconnu tapé dans la recherche se crée d'un appui", async ({ page }) => {
  const erreurs = await ouvrir(page, nouveauCompte());
  await page.click("#tabO");
  await page.fill("#otSearch", "62700");
  await page.click("text=Créer la fiche OT 62700");
  await expect(page.locator("#otTitle")).toHaveText("OT 62700");
  await page.click('#otJump button:has-text("Travaux")');
  await expect(page.locator('#otJump button:has-text("Travaux")')).toHaveAttribute("aria-current", "true");
  expect(erreurs).toEqual([]);
});

test("affichage : rien ne dépasse de l'écran, du petit téléphone à l'ordinateur, et les boutons du haut restent visibles", async ({ page }) => {
  const compte = nouveauCompte();
  compte.docs.set("j_2026-03-10", { tasks: [{ id: "a", start: "08:15", end: "12:15", ot: "62618", client: "GAEC AU NOM VRAIMENT TRES LONG DE LA VALLEE", mat: "Moissonneuse-batteuse", hs: 90 }], hs: [] });
  compte.docs.set("f_1", { date: "2026-03-04", cat: "divers", ttc: 1261.25, tva: 210.2, commerce: "Quincaillerie de la grande rue" });
  await ouvrir(page, compte);
  // l'écriture est celle du téléphone : on essaie aussi avec des lettres plus larges (certains Android)
  for (const ecart of ["", "*{letter-spacing:.07em!important}"]) {
    if (ecart) await page.addStyleTag({ content: ecart });
    for (const width of [320, 360, 375, 390, 1100]) {
      await page.setViewportSize({ width, height: 700 });
      for (const onglet of ["#tabH", "#tabF", "#tabO", "#btnProfil"]) {
        await page.click(onglet);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${onglet} à ${width}${ecart ? " (lettres larges)" : ""}`).toBeLessThanOrEqual(0);
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 500 });
  await page.click("#tabO");
  await page.click('#otList .task[data-n="62618"]');
  await page.locator("#oTravaux").scrollIntoViewIfNeeded();
  await expect(page.locator("#abarIn button").first()).toBeInViewport(); // Aperçu et Partager toujours sous la main
});

test("logo Allin : même taille et même place dans toutes les rubriques", async ({ page }) => {
  await ouvrir(page, nouveauCompte());
  for (const width of [320, 360, 390, 1100]) {
    await page.setViewportSize({ width, height: 700 });
    const cadres = [];
    for (const onglet of ["#tabH", "#tabF", "#tabO", "#btnProfil"]) {
      await page.click(onglet);
      cadres.push(await page.evaluate(() => { const r = document.querySelector(".top .logo").getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(" "); }));
    }
    expect(new Set(cadres).size, `à ${width} : ${cadres.join(" | ")}`).toBe(1);
  }
});

test("fiche OT imprimée : aucune ligne de texte ne dépasse dans la colonne « Temps passé »", async ({ page }) => {
  const erreurs = await ouvrir(page, nouveauCompte());
  const r = await page.evaluate(() => {
    const vraies = { "œ": 944, "u": 556, "v": 500, "r": 333, "é": 556, " ": 278, "A": 667, "V": 667, "€": 556, "m": 833, "…": 1000 }; // largeurs officielles d'Helvetica
    const essais = ["œuvré ", "AV ", "vœu ", "muré €uré "].flatMap(m => [40, 400].map(n => m.repeat(n)));
    return essais.map(texte => {
      const doc = new window.jspdf.jsPDF({ unit: "mm", format: "a4" });
      const t0 = doc.text.bind(doc), l0 = doc.line.bind(doc), lignes = [], traits = [];
      doc.text = (t, x, y, ...a) => { const s = String(t); if (s.length > 25 && [...s].every(c => vraies[c])) lignes.push({ y, fin: x + [...s].reduce((n, c) => n + vraies[c], 0) / 1000 * doc.getFontSize() * 25.4 / 72 }); return t0(t, x, y, ...a); };
      doc.line = (x1, y1, x2, y2, ...a) => { if (Math.abs(x1 - x2) < 3 && y2 - y1 > 100) traits.push([x1, x2]); return l0(x1, y1, x2, y2, ...a); };
      otSheet(doc, { travaux: texte, diag: texte.slice(0, 200) }, [], {});
      const trait = traits.map(([a, b]) => Math.min(a, b)).sort((a, b) => a - b); // Technicien, Travaux, Temps passé, Trajet
      return { texte: texte.slice(0, 12), n: lignes.length, traits: trait.length, reste: Math.min(...lignes.map(l => trait[trait.length - 2] - l.fin)) };
    });
  });
  for (const e of r) { expect(e.n, JSON.stringify(e)).toBeGreaterThan(1); expect(e.reste, JSON.stringify(e)).toBeGreaterThan(0.3); }
  expect(erreurs).toEqual([]);
});

test("design verre : la barre flottante ne cache jamais la fin de la page, et le texte des blocs reste lisible en clair comme en sombre", async ({ page }) => {
  const compte = nouveauCompte();
  const t = (i, a, b) => ({ id: "t" + i, start: a, end: b, ot: "6260" + i, client: "CLIENT " + i });
  compte.docs.set("j_2026-03-10", { tasks: [t(1, "08:00", "09:00"), t(2, "09:00", "10:00"), t(3, "10:00", "11:00"), t(4, "11:00", "12:00"), t(5, "13:00", "14:00"), { ...t(6, "14:00", "15:00"), ot: "", client: "Atelier" }], hs: [] });
  await ouvrir(page, compte);
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    await page.click("#tabH");
    // contraste du blanc sur chaque bloc (4,5 = minimum conseillé pour lire facilement)
    const contrastes = await page.locator("#tasks .task:not(.midi) .c").evaluateAll(els => els.map(e => {
      const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      const lum = c => { cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); const [r, g, b] = [...cv.getImageData(0, 0, 1, 1).data].map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
      const couleurs = getComputedStyle(e).backgroundImage.match(/color\(srgb [^)]*\)|rgba?\([^)]*\)/g);
      return Math.min(...couleurs.map(c => 1.05 / (lum(c) + .05)));
    }));
    expect(contrastes).toHaveLength(6);
    for (const c of contrastes) expect(c).toBeGreaterThanOrEqual(4.5);
    // tout en bas de chaque rubrique, le dernier élément est au-dessus de la barre et du bouton d'ajout
    for (const [onglet, dernier, barre] of [["#tabH", "#addAbs", "#addTask"], ["#tabF", "#expList", "#scanBox"], ["#tabO", "#otListView .sheet > .hint", "#otListView .dock .btn"], ["#btnProfil", "#accOut", ".nav"]]) {
      await page.click(onglet); await auRepos(page);
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      const d = await page.locator(dernier).boundingBox(), b = await page.locator(barre).boundingBox();
      expect(d.y + d.height, `${onglet} (${colorScheme})`).toBeLessThanOrEqual(b.y);
    }
  }
});

test("frais : le nom du mois ne touche jamais le total, même « Septembre » avec plus de 1000 €", async ({ page }) => {
  const compte = nouveauCompte();
  compte.docs.set("f_1", { date: "2026-02-04", cat: "divers", ttc: 9, tva: 1 });
  compte.docs.set("f_2", { date: "2025-12-04", cat: "divers", ttc: 112, tva: 1 });
  compte.docs.set("f_3", { date: "2025-09-04", cat: "divers", ttc: 1888.88, tva: 1 });
  await ouvrir(page, compte);
  await page.click("#tabF");
  const etat = () => page.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById("mTitle")); return { ecart: document.getElementById("sTot").getBoundingClientRect().left - r.getBoundingClientRect().right, taille: document.getElementById("mTitle").style.fontSize, debord: document.documentElement.scrollWidth - innerWidth }; });
  for (const width of [390, 375, 360, 320]) {
    await page.setViewportSize({ width, height: 700 });
    await page.evaluate(() => { month = new Date(2026, 2, 1); renderMonth(); });
    for (let i = 0; i < 6; i++) { await page.click("#mPrev"); await auRepos(page); const e = await etat(); expect(e.ecart, `${width}, ${i + 1} mois avant`).toBeGreaterThanOrEqual(3); expect(e.debord).toBeLessThanOrEqual(0); if (i === 0 && width === 390) expect(e.taille).toBe(""); }
  }
});

/* ---------- animations ---------- */
const auRepos = async page => { await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); await page.waitForFunction(REPOS); }; // le mouvement commence à l'image suivante
const REPOS = () => document.getAnimations().every(a => a.effect.getTiming().iterations === Infinity) && !document.querySelector("[data-ferme],[data-fantome],[data-bouge],[data-neuf],[data-anime],.t-digit-group,.coche,main [inert]");
const JOURNEE = { tasks: [{ id: "a", start: "08:15", end: "10:30", ot: "70111", client: "PREMIER" }, { id: "b", start: "13:00", end: "15:30", ot: "70112", client: "SECOND" }], hs: [] };
const compteAnime = () => { const c = nouveauCompte(); c.docs.set("j_2026-03-10", structuredClone(JOURNEE)); c.docs.set("f_1", { date: "2026-03-04", cat: "carburant", ttc: 61.2, tva: 10.2 }); return c; };

test("animations : une fois l'écran au repos, tout est exactement comme sans elles", async ({ browser }) => {
  const vues = [];
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: "fr-FR", timezoneId: "Europe/Paris", serviceWorkers: "block", reducedMotion });
    const erreurs = await ouvrir(page, compteAnime()), l = [];
    const voir = async () => { await auRepos(page); l.push(await page.evaluate(() => [...document.querySelectorAll("main *:not(option),.nav *")].filter(e => e.offsetParent).map(e => { const r = e.getBoundingClientRect(); return e.tagName + (e.id || e.className) + [r.x, r.y, r.width, r.height].map(v => v.toFixed(1)) + (e.children.length ? "" : e.textContent); }))); };
    await voir(); await page.click("#tasks .libre"); await page.click("#tSave"); await voir();
    await page.click("#tasks .task >> nth=0"); await page.click("#tDel"); await page.click("#tDel"); await voir();
    for (const s of ["#days .day >> nth=0", "#wPrev", "#wToday", "#tabF", "#mPrev", "#mNext"]) { await page.click(s); await voir(); }
    await page.click("#addForfait"); await page.click("#eSave"); await voir();
    for (const s of ["#tabO", ".ot-filters button >> nth=2", "#otList .task", ".yn[data-k=devis] button", "#otBack", "#btnProfil", "#tabH"]) { await page.click(s); await voir(); }
    expect(erreurs).toEqual([]); vues.push(l); await page.close();
  }
  vues[0].forEach((v, i) => expect(v, "étape " + (i + 1)).toEqual(vues[1][i]));
});

test("animations : un double appui n'enregistre ni ne supprime deux fois, et le bon total est écrit tout de suite", async ({ page }) => {
  const compte = compteAnime(), erreurs = await ouvrir(page, compte);
  await page.click("#tasks .libre"); await auRepos(page);
  const b = await page.locator("#tSave").boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.click(x, y); expect(await page.locator("#dTotal").textContent()).toBe("6h15"); await page.mouse.click(x, y);
  await page.waitForFunction(REPOS); expect(compte.docs.get("j_2026-03-10").tasks).toHaveLength(3);
  expect(erreurs).toEqual([]);
});

test("animations : sans animations.js ou sans animations.css, l'appli marche pareil", async ({ browser }) => {
  for (const absent of ["animations.js", "animations.css"]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" }), compte = compteAnime();
    await page.addInitScript(f => new MutationObserver(l => l.forEach(m => m.addedNodes.forEach(n => { if ((n.src || n.href || "").endsWith(f)) { n.type = "bloque"; n.remove(); } }))).observe(document, { childList: true, subtree: true }), absent);
    const erreurs = await ouvrir(page, compte); await page.evaluate(f => document.querySelectorAll("link,script").forEach(n => (n.src || n.href || "").endsWith(f) && n.remove()), absent);
    await page.click("#tasks .libre"); await page.click("#tSave"); await expect(page.locator("#taskForm")).toBeHidden();
    await expect(page.locator("#dTotal")).toHaveText("6h15"); await page.click("#tabF"); await expect(page.locator("#sTot")).toHaveText("61,20 €"); expect(erreurs).toEqual([]); await page.close();
  }
});
