// =====================================================================
//  Politique de mot de passe
//
//  Justification (recommandations ANSSI / NIST SP 800-63B) :
//  - la longueur compte plus que la complexité : 10 caractères minimum ;
//  - on refuse les mots de passe des listes de fuites (les premiers
//    essayés par un attaquant), même « décorés » d'un chiffre final ;
//  - on refuse un mot de passe qui contient l'identifiant ;
//  - stockage bcrypt (lent et salé) au coût 12 : un hash volé coûte
//    cher à casser. Les anciens hash (coût 10) restent vérifiables.
// =====================================================================
import bcrypt from 'bcryptjs';

export const MIN_LENGTH = 10;
export const BCRYPT_COST = 12;

// Extrait des mots de passe les plus fréquents dans les fuites (FR + EN)
const COMMON = new Set([
  'password', 'motdepasse', 'azerty', 'azertyuiop', 'qwerty', 'qwertyuiop', 'admin', 'administrateur',
  'administrator', 'bonjour', 'soleil', 'doudou', 'chouchou', 'loulou', 'marseille', 'paris',
  'iloveyou', 'jetaime', 'welcome', 'bienvenue', 'letmein', 'monkey', 'dragon', 'football',
  'baseball', 'sunshine', 'princess', 'superman', 'batman', 'starwars', 'master', 'shadow',
  'smarthome', 'maison', 'domotique', 'esp32', 'arduino', 'raspberry', 'changeme', 'secret',
  'abc', 'abcdef', 'abcdefgh', 'abcdefghij', 'trustno1', 'passw0rd', 'p@ssw0rd', 'login',
  '1234567890', '0123456789', '0987654321', '1122334455', '1qaz2wsx', 'zaq12wsx', 'qazwsx',
]);

function isCommon(pwd) {
  const p = pwd.toLowerCase();
  if (COMMON.has(p)) return true;
  if (/^(.)\1+$/.test(p)) return true;                    // aaaaaaaaaa
  if ('01234567890123456789'.includes(p)) return true;    // suite de chiffres
  const base = p.replace(/[\d\W_]+$/, '');                // password123!, Motdepasse1
  return base.length > 0 && COMMON.has(base);
}

/** Renvoie un message d'erreur, ou null si le mot de passe est acceptable. */
export function checkPassword(pwd, username = '') {
  pwd = String(pwd ?? '');
  if (pwd.length < MIN_LENGTH) return `Mot de passe : ${MIN_LENGTH} caractères au moins`;
  if (pwd.length > 128) return 'Mot de passe : 128 caractères au plus';
  if (isCommon(pwd)) return 'Mot de passe trop courant, choisissez-en un autre';
  if (username && username.length >= 3 && pwd.toLowerCase().includes(username.toLowerCase())) {
    return 'Le mot de passe ne doit pas contenir l\'identifiant';
  }
  return null;
}

export const hashPassword = pwd => bcrypt.hashSync(String(pwd), BCRYPT_COST);
export const verifyPassword = (pwd, hash) => bcrypt.compareSync(String(pwd ?? ''), hash);
