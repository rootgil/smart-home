// assistant.js — relie la compréhension (intents.js) aux outils (tools.js).
// repondre(texte, ctx) -> { phrase, intent, outil, args }
import { comprendre } from "./intents.js";
import { parNom } from "./tools.js";

const AIDE = "Je peux allumer ou éteindre les lumières, le ventilateur, lancer l'arrosage, ouvrir la porte avec le code ou le portail, " +
  "lancer les modes absent, nuit et retour, mettre de la musique ou des sons dans une pièce, et donner la température, l'humidité ou le niveau de la poubelle.";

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
    case "son_jouer": return ["jouer_son", { son: slots.son, titre: slots.titre || undefined, piece: slots.piece || undefined }];
    case "son_arreter": return ["arreter_son", { piece: slots.piece || undefined }];
    case "son_volume": return ["volume_son", { sens: slots.sens, piece: slots.piece || undefined }];
    default: return null;
  }
}

function repondre(texte, ctx) {
  ctx.session = ctx.session || {};
  const c = comprendre(texte);

  // Réponse à une question en attente (ex. le code de la porte)
  if (ctx.session.attente === "porte_ouvrir" && (c.intent === "code" || c.slots?.code)) {
    const args = { ouvrir: true, code: c.slots.code };
    return { phrase: parNom.porte_salon.run(args, ctx), intent: "porte_ouvrir", outil: "porte_salon", args };
  }
  if (ctx.session.attente && c.intent !== "code") ctx.session.attente = null;   // l'utilisateur est passé à autre chose

  if (c.intent === "aide") return { phrase: AIDE, intent: "aide" };
  if (c.intent === "lumiere" && !c.slots.piece) return { phrase: "Dans quelle pièce ? Salon, cuisine, chambre, bureau ou extérieur.", intent: "lumiere" };

  const choix = choisirOutil(c);
  if (!choix) return { phrase: "Je n'ai pas compris. Dites « aide » pour savoir ce que je sais faire.", intent: c.intent };
  const [outil, args] = choix;
  return { phrase: parNom[outil].run(args, ctx), intent: c.intent, outil, args };
}

export { repondre, AIDE };
