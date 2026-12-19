// llm.js — compréhension par OpenAI (facultative) pour les phrases que intents.js ne comprend pas.
//
// Activée seulement si OPENAI_API_KEY est dans server/.env. La clé reste sur le serveur :
// le navigateur (PC ou téléphone) n'appelle jamais OpenAI, il appelle /api/voice.
// Le modèle choisit un ou plusieurs outils de tools.js (appel d'outils) ; ils sont ensuite exécutés et
// leurs ordres validés comme ceux de l'application. Le modèle ne peut donc rien faire de plus
// que les règles : la porte demande toujours le code, la carte garde ses sécurités.
// Une phrase non comprise par les règles est envoyée avec les derniers échanges (contexte).
// Les phrases qui peuvent contenir le code de la porte ne partent jamais (voir peutContenirCode).
import { tools } from "./tools.js";

const CONSIGNE =
  "Tu es l'assistant vocal d'une maison intelligente (maquette SmartHome). Réponds en français, en une phrase courte, " +
  "car la réponse est lue à voix haute. Pour agir sur la maison ou lire une mesure, appelle les outils : un appel par action " +
  "si la demande en contient plusieurs. N'annonce jamais une action sans appeler l'outil. " +
  "N'invente jamais de code de porte : passe un code seulement si l'utilisateur l'a dit. " +
  "Si la demande ne concerne pas la maison, réponds brièvement sans outil.";

const ACTIONS_MAX = 6;   // par phrase

// Vérifie les arguments proposés par le modèle avec le schéma de l'outil (enum, booléen, texte).
function argumentsValides(outil, args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return false;
  const { properties = {}, required = [] } = outil.parameters || {};
  for (const k of required) if (!(k in args)) return false;
  for (const [k, v] of Object.entries(args)) {
    const p = properties[k];
    if (!p) return false;
    if (p.type === "boolean" && typeof v !== "boolean") return false;
    if (p.type === "string" && typeof v !== "string") return false;
    if (p.enum && !p.enum.includes(v)) return false;
  }
  return true;
}

/**
 * Demande au modèle de comprendre une phrase.
 * echanges : derniers échanges [{ moi, kora }], pour comprendre « éteins-la » ou « et dans la chambre ? ».
 * Renvoie { actions: [{ outil, args }] } (outils de tools.js à exécuter), { phrase } (réponse sans action) ou null (échec).
 */
export async function comprendreAvecLLM(texte, { apiKey, model, baseUrl = "https://api.openai.com/v1", timeoutMs = 8000, log = console.warn } = {}, echanges = []) {
  if (!apiKey) return null;
  // Le contexte est donné comme un compte rendu : en messages « assistant », le modèle imiterait
  // les réponses (« J'allume… ») au lieu d'appeler l'outil.
  const contexte = echanges.length
    ? [{ role: "system", content: "Échanges précédents, déjà traités (à ne pas refaire), du plus ancien au plus récent :\n" +
        echanges.map((e) => `Utilisateur : ${e.moi}\nKora : ${e.kora}`).join("\n") }]
    : [];
  const body = {
    model,
    messages: [{ role: "system", content: CONSIGNE }, ...contexte, { role: "user", content: texte }],
    tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })),
    tool_choice: "auto",
    max_completion_tokens: 300,   // réponses courtes : plus rapide
  };
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) { log(`[VOIX] OpenAI a répondu ${res.status}`); return null; }   // jamais la clé dans le journal
    const msg = (await res.json())?.choices?.[0]?.message;
    const appels = (Array.isArray(msg?.tool_calls) ? msg.tool_calls : []).slice(0, ACTIONS_MAX);
    if (appels.length) {
      const actions = [];
      for (const { function: appel } of appels) {
        const outil = tools.find((t) => t.name === appel?.name);
        let args;
        try { args = JSON.parse(appel?.arguments || "{}"); } catch { args = null; }
        if (outil && argumentsValides(outil, args)) actions.push({ outil: outil.name, args });
        else log(`[VOIX] appel d'outil refusé : ${appel?.name}`);
      }
      return actions.length ? { actions } : null;
    }
    const phrase = typeof msg?.content === "string" ? msg.content.trim().slice(0, 300) : "";
    return phrase ? { phrase } : null;
  } catch (e) {
    log(`[VOIX] OpenAI injoignable (${e.name === "TimeoutError" ? "délai dépassé" : e.message})`);
    return null;
  }
}
