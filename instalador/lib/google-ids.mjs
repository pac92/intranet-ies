/**
 * Parser único de identificadores de Google (hoja de cálculo, proyecto de Apps Script, deployment
 * de la web app) y utilidades de dominio/URL asociadas.
 *
 * Es `.mjs` con JSDoc tipado —y no `.ts`— para que lo consuman **dos** mundos sin duplicarse: la
 * intranet (cliente TS, vía `allowJs`, igual que `src/config/gas-quotas.mjs`) y el instalador del
 * bundle de distribución, que lo copia tal cual en build (`instalador/lib/google-ids.mjs`) y lo sirve
 * al asistente web. Sin dependencias ni APIs de Node o del DOM: solo `String`/`RegExp`/`URL`.
 *
 * @module google-ids
 *
 * @ai_context
 *   Un centro pega lo que tiene a mano: la dirección completa de la hoja copiada del navegador, con
 *   `#gid=0` o `?usp=sharing`, o el ID suelto. Este módulo normaliza las dos formas al mismo ID y
 *   rechaza con `null` cualquier otra cosa (un documento de Docs, una carpeta de Drive), para que el
 *   error se dé en la pantalla de puesta en marcha o en el instalador y no a mitad de una RPC lenta.
 *   La regla de ID es la misma que valida el servidor en `saveSpreadsheetId`.
 */

/** ID de Google: 20 o más caracteres de `[A-Za-z0-9_-]` (regla de `saveSpreadsheetId`). */
const ID_RE = /^[A-Za-z0-9_-]{20,}$/;

/** Fragmento de ID para componer patrones de ruta. */
const ID = '([A-Za-z0-9_-]{20,})';

/** `/spreadsheets/(u/N/)?d/<ID>` en una ruta de docs.google.com. */
const HOJA_RUTA_RE = new RegExp(`^/spreadsheets/(?:u/\\d+/)?d/${ID}(?:/|$)`);

/** `/(u/N/)?home/projects/<ID>` o `/(u/N/)?d/<ID>` en una ruta de script.google.com. */
const SCRIPT_RUTA_RE = new RegExp(`^/(?:u/\\d+/)?(?:home/projects|d)/${ID}(?:/|$)`);

/** `/s/<ID>/exec` al final de una ruta de web app (la regex de `deploy.ps1`). */
const DEPLOYMENT_RUTA_RE = /\/s\/([A-Za-z0-9_-]{20,})\/exec\/?$/;

/** Validación laxa de email (usuario@dominio.tld), la misma que `SetupView`. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Quita espacios y comillas (rectas o tipográficas) que rodean a lo pegado.
 *
 * @param {unknown} entrada - Texto pegado por la persona.
 * @returns {string} El texto limpio (cadena vacía si no era texto).
 */
function limpiar(entrada) {
  if (typeof entrada !== 'string') return '';
  return entrada
    .trim()
    .replace(/^["'«“‘]+|["'»”’]+$/g, '')
    .trim();
}

/**
 * Interpreta `texto` como URL https de `host`, o `null` si no lo es.
 *
 * @param {string} texto - Texto ya limpio.
 * @param {string} host - Host exigido (sin `www.`).
 * @returns {URL | null} La URL, o `null` si no parsea o el host no coincide.
 */
function urlDeHost(texto, host) {
  const conEsquema = /^[a-z][a-z0-9+.-]*:\/\//i.test(texto) ? texto : `https://${texto}`;
  let url;
  try {
    url = new URL(conEsquema);
  } catch {
    return null;
  }
  return url.hostname.toLowerCase() === host ? url : null;
}

/**
 * Extrae el ID de una hoja de cálculo de Google a partir de su URL o del ID suelto.
 *
 * Acepta `docs.google.com/spreadsheets/(u/N/)d/<ID>/…` (con `#gid=`, `?usp=`…), una URL de
 * `docs.google.com/spreadsheets…?id=<ID>` y el ID suelto, con espacios o comillas alrededor.
 *
 * @param {string} entrada - Lo que la persona ha pegado.
 * @returns {string | null} El ID, o `null` si no es una hoja de cálculo de Google.
 *
 * @example
 * extraerIdHoja('https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgVE2upms/edit#gid=0');
 * // → '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgVE2upms'
 *
 * @ai_context
 *   La pantalla de puesta en marcha y el paso «hoja» del instalador lo usan para aceptar la
 *   dirección tal cual se copia del navegador. Una URL de Docs o de una carpeta de Drive da `null`:
 *   pegar el enlace equivocado es el error más probable y debe pararse aquí.
 */
export function extraerIdHoja(entrada) {
  const texto = limpiar(entrada);
  if (!texto) return null;
  if (ID_RE.test(texto)) return texto;
  const url = urlDeHost(texto, 'docs.google.com');
  if (!url || !url.pathname.startsWith('/spreadsheets')) return null;
  const m = HOJA_RUTA_RE.exec(url.pathname);
  if (m) return m[1];
  const id = url.searchParams.get('id');
  return id && ID_RE.test(id) ? id : null;
}

/**
 * Extrae el ID de un proyecto de Apps Script a partir de su URL del editor o del ID suelto.
 *
 * Acepta `script.google.com/(u/N/)home/projects/<ID>/edit`, `script.google.com/(u/N/)d/<ID>/edit`
 * y el ID suelto.
 *
 * @param {string} entrada - Lo que la persona ha pegado.
 * @returns {string | null} El scriptId, o `null` si no es un proyecto de Apps Script.
 *
 * @example
 * extraerIdScript('https://script.google.com/home/projects/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit');
 * // → '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'
 *
 * @ai_context
 *   El instalador permite reutilizar un proyecto de Apps Script que el centro ya tenga en lugar de
 *   crear uno nuevo; este parser convierte la URL del editor en el scriptId que necesita clasp.
 */
export function extraerIdScript(entrada) {
  const texto = limpiar(entrada);
  if (!texto) return null;
  if (ID_RE.test(texto)) return texto;
  const url = urlDeHost(texto, 'script.google.com');
  if (!url) return null;
  const m = SCRIPT_RUTA_RE.exec(url.pathname);
  return m ? m[1] : null;
}

/**
 * Extrae el ID de deployment de la URL de una web app de Apps Script.
 *
 * Acepta `…/macros/s/<ID>/exec` y `…/a/macros/<dominio>/s/<ID>/exec` (con o sin query). Una URL
 * que termina en `/dev` (la de pruebas del editor) devuelve `null`.
 *
 * @param {string} url - URL de la web app.
 * @returns {string | null} El deploymentId, o `null`.
 *
 * @example
 * extraerIdDeployment('https://script.google.com/a/macros/ies.es/s/AKfycbx0123456789abcdefghij/exec');
 * // → 'AKfycbx0123456789abcdefghij'
 *
 * @ai_context
 *   La dirección de la intranet es estable solo mientras se redespliega sobre el mismo deployment
 *   (`clasp deploy -i`). Este parser recupera ese ID de una URL ya publicada; la de `/dev` no sirve
 *   porque no es un deployment versionado.
 */
export function extraerIdDeployment(url) {
  const texto = limpiar(url);
  if (!texto) return null;
  const sinQuery = texto.replace(/[?#].*$/, '');
  const m = DEPLOYMENT_RUTA_RE.exec(sinQuery);
  return m ? m[1] : null;
}

/**
 * Devuelve el dominio (en minúsculas) de un email, o `null` si no tiene formato de email.
 *
 * @param {string} email - Dirección de correo.
 * @returns {string | null} El dominio, p. ej. `'ies.es'`.
 *
 * @example
 * dominioDeEmail('ana@ies.es'); // → 'ies.es'
 *
 * @ai_context
 *   La web app se publica con `access: DOMAIN`, así que su URL lleva el dominio de Workspace de la
 *   cuenta que despliega. El instalador lo saca de esa cuenta para componer la dirección final y
 *   para avisar si el email de administración es de otro dominio.
 */
export function dominioDeEmail(email) {
  const texto = limpiar(email);
  if (!EMAIL_RE.test(texto)) return null;
  return texto.slice(texto.lastIndexOf('@') + 1).toLowerCase();
}

/**
 * Compone la URL pública de la web app de un dominio de Workspace.
 *
 * @param {string} dominio - Dominio de Workspace (p. ej. `'ies.es'`).
 * @param {string} deploymentId - ID del deployment.
 * @returns {string} `https://script.google.com/a/macros/<dominio>/s/<id>/exec`.
 *
 * @example
 * urlWebApp('ies.es', 'AKfycbx0123456789abcdefghij');
 * // → 'https://script.google.com/a/macros/ies.es/s/AKfycbx0123456789abcdefghij/exec'
 *
 * @ai_context
 *   Es la dirección que el centro dará al claustro. El instalador la calcula tras el primer
 *   despliegue y la guarda; como las actualizaciones reutilizan el deployment, no cambia nunca.
 */
export function urlWebApp(dominio, deploymentId) {
  return `https://script.google.com/a/macros/${encodeURIComponent(dominio)}/s/${encodeURIComponent(deploymentId)}/exec`;
}
