// =====================================================================
//  Protection contre la force brute sur la connexion
//
//  Justification : sans limite, un script peut essayer des milliers de
//  mots de passe par minute. Après 5 échecs, la clé (identifiant visé ou
//  adresse IP de l'attaquant) est verrouillée 1 min, puis 2, 4, 8 min...
//  plafonné à 15 min. Un utilisateur légitime qui se trompe n'est gêné
//  qu'une minute ; un robot est ralenti à quelques essais par heure.
//  Deux clés sont suivies : « u:<identifiant> » (attaque ciblée sur un
//  compte) et « ip:<adresse> » (une machine qui essaie plusieurs comptes).
// =====================================================================

export function createLoginGuard({ maxFails = 5, baseLockMs = 60_000, maxLockMs = 15 * 60_000, now = Date.now } = {}) {
  /** @type {Map<string, {fails: number, lockedUntil: number, locks: number}>} */
  const entries = new Map();

  const get = key => entries.get(key) || { fails: 0, lockedUntil: 0, locks: 0 };

  function check(key) {
    const e = get(key);
    const retryInMs = Math.max(0, e.lockedUntil - now());
    return { locked: retryInMs > 0, retryInMs };
  }

  function fail(key) {
    const e = get(key);
    e.fails += 1;
    if (e.fails >= maxFails) {
      const lockMs = Math.min(baseLockMs * 2 ** e.locks, maxLockMs);
      e.locks += 1;
      e.fails = 0;
      e.lockedUntil = now() + lockMs;
      entries.set(key, e);
      return { locked: true, retryInMs: lockMs, fails: maxFails };
    }
    entries.set(key, e);
    return { locked: false, retryInMs: 0, fails: e.fails };
  }

  function success(key) {
    entries.delete(key);
  }

  return { check, fail, success };
}
