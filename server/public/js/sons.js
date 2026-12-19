// Sons de la page /voix : ambiances générées sur l'appareil (aucun fichier, aucune connexion),
// et musique lue depuis le dossier server/sons/ du serveur.
// Un navigateur ne joue du son qu'après un geste de l'utilisateur : le premier appui sur la page
// (bouton Parler, Envoyer, choix de la pièce) « déverrouille » l'audio, ensuite la voix suffit.
const Sons = (() => {
  let ctx = null, sortie = null, source = [], minuterie = null, volume = 0.6, audio = null, nomEnCours = null;
  let liste = [], position = 0;      // musique : fichiers à lire, et le prochain
  const surChangement = [];

  function audioCtx() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      sortie = ctx.createGain(); sortie.gain.value = volume; sortie.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function deverrouiller() { audioCtx(); }

  function bruit(couleur) {          // tampon de 2 s de bruit, joué en boucle
    const c = audioCtx(), n = c.sampleRate * 2, buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (couleur === 'brun') { b = (b + 0.02 * w) / 1.02; d[i] = b * 3.5; } else d[i] = w;
    }
    const s = c.createBufferSource(); s.buffer = buf; s.loop = true; return s;
  }

  const AMBIANCES = {
    bruit_blanc() { const s = bruit('blanc'), g = audioCtx().createGain(); g.gain.value = 0.25; s.connect(g).connect(sortie); s.start(); source.push(s); },
    pluie() {
      const c = audioCtx(), s = bruit('blanc'), f = c.createBiquadFilter(), g = c.createGain();
      f.type = 'bandpass'; f.frequency.value = 1200; f.Q.value = 0.6; g.gain.value = 0.5;
      s.connect(f).connect(g).connect(sortie); s.start(); source.push(s);
    },
    vagues() {
      const c = audioCtx(), s = bruit('brun'), g = c.createGain(), lfo = c.createOscillator(), prof = c.createGain();
      g.gain.value = 0.5; lfo.frequency.value = 0.12; prof.gain.value = 0.45;
      lfo.connect(prof).connect(g.gain); s.connect(g).connect(sortie); s.start(); lfo.start(); source.push(s, lfo);
    },
    berceuse() {                     // « Au clair de la lune », en boucle
      const notes = [0, 0, 0, 2, 4, 2, 0, 4, 2, 2, 0], duree = 0.5;
      const jouer = () => {
        const c = audioCtx(); let t = c.currentTime + 0.05;
        for (const n of notes) {
          const o = c.createOscillator(), g = c.createGain();
          o.type = 'sine'; o.frequency.value = 523.25 * 2 ** (n / 12);
          g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.4, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + duree * 0.95);
          o.connect(g).connect(sortie); o.start(t); o.stop(t + duree); t += duree;
        }
      };
      jouer(); minuterie = setInterval(jouer, (notes.length + 2) * duree * 1000);
    },
    reveil() {
      const jouer = () => {
        const c = audioCtx(); let t = c.currentTime + 0.02;
        for (let i = 0; i < 4; i++) {
          const o = c.createOscillator(), g = c.createGain();
          o.type = 'square'; o.frequency.value = 880; g.gain.value = 0.15;
          o.connect(g).connect(sortie); o.start(t); o.stop(t + 0.12); t += 0.2;
        }
      };
      jouer(); minuterie = setInterval(jouer, 1500);
    },
  };

  function arreter() {
    for (const s of source) { try { s.stop(); } catch { /* déjà arrêté */ } }
    source = [];
    clearInterval(minuterie); minuterie = null;
    // sans détacher onerror, vider src déclencherait une erreur et donc le morceau suivant
    if (audio) { audio.onended = audio.onerror = null; audio.pause(); audio.src = ''; audio = null; }
    liste = []; position = 0;
    nomEnCours = null; surChangement.forEach(f => f(null));
  }

  function musique(fichiers) {       // lecture des fichiers à la suite
    liste = fichiers;
    const suivant = () => {
      if (position >= liste.length) { arreter(); return; }
      const f = liste[position++];
      audio = new Audio('/sons/' + encodeURIComponent(f));
      audio.volume = volume;
      audio.onended = suivant;
      audio.onerror = suivant;
      const morceau = audio;
      morceau.play().catch(() => { if (audio === morceau) surChangement.forEach(fn => fn('Touchez la page pour autoriser le son')); });
      nomEnCours = f.replace(/\.[a-z0-9]+$/i, ''); surChangement.forEach(fn => fn(nomEnCours));
    };
    suivant();
  }

  // « Chanson suivante » : la suite de la liste ; liste finie, le reste de la musique du serveur
  function suivante(fichiers) {
    const enCours = audio ? liste[position - 1] : null, reste = audio ? liste.slice(position) : [];
    const autres = fichiers.filter(f => f !== enCours);
    arreter();
    musique(reste.length ? reste : autres.length ? autres : fichiers);
  }

  function jouer(m) {
    arreter();
    if (m.son === 'musique' && Array.isArray(m.fichiers) && m.fichiers.length) return musique(m.fichiers);
    const a = AMBIANCES[m.son] || AMBIANCES.berceuse;
    a();
    nomEnCours = m.son.replace('_', ' '); surChangement.forEach(f => f(nomEnCours));
  }

  function changerVolume(sens) {
    volume = Math.min(1, Math.max(0.05, volume + (sens === 'plus' ? 0.15 : -0.15)));
    if (sortie) sortie.gain.value = volume;
    if (audio) audio.volume = volume;
  }

  return { deverrouiller, jouer, suivante, arreter, changerVolume, onChange: f => surChangement.push(f) };
})();
