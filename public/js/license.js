// Licenza di AirDesk: prova di 14 giorni, poi account con email e codice, fino a 3 dispositivi.
//
// Funziona offline. Internet serve solo per accedere, attivare un dispositivo e liberarne uno: il server
// rilascia allora un "gettone" firmato (ECDSA P-256) che dice "questo dispositivo di questa email è attivo".
// L'app lo verifica da sola con la chiave pubblica (license-config.js), senza rete, ogni volta che parte.
// Quando c'è rete ricontrolla in silenzio se il dispositivo è stato tolto da un altro; se la rete non c'è
// non succede niente (al concerto sul Wi-Fi del mixer tutto continua a funzionare).
//
// La prova parte al primo collegamento a un mixer vero e si conta sul dispositivo. L'orologio non può
// tornare indietro: si usa sempre il momento più avanti mai visto (spostare la data non allunga la prova).
//
// Contro i furbi:
// - l'identità del dispositivo viene dal sistema (Portachiavi su iPhone, ANDROID_ID, identità del
//   computer), non dai dati dell'app: copiare i dati su un altro telefono non porta la licenza con sé, e
//   reinstallare non cambia dispositivo. Il server ricorda quando è partita la prova di ogni dispositivo,
//   quindi reinstallando la prova non ricomincia. Nel browser (senza identità di sistema) niente prova;
// - il gettone dura 45 giorni: ogni controllo con la rete lo rinnova, quindi basta che l'app veda internet
//   una volta al mese. Dal 30° giorno avvisa; scaduto, blocca solo il collegamento, mai a metà concerto;
// - i cambi di dispositivo sono al massimo 3 ogni 30 giorni (lo decide il server).
//
// API del server (JSON, POST): /v1/code {email} · /v1/login {email, code} → {session}
//   /v1/activate {session, device} → {token, devices} | 403 no-license | 409 limit {devices}
//   /v1/devices {session} → {devices} · /v1/remove {session, deviceId} → {devices} | 429 changes {retryAt}
//   /v1/check {token} → {valid, token} · /v1/trial {device, start} → {start}

export const TRIAL_DAYS = 14;
export const MAX_DEVICES = 3;
const DAY = 86_400_000;
const CHECK_EVERY = 6 * 3_600_000; // controllo silenzioso quando c'è rete
export const TOKEN_DAYS = 45; // senza nessun controllo online per tanto, il gettone scade
export const RENEW_WARN_DAYS = 30; // da qui l'app avvisa di collegarsi a internet

const KEYS = {
  device: 'airdesk.deviceId',
  trial: 'airdesk.trialStart',
  clock: 'airdesk.clock',
  token: 'airdesk.license',
  session: 'airdesk.session',
  email: 'airdesk.email',
  lastCheck: 'airdesk.licenseCheck',
};

const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), c => c.charCodeAt(0));

/** Nome leggibile del dispositivo, per l'elenco dei 3 posti. */
export function deviceName(platform = 'web', ua = typeof navigator !== 'undefined' ? navigator.userAgent : '') {
  if (platform === 'ios') return /iPad/.test(ua) || (/Macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1) ? 'iPad' : 'iPhone';
  if (platform === 'android') return /Mobile/.test(ua) ? 'Telefono Android' : 'Tablet Android';
  const os = /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'PC Windows' : /Linux/.test(ua) ? 'PC Linux' : 'Computer';
  return /Electron/.test(ua) ? os : `${os} (browser)`;
}

/** Errore del server o della rete, con un codice da tradurre in un messaggio per l'utente. */
export class LicenseError extends Error {
  constructor(code, data = {}) {
    super(code);
    this.code = code; // offline | bad-email | bad-code | no-license | limit | session | server
    this.data = data;
  }
}

/**
 * storage: { get, set } (localStorage). config: { enabled, apiBase, publicKeyJwk }.
 * platform: 'ios' | 'android' | 'web'. hardwareId(): Promise dell'identità di sistema del dispositivo
 * (o null se non c'è). fetchImpl / now / subtle: sostituibili nelle prove.
 */
export function createLicense({ storage, config, platform = 'web', lang = 'it', hardwareId = async () => null, fetchImpl = globalThis.fetch?.bind(globalThis), now = () => Date.now(), subtle = globalThis.crypto?.subtle }) {
  const listeners = new Set();
  let verified = null; // contenuto del gettone valido, o null
  let keyPromise = null;
  let systemId = null; // identità del dispositivo ricavata dal sistema (impronta esadecimale)
  let hwPromise = null;

  const del = k => storage.set(k, '');
  const read = k => storage.get(k) || null;

  // momento attuale "che non torna indietro"
  function clock() {
    const seen = Number(read(KEYS.clock)) || 0;
    const t = Math.max(now(), seen);
    if (t > seen) storage.set(KEYS.clock, String(t));
    return t;
  }

  /** Identità del dispositivo: dal sistema se c'è, altrimenti un codice casuale salvato (solo browser). */
  function deviceId() {
    if (systemId) return systemId;
    let id = read(KEYS.device);
    if (!id || !/^[0-9a-f-]{16,64}$/.test(id)) {
      const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
      id = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
      storage.set(KEYS.device, id);
    }
    return id;
  }

  /** Legge (una volta) l'identità di sistema e ne fa un'impronta: non esce mai così com'è. */
  function loadHardware() {
    hwPromise ??= (async () => {
      let raw = null;
      try { raw = await hardwareId(); } catch { /* plugin assente (app vecchia) o browser */ }
      if (!raw || !subtle) return;
      const digest = await subtle.digest('SHA-256', new TextEncoder().encode(`airdesk-device|${raw}`));
      systemId = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    })();
    return hwPromise;
  }
  /** La prova si dà solo a chi ha un'identità di sistema: nel browser basterebbe cancellare i dati. */
  const trialAllowed = () => !!systemId || platform !== 'web';

  // --- verifica del gettone, senza rete --------------------------------------------------
  function publicKey() {
    keyPromise ??= subtle.importKey('jwk', config.publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return keyPromise;
  }

  /** Il contenuto del gettone se la firma è giusta ed è di questo dispositivo, altrimenti null. */
  async function verifyToken(token) {
    if (!token || !subtle || !config.publicKeyJwk) return null;
    const [p, s] = String(token).split('.');
    if (!p || !s) return null;
    try {
      const data = fromB64url(p);
      const ok = await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await publicKey(), fromB64url(s), data);
      if (!ok) return null;
      const payload = JSON.parse(new TextDecoder().decode(data));
      return payload?.v === 1 && payload.dev === deviceId() && typeof payload.email === 'string' ? payload : null;
    } catch {
      return null;
    }
  }

  // --- stato -----------------------------------------------------------------------------
  function trialLeft() {
    const start = Number(read(KEYS.trial)) || 0;
    if (!start) return TRIAL_DAYS;
    return Math.max(0, TRIAL_DAYS - Math.floor((clock() - start) / DAY));
  }

  /** Giorni da quando il gettone è stato rilasciato o rinnovato. */
  const tokenAge = () => (verified ? (clock() - Number(verified.iat || 0)) / DAY : Infinity);

  /**
   * { kind: 'off' | 'licensed' | 'renew' | 'trial' | 'trial-unstarted' | 'expired', email, daysLeft, renewIn, noTrial }
   * 'off': licenze non ancora attive in questa versione (tutto libero).
   * 'renew': licenza valida ma da rinnovare (troppo tempo senza internet). renewIn: giorni per rinnovare,
   * presente quando la scadenza si avvicina. noTrial: qui la prova non c'è (browser).
   */
  function state() {
    if (!config.enabled) return { kind: 'off' };
    if (verified) {
      const age = tokenAge();
      if (age >= TOKEN_DAYS) return { kind: 'renew', email: verified.email };
      return { kind: 'licensed', email: verified.email, renewIn: age >= RENEW_WARN_DAYS ? Math.max(1, Math.ceil(TOKEN_DAYS - age)) : null };
    }
    const email = read(KEYS.email);
    if (!trialAllowed()) return { kind: 'expired', email, noTrial: true };
    const started = !!Number(read(KEYS.trial));
    const daysLeft = trialLeft();
    if (!started) return { kind: 'trial-unstarted', daysLeft, email };
    return daysLeft > 0 ? { kind: 'trial', daysLeft, email } : { kind: 'expired', email };
  }
  const emit = () => listeners.forEach(cb => cb(state()));

  /** Si può comandare un mixer vero da questo dispositivo? */
  const canControl = () => !['expired', 'renew'].includes(state().kind);

  /** Primo collegamento a un mixer vero: parte la prova (una volta sola). */
  function startTrial() {
    if (!config.enabled || verified || !trialAllowed() || Number(read(KEYS.trial))) return;
    storage.set(KEYS.trial, String(clock()));
    emit();
    syncTrial();
  }

  /**
   * Con la rete: il server ricorda l'inizio della prova di questo dispositivo. Vale il più vecchio tra
   * quello del server e quello salvato qui, così reinstallare l'app non fa ripartire la prova.
   */
  async function syncTrial() {
    if (!config.enabled || !systemId) return;
    const local = Number(read(KEYS.trial)) || null;
    try {
      const { start } = await call('/v1/trial', { device: deviceId(), start: local });
      const remote = Number(start) || null;
      if (remote && (!local || remote < local)) {
        storage.set(KEYS.trial, String(remote));
        emit();
      }
    } catch { /* niente rete: riprova al prossimo avvio */ }
  }

  // --- server ----------------------------------------------------------------------------
  async function call(path, body) {
    if (!config.apiBase || !fetchImpl) throw new LicenseError('offline');
    let res;
    try {
      res = await fetchImpl(`${config.apiBase}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      throw new LicenseError('offline');
    }
    let data = {};
    try { data = await res.json(); } catch { /* risposta vuota */ }
    if (!res.ok) throw new LicenseError(data.error || 'server', data);
    return data;
  }

  const session = () => read(KEYS.session);
  const needSession = () => {
    const s = session();
    if (!s) throw new LicenseError('session');
    return s;
  };

  async function requestCode(email) {
    email = String(email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new LicenseError('bad-email');
    await call('/v1/code', { email, lang });
    storage.set(KEYS.email, email);
  }

  async function login(code) {
    const email = read(KEYS.email);
    const { session: s } = await call('/v1/login', { email, code: String(code).trim() });
    storage.set(KEYS.session, s);
    emit();
  }

  /** Attiva questo dispositivo: risolve con l'elenco dei dispositivi; LicenseError 'limit' se i posti sono pieni. */
  async function activate() {
    const res = await call('/v1/activate', {
      session: needSession(),
      device: { id: deviceId(), name: deviceName(platform), platform },
    });
    const payload = await verifyToken(res.token);
    if (!payload) throw new LicenseError('server');
    storage.set(KEYS.token, res.token);
    storage.set(KEYS.lastCheck, String(clock()));
    verified = payload;
    emit();
    return res.devices ?? [];
  }

  const devices = async () => (await call('/v1/devices', { session: needSession() })).devices ?? [];
  const removeDevice = async id => {
    const res = await call('/v1/remove', { session: needSession(), deviceId: id });
    if (id === deviceId()) forget();
    return res.devices ?? [];
  };

  function forget() {
    del(KEYS.token);
    verified = null;
    emit();
  }

  /** Esci da questo dispositivo: libera il posto (serve la rete) e toglie l'accesso. */
  async function signOut() {
    if (session()) await removeDevice(deviceId());
    del(KEYS.session);
    forget();
  }

  /**
   * Controllo silenzioso: se il dispositivo è stato tolto da un altro, la licenza qui decade; se è ancora
   * valida il server manda un gettone nuovo, che riparte da 45 giorni.
   */
  async function check({ force = false } = {}) {
    const token = read(KEYS.token);
    if (!config.enabled || !token) return;
    const last = Number(read(KEYS.lastCheck)) || 0;
    if (!force && clock() - last < CHECK_EVERY && tokenAge() < RENEW_WARN_DAYS) return;
    try {
      const res = await call('/v1/check', { token });
      storage.set(KEYS.lastCheck, String(clock()));
      if (res.valid === false) return forget();
      const fresh = res.token ? await verifyToken(res.token) : null;
      if (fresh) {
        storage.set(KEYS.token, res.token);
        verified = fresh;
        emit();
      }
    } catch { /* niente rete: si resta come si è */ }
  }

  /** All'avvio: identità del dispositivo, gettone salvato (offline) e, se c'è rete, i controlli in silenzio. */
  async function init() {
    if (!config.enabled) return state();
    clock();
    await loadHardware();
    verified = await verifyToken(read(KEYS.token));
    emit();
    check();
    syncTrial();
    return state();
  }

  return {
    init, state, canControl, startTrial, check,
    requestCode, login, activate, devices, removeDevice, signOut,
    deviceId, hasSession: () => !!session(), email: () => read(KEYS.email),
    onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },
  };
}

export { b64url, fromB64url };
