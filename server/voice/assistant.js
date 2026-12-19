// assistant.js — relie la compréhension (intents.js) aux outils (tools.js).
//
// planifier(texte, ctx) découpe la phrase en étapes (un ordre par étape) ; executer(étape, ctx) en
// exécute une. Entre les deux, le serveur peut préférer OpenAI si une étape n'est pas comprise.
// repondre(texte, ctx) fait les deux, avec les règles locales seulement.
import { comprendre, trouverPiece, decouper, peutContenirCode, ALLUMER, ETEINDRE, OUVRIR, FERMER } from "./intents.js";
import { parNom } from "./tools.js";

const NOM = "Kora";   // nom de l'assistante (et mot d'éveil, voir intents.js)
const AIDE = "Je suis Kora. Je gère les lumières, le ventilateur, l'arrosage, les portes, les modes et la musique, et je donne la température.";

// intent -> [outil, arguments]
function choisirOutil({ intent, slots = {} }) {
  switch (intent) {
    case "lumiere": return slots.piece ? ["allumer_lumiere", { piece: slots.piece, on: slots.on }] : null;
    case "ventilateur": return ["ventilateur", { on: slots.on }];
    case "arrosage": return ["arrosage", { on: slots.on }];
    case "porte_ouvrir": return ["porte_salon", { ouvrir: true, code: slots.code }];
    case "porte_fermer": return ["porte_salon", { ouvrir: false }];
    case "portail_ouvrir": return ["portail", { ouvrir: true }];
    case "portail_fermer": return ["portail", { ouvrir: false }];
    case "scenario": return ["scenario", { nom: slots.nom }];
    case "acquitter_alarme": return ["acquitter_alarme", {}];
    case "temperature": return ["lire_mesure", { quoi: "temperature" }];
    case "humidite": return ["lire_mesure", { quoi: "humidite" }];
    case "poubelle": return ["lire_mesure", { quoi: "poubelle" }];
    case "porte_etat": return ["lire_mesure", { quoi: "porte" }];
    case "etat_maison": return ["lire_mesure", { quoi: "resume" }];
    case "son_jouer": return ["jouer_son", { son: slots.son, titre: slots.titre || undefined }];
    case "son_suivant": return ["chanson_suivante", {}];
    case "son_arreter": return ["arreter_son", {}];
    case "son_volume": return ["volume_son", { sens: slots.sens }];
    default: return null;
  }
}

// Étapes de la phrase : { etapes, complet, sensible }
// complet : tout est compris par les règles ; sensible : peut contenir le code de la porte.
function planifier(texte, ctx) {
  ctx.session = ctx.session || {};
  const { attente, allumer } = ctx.session;
  ctx.session.attente = null;            // une question ne vaut que pour la phrase suivante
  const sensible = peutContenirCode(texte, attente === "porte_ouvrir");

  let lumiere = attente === "piece" ? { on: allumer } : null;   // ordre de lumière à compléter par une pièce
  const lire = (morceau) => {
    let c = comprendre(morceau);
    // réponse à « Quel est le code de la porte ? »
    if (attente === "porte_ouvrir" && (c.intent === "code" || c.slots?.code)) c = { intent: "porte_ouvrir", slots: { code: c.slots.code } };
    // « … et de la cuisine », « … et allume la chambre », ou réponse à « Dans quelle pièce ? »
    const piece = c.intent === "inconnu" && lumiere && !OUVRIR.test(c.texte) && !FERMER.test(c.texte) && trouverPiece(c.texte);
    if (piece) c = { intent: "lumiere", slots: { piece, on: ALLUMER.test(c.texte) || (lumiere.on && !ETEINDRE.test(c.texte)) }, texte: c.texte };
    lumiere = c.intent === "lumiere" ? c.slots : null;
    return { ...c, morceau };
  };
  let etapes = decouper(texte).map(lire);
  if (etapes.length > 1) {                                                       // « Kora, … »
    const utiles = etapes.filter((c) => c.intent !== "eveil");
    etapes = utiles.length ? utiles : etapes.slice(0, 1);
  }
  const compris = (c) => c.intent !== "inconnu" && c.intent !== "code";
  // rien de compris morceau par morceau : on essaie la phrase entière
  if (etapes.length > 1 && !etapes.some(compris)) etapes = [lire(texte)];
  if (etapes.length > 1) etapes = etapes.map((c) => ({ ...c, partie: true }));
  return { etapes, complet: etapes.every(compris), sensible };
}

function executer(c, ctx) {
  if (c.intent === "aide") return { phrase: AIDE, intent: "aide" };
  if (c.intent === "nom") return { phrase: `Je m'appelle ${NOM}, l'assistante de la maison.`, intent: "nom" };
  if (c.intent === "eveil") return { phrase: "Oui ? Je vous écoute.", intent: "eveil" };
  if (c.intent === "lumiere" && !c.slots.piece) {
    ctx.session.attente = "piece"; ctx.session.allumer = c.slots.on;
    return { phrase: "Dans quelle pièce ? Salon, cuisine, chambre, bureau ou extérieur.", intent: "lumiere" };
  }
  const choix = choisirOutil(c);
  if (!choix) {
    return { phrase: c.partie ? `Je n'ai pas compris « ${c.morceau} ».` : "Je n'ai pas compris. Dites « aide » pour savoir ce que je sais faire.", intent: c.intent };
  }
  const [outil, args] = choix;
  return { phrase: parNom[outil].run(args, ctx), intent: c.intent, outil, args };
}

// Réponses de plusieurs étapes en une phrase : sans répétition, la question éventuelle en dernier.
function assembler(resultats) {
  const phrases = [...new Set(resultats.map((r) => r.phrase))];
  const question = (p) => p.includes(" ?");
  return [...phrases.filter((p) => !question(p)), ...phrases.filter(question)].join(" ");
}

function repondre(texte, ctx) {
  const resultats = planifier(texte, ctx).etapes.map((c) => executer(c, ctx));
  return { ...resultats[0], phrase: assembler(resultats) };
}

export { repondre, planifier, executer, assembler, AIDE, NOM };
