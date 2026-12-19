// llm.js — compréhension par OpenAI (facultative) pour les phrases que intents.js ne comprend pas.
//
// Activée seulement si OPENAI_API_KEY est dans server/.env. La clé reste sur le serveur :
// le navigateur (PC ou téléphone) n'appelle jamais OpenAI, il appelle /api/voice.
// Le modèle choisit un outil de tools.js (appel d'outils) ; l'outil est ensuite exécuté et
// ses ordres validés comme ceux de l'application. Le modèle ne peut donc rien faire de plus
// que les règles : la porte demande toujours le code, la carte garde ses sécurités.
// Seules les phrases non comprises par les règles sont envoyées à OpenAI (pas les codes de porte).
import { tools } from "./tools.js";

const CONSIGNE =
  "Tu es l'assistant vocal d'une maison intelligente (maquette SmartHome). Réponds en français, en une phrase courte, " +
  "car la réponse est lue à voix haute. Pour agir sur la maison ou lire une mesure, appelle un des outils. " +
  "N'invente jamais de code de porte : passe un code seulement si l'utilisateur l'a dit. " +
  "Si la demande ne concerne pas la maison, réponds brièvement sans outil.";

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
 * Renvoie { outil, args } (outil de tools.js à exécuter), { phrase } (réponse sans action) ou null (échec).
 */
export async function comprendreAvecLLM(texte, { apiKey, model, baseUrl = "https://api.openai.com/v1", timeoutMs = 8000, log = console.warn } = {}) {
  if (!apiKey) return null;
  const body = {
    model,
    messages: [{ role: "system", content: CONSIGNE }, { role: "user", content: texte }],
    tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })),
    tool_choice: "auto",
    max_completion_tokens: 150,   // réponses courtes : plus rapide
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
    const appel = msg?.tool_calls?.[0]?.function;
    if (appel) {
      const outil = tools.find((t) => t.name === appel.name);
      let args;
      try { args = JSON.parse(appel.arguments || "{}"); } catch { args = null; }
      if (!outil || !argumentsValides(outil, args)) { log(`[VOIX] appel d'outil refusé : ${appel.name}`); return null; }
      return { outil: outil.name, args };
    }
    const phrase = typeof msg?.content === "string" ? msg.content.trim().slice(0, 300) : "";
    return phrase ? { phrase } : null;
  } catch (e) {
    log(`[VOIX] OpenAI injoignable (${e.name === "TimeoutError" ? "délai dépassé" : e.message})`);
    return null;
  }
}
