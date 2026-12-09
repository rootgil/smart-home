// =====================================================================
//  Chargement du fichier server/.env (configuration locale, hors code)
//  Une variable déjà définie dans le terminal reste prioritaire.
//  Aucune dépendance : format KEY=valeur, # pour les commentaires.
// =====================================================================
import fs from 'node:fs';

export function parseEnv(text) {
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim().replace(/^export\s+/, '');
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2];
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.lastIndexOf(quote) > 0) {
      value = value.slice(1, value.lastIndexOf(quote));
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    out[m[1]] = value;
  }
  return out;
}

// Renvoie true si le fichier a été lu, false s'il n'existe pas
export function loadEnvFile(file, env = process.env) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return false; throw e; }
  for (const [k, v] of Object.entries(parseEnv(text))) {
    if (env[k] === undefined) env[k] = v;
  }
  return true;
}
