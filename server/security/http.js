// =====================================================================
//  Sécurité HTTP : en-têtes, contrôle d'origine (CSRF), sessions
// =====================================================================
import helmet from 'helmet';
import session from 'express-session';

/**
 * En-têtes de sécurité (helmet) + politique de sécurité du contenu (CSP).
 *
 * Justification : la CSP n'autorise que les scripts, styles, polices et
 * images servis par le serveur lui-même. Un script injecté (XSS) ou une
 * ressource externe ne peut pas s'exécuter. frame-ancestors 'none'
 * empêche d'afficher l'application dans un cadre (clickjacking).
 * Tout est servi localement, donc la CSP ne gêne pas le développement.
 */
export function securityHeaders({ https = false } = {}) {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],            // CSP3 : couvre aussi ws:// et wss:// vers ce même serveur
        manifestSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(https ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    // HSTS seulement en HTTPS : en HTTP local il bloquerait l'accès à l'application
    strictTransportSecurity: https ? { maxAge: 180 * 24 * 3600 } : false,
    crossOriginEmbedderPolicy: false,
  });
}

function hostOf(url) {
  try { return new URL(url).host; } catch { return null; }
}

/**
 * Vrai si la requête vient d'une page servie par ce même serveur.
 * On compare l'hôte de l'en-tête Origin (ou Referer) à l'hôte appelé,
 * ce qui accepte localhost comme l'IP du réseau local.
 */
export function sameOrigin(req) {
  const host = req.headers.host;
  const origin = req.headers.origin;
  if (origin !== undefined) return hostOf(origin) === host;
  const referer = req.headers.referer;
  if (referer !== undefined) return hostOf(referer) === host;
  return true;      // client hors navigateur (curl, tests) : pas de CSRF possible sans navigateur
}

/**
 * Protection CSRF : une page d'un autre site ne peut pas faire agir le
 * navigateur de l'utilisateur connecté (ouvrir le portail, créer un
 * compte...). Complète le cookie SameSite=Strict et l'obligation du JSON.
 */
export function requireSameOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (!sameOrigin(req)) return res.status(403).json({ error: 'Origine de la requête refusée' });
  // audio/* (voix envoyée à /api/voice/audio) : comme le JSON, un formulaire d'un autre site ne peut pas l'envoyer
  if (req.headers['content-length'] > 0 && !req.is(['application/json', 'audio/*'])) {
    return res.status(415).json({ error: 'JSON attendu' });
  }
  next();
}

/**
 * Sessions stockées dans SQLite : elles survivent au redémarrage du
 * serveur (le magasin en mémoire par défaut les perdait toutes) et
 * peuvent être révoquées (déconnexion, changement de mot de passe).
 */
export class SqliteSessionStore extends session.Store {
  constructor(db, { purgeEveryMs = 15 * 60_000 } = {}) {
    super();
    this.q = {
      get: db.prepare('SELECT sess FROM sessions WHERE sid = ? AND expires > ?'),
      set: db.prepare('INSERT INTO sessions(sid, sess, expires) VALUES (?, ?, ?) ' +
                      'ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires = excluded.expires'),
      touch: db.prepare('UPDATE sessions SET expires = ? WHERE sid = ?'),
      destroy: db.prepare('DELETE FROM sessions WHERE sid = ?'),
      purge: db.prepare('DELETE FROM sessions WHERE expires <= ?'),
      all: db.prepare('SELECT sid, sess FROM sessions WHERE expires > ?'),
    };
    if (purgeEveryMs > 0) setInterval(() => this.q.purge.run(Date.now()), purgeEveryMs).unref();
  }

  static expiry(sess) {
    const e = sess?.cookie?.expires;
    return e ? new Date(e).getTime() : Date.now() + 24 * 3600 * 1000;
  }

  get(sid, cb) {
    try {
      const row = this.q.get.get(sid, Date.now());
      cb(null, row ? JSON.parse(row.sess) : null);
    } catch (e) { cb(e); }
  }

  set(sid, sess, cb = () => {}) {
    try { this.q.set.run(sid, JSON.stringify(sess), SqliteSessionStore.expiry(sess)); cb(null); }
    catch (e) { cb(e); }
  }

  touch(sid, sess, cb = () => {}) {
    try { this.q.touch.run(SqliteSessionStore.expiry(sess), sid); cb(null); }
    catch (e) { cb(e); }
  }

  destroy(sid, cb = () => {}) {
    try { this.q.destroy.run(sid); cb(null); }
    catch (e) { cb(e); }
  }

  /** Supprime toutes les sessions d'un utilisateur sauf `keepSid`. Renvoie les sid supprimés. */
  destroyUser(userId, keepSid) {
    const removed = [];
    for (const row of this.q.all.all(Date.now())) {
      if (row.sid === keepSid) continue;
      if (JSON.parse(row.sess)?.user?.id === userId) {
        this.q.destroy.run(row.sid);
        removed.push(row.sid);
      }
    }
    return removed;
  }
}
