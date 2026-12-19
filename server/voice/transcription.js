// transcription.js — parole -> texte par OpenAI (facultatif).
//
// Utilisée seulement si un administrateur l'active (Réglages > Kora) et si OPENAI_API_KEY est dans
// server/.env. Le navigateur envoie l'enregistrement à POST /api/voice/audio ; la clé reste ici.
// Le son n'est ni enregistré sur le disque, ni écrit dans le journal.

// Mots de la maison : aide le modèle à bien écrire le nom de l'assistante et des pièces.
const MOTS = ["Kora", "salon", "cuisine", "chambre", "bureau", "portail", "ventilateur", "arrosage", "berceuse"];
const EXTENSIONS = { "audio/webm": "webm", "audio/mp4": "mp4", "audio/ogg": "ogg", "audio/wav": "wav", "audio/mpeg": "mp3" };

/** Renvoie le texte reconnu ("" si rien n'est compris), ou null si OpenAI ne répond pas. */
export async function transcrire(son, type, { apiKey, modeleVoix, baseUrl, delaiVoixMs = 10000, log = console.warn } = {}) {
  const mime = String(type || "").split(";")[0].trim().toLowerCase();
  const form = new FormData();
  form.append("model", modeleVoix);
  form.append("languages[]", "fr");
  for (const mot of MOTS) form.append("keywords[]", mot);
  form.append("file", new Blob([son], { type: mime }), `voix.${EXTENSIONS[mime] || "webm"}`);
  try {
    const res = await fetch(`${baseUrl}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(delaiVoixMs),
    });
    if (!res.ok) { log(`[VOIX] transcription : OpenAI a répondu ${res.status}`); return null; }   // jamais la clé dans le journal
    const { text } = await res.json();
    return typeof text === "string" ? text.trim().slice(0, 300) : null;
  } catch (e) {
    log(`[VOIX] transcription impossible (${e.name === "TimeoutError" ? "délai dépassé" : e.message})`);
    return null;
  }
}
