// intents.js — compréhension des phrases (français) pour l'assistant vocal SmartHome (route POST /api/voice).
// Sans dépendance, sans internet : règles simples, faciles à lire et à compléter.
// Entrée : le texte reconnu. Sortie : { intent, slots } ou { intent: "inconnu" }.

const PIECES = {
  salon: "salon", cuisine: "cuisine", chambre: "chambre", bureau: "bureau",
  exterieur: "exterieur", dehors: "exterieur", cour: "exterieur", facade: "exterieur",
};
const CHIFFRES = { zero: "0", un: "1", une: "1", deux: "2", trois: "3", quatre: "4", cinq: "5", six: "6", sept: "7", huit: "8", neuf: "9" };

function normaliser(texte) {
  return String(texte || "")
    .toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")    // enlève les accents
    .replace(/[’']/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// "un deux trois quatre" ou "1234" ou "12 34" -> "1234"
function extraireCode(t) {
  const mots = t.split(" ").map((m) => (CHIFFRES[m] !== undefined ? CHIFFRES[m] : m));
  const chiffres = mots.filter((m) => /^\d+$/.test(m)).join("");
  return chiffres.length >= 4 && chiffres.length <= 6 ? chiffres : null;
}

function trouverPiece(t) {
  if (/\b(partout|toutes? les (lumieres|lampes)|toute la maison)\b/.test(t)) return "toutes";
  for (const [mot, piece] of Object.entries(PIECES)) if (new RegExp(`\\b${mot}\\b`).test(t)) return piece;
  return null;
}

const ALLUMER = /\b(allume|allumer|allumez|active|mets|met|ouvre la lumiere)\b/;
const ETEINDRE = /\b(eteins|eteint|eteindre|eteignez|coupe|desactive)\b/;
// Sons et musique (joués par l'assistant lui-même, comme une enceinte connectée)
const SONS = {
  pluie: "pluie", orage: "pluie", vagues: "vagues", mer: "vagues", ocean: "vagues",
  "bruit blanc": "bruit_blanc", berceuse: "berceuse", reveil: "reveil", sonnerie: "reveil", alarme: "reveil",
  musique: "musique", chanson: "musique", radio: "musique",
};
const MOTS_SON = /\b(musiques?|son|sons|ambiance|bruit blanc|pluie|orage|vagues|mer|ocean|berceuse|sonnerie|reveil|chansons?|radio)\b/;
function trouverSon(t) {
  for (const [mot, son] of Object.entries(SONS)) if (new RegExp(`\\b${mot}\\b`).test(t)) return son;
  return "musique";
}
// titre demandé : ce qui suit « musique » / « chanson » (ex. « mets la musique afrobeat dans la chambre »)
function trouverTitre(t) {
  const m = t.match(/\b(?:musiques?|chansons?)\b(.*)$/);
  if (!m) return null;
  const titre = (" " + m[1]).replace(/\s(dans|au|a la|sur|partout)\b.*$/, "").replace(/^\s*(de |du |des |d )/, "").trim();
  return titre || null;
}

const OUVRIR = /\b(ouvre|ouvrir|ouvrez|deverrouille|deverrouiller)\b/;
const FERMER = /\b(ferme|fermer|fermez|verrouille|verrouiller)\b/;

// Ordre important : les règles les plus précises d'abord.
const REGLES = [
  { intent: "nom", test: (t) => /\b(comment tu t appelles|tu t appelles comment|c est quoi ton nom|quel est ton nom|qui es tu|t es qui)\b/.test(t) },
  { intent: "aide", test: (t) => /\b(aide|que sais tu faire|qu est ce que tu sais faire|tu sais faire quoi)\b/.test(t) },
  { intent: "acquitter_alarme", test: (t) => /\b(arrete|stop|coupe|acquitte)\b.*\b(alarme|sirene)\b/.test(t) },

  { intent: "porte_etat", test: (t) => /\bporte\b/.test(t) && /\b(est elle|est ce que|etat|ouverte|fermee)\b/.test(t) && !OUVRIR.test(t) && !FERMER.test(t) },
  { intent: "porte_ouvrir", test: (t) => /\bporte\b/.test(t) && OUVRIR.test(t) },
  { intent: "porte_fermer", test: (t) => /\bporte\b/.test(t) && FERMER.test(t) },
  { intent: "portail_ouvrir", test: (t) => /\bportail\b/.test(t) && OUVRIR.test(t) },
  { intent: "portail_fermer", test: (t) => /\bportail\b/.test(t) && FERMER.test(t) },

  { intent: "scenario", slots: () => ({ nom: "absent" }), test: (t) => /\b(je pars|je sors|mode absent|on s en va|au revoir)\b/.test(t) },
  { intent: "scenario", slots: () => ({ nom: "nuit" }), test: (t) => /\b(bonne nuit|mode nuit|je vais dormir|je vais me coucher)\b/.test(t) },
  { intent: "scenario", slots: () => ({ nom: "retour" }), test: (t) => /\b(je suis rentre|je suis de retour|je suis la|mode retour|bonjour la maison)\b/.test(t) },

  { intent: "son_arreter",
    test: (t) => /^(stop|silence|chut)$/.test(t) || (/\b(arrete|stop|coupe|eteins|eteint)\b/.test(t) && MOTS_SON.test(t)) },
  { intent: "son_suivant",
    test: (t) => /^(la |au )?suivante?$/.test(t) || /\b(musique|chanson|morceau|titre) suivante?\b/.test(t) || /\b(prochaine?|change de|passe a la) (musique|chanson|morceau|titre|suivante)\b/.test(t) },
  { intent: "son_volume", slots: (t) => ({ sens: /\b(moins fort|baisse|diminue|plus bas)\b/.test(t) ? "moins" : "plus" }),
    test: (t) => /\b(plus fort|moins fort|monte le son|baisse le son|augmente le son|diminue le son|volume|plus bas)\b/.test(t) },
  { intent: "son_jouer", slots: (t) => ({ son: trouverSon(t), titre: trouverTitre(t) }),
    test: (t) => /\b(joue|jouer|jouez|lance|lancer|mets|met|mettre|passe|fais|fait)\b/.test(t) && MOTS_SON.test(t) },

  { intent: "ventilateur", slots: (t) => ({ on: !ETEINDRE.test(t) }), test: (t) => /\bventil/.test(t) && (ALLUMER.test(t) || ETEINDRE.test(t) || /\b(lance|demarre|arrete)\b/.test(t)) },
  { intent: "arrosage", slots: (t) => ({ on: !/\b(arrete|stop|coupe)\b/.test(t) }), test: (t) => /\barros/.test(t) },

  { intent: "lumiere", slots: (t) => ({ piece: trouverPiece(t), on: !ETEINDRE.test(t) }),
    test: (t) => /\b(lumiere|lumieres|lampe|lampes|eclairage)\b/.test(t) && (ALLUMER.test(t) || ETEINDRE.test(t)) },

  { intent: "temperature", test: (t) => /\b(temperature|il fait (combien|chaud|froid)|quel temps|degres)\b/.test(t) },
  { intent: "humidite", test: (t) => /\bhumidite\b/.test(t) },
  { intent: "poubelle", test: (t) => /\bpoubelle\b/.test(t) },
  { intent: "etat_maison", test: (t) => /\b(etat de la maison|tout va bien|resume|bilan|statut)\b/.test(t) },
];

// Mot d'éveil : « Kora » (et ce que la reconnaissance vocale en fait : cora, korah, quora…) ou « maison ».
// Retiré en tête de phrase : « Kora, allume le salon » = « allume le salon ».
const EVEIL = /^(?:(?:ok|hey|he|eh|dis|bonjour)\s+)?(?:kora|korah|cora|corah|corra|quora|kaura|caura|maison)(?:\s+|$)/;

function comprendre(texte) {
  let t = normaliser(texte);
  const sansEveil = t.replace(EVEIL, "");
  if (sansEveil && sansEveil !== t) t = sansEveil;
  else if (!sansEveil && t) return { intent: "eveil", texte: t };   // « Kora » seul
  if (!t) return { intent: "inconnu", texte: t };
  const code = extraireCode(t);
  for (const r of REGLES) {
    if (r.test(t)) {
      const slots = r.slots ? r.slots(t) : {};
      if (code) slots.code = code;
      return { intent: r.intent, slots, texte: t };
    }
  }
  if (code) return { intent: "code", slots: { code }, texte: t };
  return { intent: "inconnu", texte: t };
}

// Découpe « allume le salon, puis mets de la musique » en ordres séparés (le texte d'origine est gardé).
const SEPARATEURS = /\s*[,;.!?]+(?:\s+|$)|\s+(?:et puis|et ensuite|et|puis|ensuite)\s+/i;
const POLITESSE = /^(bonjour|salut|merci|s il (te|vous) plait|stp|svp|ok|d accord|alors|euh)$/;
const MOT_CODE = /^(\d+|le|code|est|c|avec)$/;
function decouper(texte) {
  const morceaux = [];
  for (const brut of String(texte).split(SEPARATEURS)) {
    const m = brut.trim().replace(/^(et|puis|ensuite|alors)\s+/i, "");
    const n = normaliser(m);
    if (!n || POLITESSE.test(n)) continue;
    // « ouvre la porte, 4821 » : le code reste avec son ordre
    if (morceaux.length && n.split(" ").every((mot) => MOT_CODE.test(mot) || CHIFFRES[mot] !== undefined)) morceaux[morceaux.length - 1] += " " + m;
    else morceaux.push(m);
  }
  return morceaux.length ? morceaux : [String(texte)];
}

// Vrai si la phrase peut contenir le code de la porte, même mal reconnu : elle ne doit alors
// ni partir chez OpenAI, ni être gardée dans le contexte de la conversation.
const NOMBRE = /\d|\b(zero|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingts?|trente|quarante|cinquante|soixante|cents?|mille)\b/;
function peutContenirCode(texte, codeAttendu = false) {
  const t = normaliser(texte);
  if (extraireCode(t)) return true;
  return NOMBRE.test(t) && (codeAttendu || /\b(porte|code)\b/.test(t) || t.split(" ").filter((m) => NOMBRE.test(m)).length >= 3);
}

export { comprendre, normaliser, extraireCode, trouverPiece, decouper, peutContenirCode, ALLUMER, ETEINDRE, OUVRIR, FERMER, EVEIL };
