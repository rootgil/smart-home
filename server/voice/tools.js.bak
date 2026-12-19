// tools.js — les « outils » que l'assistant vocal peut utiliser.
// Chaque outil a un nom, une description et des paramètres (schéma JSON) : le même format
// qu'attendent les LLM avec appel d'outils. On pourra donc remplacer intents.js par un LLM
// plus tard sans toucher aux outils.
//
// run(args, ctx) prépare les ordres avec ctx.envoyer(...) et renvoie la phrase à dire.
// Les ordres ne partent pas directement : la route POST /api/voice les valide avec la même
// liste blanche que l'application (buildCommand), vérifie que la maison est en ligne et que
// le module est installé, puis les publie sur smarthome/cmd. Les noms suivent le firmware.

const NOMS_PIECES = { salon: "du salon", cuisine: "de la cuisine", chambre: "de la chambre", bureau: "du bureau", exterieur: "extérieure" };
const LAMPES = ["salon", "cuisine", "chambre", "bureau", "exterieur"];
// nom de la lampe dans le firmware (lampByName)
const CIBLE_LAMPE = { salon: "lamp_salon", cuisine: "lamp_cuisine", chambre: "lamp_chambre", bureau: "lamp_bureau", exterieur: "lamp_ext" };
// scénarios du firmware (applyScenario)
const SCENARIOS = { absent: "away", nuit: "night", retour: "home" };
// état de la porte publié par le firmware (porteEtat() dans acces.h)
const ETAT_PORTE = { fermee: "fermée", ouverte: "ouverte", bloquee: "bloquée après trois codes faux", urgence: "ouverte pour l'évacuation (incendie)" };

const BLOCAGE_MS = 30_000;

// Sons : joués par les appareils (téléphone, PC) dont la page /voix est réglée sur la pièce.
// ctx.diffuser(piece, message) les envoie ; ctx.pieceAppareil = pièce de l'appareil qui parle.
const PIECES_SON = ["salon", "cuisine", "chambre", "bureau", "exterieur"];
const DANS_PIECE = { salon: "dans le salon", cuisine: "dans la cuisine", chambre: "dans la chambre", bureau: "dans le bureau", exterieur: "dans la cour", toutes: "partout" };
const NOMS_SONS = { pluie: "la pluie", vagues: "les vagues", bruit_blanc: "le bruit blanc", berceuse: "une berceuse", reveil: "le réveil", musique: "de la musique" };
const SONS = Object.keys(NOMS_SONS);
const pieceCible = (piece, ctx) => (piece === "toutes" || PIECES_SON.includes(piece) ? piece : PIECES_SON.includes(ctx.pieceAppareil) ? ctx.pieceAppareil : "salon");
const simplifier = (t) => String(t).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\.[a-z0-9]+$/, "").replace(/[^a-z0-9]+/g, " ").trim();   // comme le clavier : 30 s après 3 codes faux

const tools = [
  {
    name: "allumer_lumiere",
    description: "Allume ou éteint la lumière d'une pièce, ou toutes les lumières.",
    parameters: { type: "object", properties: { piece: { type: "string", enum: [...LAMPES, "toutes"] }, on: { type: "boolean" } }, required: ["piece", "on"] },
    run({ piece, on }, ctx) {
      const cibles = piece === "toutes" ? LAMPES : [piece];
      // « toutes » : la lampe du bureau est ignorée si le module Accès n'est pas installé
      for (const p of cibles) ctx.envoyer({ action: "set", target: CIBLE_LAMPE[p], value: on }, { optionnel: piece === "toutes" && p === "bureau" });
      if (piece === "toutes") return on ? "J'allume toutes les lumières." : "J'éteins toutes les lumières.";
      return `${on ? "J'allume" : "J'éteins"} la lumière ${NOMS_PIECES[piece]}.`;
    },
  },
  {
    name: "ventilateur",
    description: "Allume ou éteint le ventilateur.",
    parameters: { type: "object", properties: { on: { type: "boolean" } }, required: ["on"] },
    run({ on }, ctx) { ctx.envoyer({ action: "set", target: "fan", value: on }); return on ? "Ventilateur allumé." : "Ventilateur éteint."; },
  },
  {
    name: "arrosage",
    description: "Lance ou arrête l'arrosage du jardin (2 minutes au maximum, limité par la carte).",
    parameters: { type: "object", properties: { on: { type: "boolean" } }, required: ["on"] },
    run({ on }, ctx) {
      ctx.envoyer({ action: "set", target: "water_pump", value: on });
      return on ? "J'arrose le jardin, deux minutes au maximum." : "J'arrête l'arrosage.";
    },
  },
  {
    name: "porte_salon",
    description: "Ouvre ou ferme la porte d'entrée du salon. L'ouverture demande le code de la porte.",
    parameters: { type: "object", properties: { ouvrir: { type: "boolean" }, code: { type: "string" } }, required: ["ouvrir"] },
    run({ ouvrir, code }, ctx) {
      if (!ouvrir) { ctx.envoyer({ action: "door", value: "close" }); return "Je ferme la porte du salon."; }
      if (!ctx.codePorte) { ctx.session.attente = null; return "L'ouverture de la porte à la voix n'est pas configurée. Ajoutez DOOR_CODE dans le fichier .env du serveur."; }
      const now = ctx.maintenant ? ctx.maintenant() : Date.now();
      if (ctx.session.bloqueJusqua && now < ctx.session.bloqueJusqua) {
        ctx.session.attente = null;
        return "Trop de codes faux. Réessayez dans trente secondes.";
      }
      if (!code) { ctx.session.attente = "porte_ouvrir"; return "Quel est le code de la porte ?"; }
      if (code !== ctx.codePorte) {
        ctx.session.echecs = (ctx.session.echecs || 0) + 1;
        if (ctx.session.echecs >= 3) {
          ctx.session.echecs = 0; ctx.session.attente = null; ctx.session.bloqueJusqua = now + BLOCAGE_MS;
          ctx.alerte("3 codes vocaux faux pour la porte du salon");
          return "Code faux trois fois. J'ai prévenu la maison.";
        }
        ctx.session.attente = "porte_ouvrir";
        return "Code faux. Réessayez.";
      }
      ctx.session.echecs = 0; ctx.session.attente = null;
      ctx.envoyer({ action: "door", value: "open" });
      return "Code correct. J'ouvre la porte du salon.";
    },
  },
  {
    name: "portail",
    description: "Ouvre ou ferme le portail de la cour. Il se referme seul après 10 secondes.",
    parameters: { type: "object", properties: { ouvrir: { type: "boolean" } }, required: ["ouvrir"] },
    run({ ouvrir }, ctx) { ctx.envoyer({ action: "gate", value: ouvrir ? "open" : "close" }); return ouvrir ? "J'ouvre le portail." : "Je ferme le portail."; },
  },
  {
    name: "scenario",
    description: "Lance un scénario : absent, nuit ou retour.",
    parameters: { type: "object", properties: { nom: { type: "string", enum: ["absent", "nuit", "retour"] } }, required: ["nom"] },
    run({ nom }, ctx) {
      ctx.envoyer({ action: "scenario", value: SCENARIOS[nom] });
      return { absent: "Mode absent : lumières éteintes, portail fermé, alarme armée. À bientôt.", nuit: "Bonne nuit. Alarme armée, éclairage extérieur allumé.", retour: "Bon retour à la maison. Alarme désarmée." }[nom];
    },
  },
  {
    name: "acquitter_alarme",
    description: "Arrête la sirène d'intrusion (pas celle de l'incendie ou du gaz tant que le danger est là).",
    parameters: { type: "object", properties: {} },
    run(_, ctx) { ctx.envoyer({ action: "ack" }); return "Alarme acquittée."; },
  },
  {
    name: "jouer_son",
    description: "Joue un son ou de la musique dans une pièce (sur le téléphone ou le PC de cette pièce). Sans pièce : celle de l'appareil qui parle.",
    parameters: { type: "object", properties: {
      son: { type: "string", enum: SONS }, titre: { type: "string" }, piece: { type: "string", enum: [...PIECES_SON, "toutes"] } }, required: ["son"] },
    run({ son, titre, piece }, ctx) {
      const p = pieceCible(piece, ctx);
      if (son !== "musique") { ctx.diffuser(p, { type: "jouer", son }); return `Je mets ${NOMS_SONS[son]} ${DANS_PIECE[p]}.`; }
      const fichiers = ctx.musiques || [];
      if (!fichiers.length) {
        ctx.diffuser(p, { type: "jouer", son: "berceuse" });
        return `Je n'ai pas encore de musique dans le dossier sons du serveur, je mets une berceuse ${DANS_PIECE[p]}.`;
      }
      let choix = null;
      if (titre) choix = fichiers.find((f) => simplifier(f).includes(simplifier(titre)));
      if (titre && !choix) return `Je ne trouve pas « ${titre} » dans la musique du serveur.`;
      const liste = choix ? [choix] : [...fichiers].sort(() => Math.random() - 0.5);   // sans titre : lecture aléatoire
      ctx.diffuser(p, { type: "jouer", son: "musique", fichiers: liste });
      return choix ? `Je mets ${simplifier(choix)} ${DANS_PIECE[p]}.` : `Je mets de la musique ${DANS_PIECE[p]}.`;
    },
  },
  {
    name: "arreter_son",
    description: "Arrête le son ou la musique dans une pièce, ou partout.",
    parameters: { type: "object", properties: { piece: { type: "string", enum: [...PIECES_SON, "toutes"] } } },
    run({ piece }, ctx) { const p = pieceCible(piece, ctx); ctx.diffuser(p, { type: "arreter" }); return `J'arrête le son ${DANS_PIECE[p]}.`; },
  },
  {
    name: "volume_son",
    description: "Monte ou baisse le volume du son dans une pièce.",
    parameters: { type: "object", properties: { sens: { type: "string", enum: ["plus", "moins"] }, piece: { type: "string", enum: [...PIECES_SON, "toutes"] } }, required: ["sens"] },
    run({ sens, piece }, ctx) { const p = pieceCible(piece, ctx); ctx.diffuser(p, { type: "volume", sens }); return sens === "plus" ? "Plus fort." : "Moins fort."; },
  },
  {
    name: "lire_mesure",
    description: "Donne une mesure de la maison : température, humidité, poubelle, porte, ou un résumé.",
    parameters: { type: "object", properties: { quoi: { type: "string", enum: ["temperature", "humidite", "poubelle", "resume", "porte"] } }, required: ["quoi"] },
    run({ quoi }, ctx) {
      const m = ctx.mesures || {}, e = ctx.etat || {}, alarmes = e.alarms || {};
      const nd = "Je n'ai pas encore reçu cette mesure de la maison.";
      const porte = e.door ? (ETAT_PORTE[e.door] || e.door) : null;
      if (quoi === "temperature") return m.temp != null ? `Il fait ${String(m.temp).replace(".", ",")} degrés.` : nd;
      if (quoi === "humidite") return m.hum != null ? `L'humidité est de ${m.hum} pour cent.` : nd;
      if (quoi === "poubelle") return m.bin != null ? `La poubelle est pleine à ${m.bin} pour cent.${m.bin >= 80 ? " Il faut la vider." : ""}` : nd;
      if (quoi === "porte") return porte ? `La porte du salon est ${porte}.` : "Je ne connais pas encore l'état de la porte.";
      const p = [];
      if (m.temp != null) p.push(`${String(m.temp).replace(".", ",")} degrés`);
      if (porte) p.push(`porte ${porte}`);
      if (alarmes.fire) p.push("incendie détecté");
      if (alarmes.gas) p.push("fumée ou gaz détecté");
      if (alarmes.intrusion) p.push("alarme intrusion");
      if (!alarmes.fire && !alarmes.gas && !alarmes.intrusion && (m.temp != null || porte)) p.push("aucune alarme");
      return p.length ? `Résumé : ${p.join(", ")}.` : nd;
    },
  },
];

const parNom = Object.fromEntries(tools.map((t) => [t.name, t]));
export { tools, parNom, PIECES_SON };
