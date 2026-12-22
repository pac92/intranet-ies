/**
 * Estado persistente de la instalación de un centro, **fuera** de la carpeta del bundle.
 *
 * @module config
 *
 * @ai_context
 *   Cada versión de la intranet se descarga en una carpeta nueva; si el scriptId y el deployment
 *   vivieran dentro, la siguiente versión no los encontraría y acabaría creando otra URL. Por eso el
 *   estado del centro vive en la carpeta de configuración del usuario del sistema operativo, y una
 *   carpeta del bundle reenviada a otro centro no arrastra nada. Las credenciales de clasp también
 *   van ahí (todas las llamadas usan `-A <carpetaConfig>`), para no pisar las credenciales globales de clasp que la
 *   persona pudiera tener para otra cosa.
 */
import { mkdirSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Nombre de la carpeta de configuración dentro de la del sistema operativo. */
const NOMBRE = 'intranet-ies';

/**
 * @typedef {{ version: string, scriptId: string, deploymentId: string, webAppUrl: string,
 *   ssId: string, adminEmail: string, dominio: string, cuentaClasp: string, titulo: string,
 *   pasos: string[], instaladoEn: string, actualizadoEn: string, telemetria: boolean }} Instalacion
 *
 * `telemetria` es la casilla «Enviar estadísticas anónimas» del asistente (marcada por defecto). Es
 * una decisión del usuario, no un identificador, así que persiste entre versiones.
 */

/** @returns {Instalacion} Una instalación vacía (valores por defecto de cada campo). */
function vacia() {
  return {
    version: '',
    scriptId: '',
    deploymentId: '',
    webAppUrl: '',
    ssId: '',
    adminEmail: '',
    dominio: '',
    cuentaClasp: '',
    titulo: '',
    pasos: [],
    instaladoEn: '',
    actualizadoEn: '',
    telemetria: true,
  };
}

/**
 * Devuelve (y crea si no existe) la carpeta de configuración del instalador.
 *
 * - Windows: `%APPDATA%\intranet-ies`
 * - macOS: `~/Library/Application Support/intranet-ies`
 * - resto: `${XDG_CONFIG_HOME:-~/.config}/intranet-ies`
 *
 * @returns {string} Ruta absoluta de la carpeta.
 *
 * @example
 * carpetaConfig(); // → 'C:\\Users\\ana\\AppData\\Roaming\\intranet-ies'
 *
 * @ai_context
 *   Es el único sitio del ordenador donde queda rastro de la instalación: `instalacion.json` y las
 *   credenciales de clasp. El asistente la muestra al final para que el centro sepa qué copiar si
 *   cambia de ordenador.
 */
export function carpetaConfig() {
  let base;
  if (process.platform === 'win32') {
    base = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
  } else if (process.platform === 'darwin') {
    base = join(homedir(), 'Library', 'Application Support');
  } else {
    base = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  }
  const carpeta = join(base, NOMBRE);
  mkdirSync(carpeta, { recursive: true });
  return carpeta;
}

/** @returns {string} Ruta de `instalacion.json`. */
function ficheroInstalacion() {
  return join(carpetaConfig(), 'instalacion.json');
}

/**
 * Lee la instalación guardada.
 *
 * @returns {Promise<Instalacion | null>} La instalación (completada con los valores por defecto de
 *   los campos que falten), o `null` si este ordenador nunca ha instalado.
 *
 * @example
 * const inst = await leerInstalacion();
 * if (inst?.deploymentId) { … modo actualizar … }
 *
 * @ai_context
 *   Decide el modo del asistente: con `deploymentId` es una actualización (misma URL de siempre);
 *   sin él, una instalación nueva.
 */
export async function leerInstalacion() {
  let texto;
  try {
    texto = await readFile(ficheroInstalacion(), 'utf8');
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return null;
    throw e;
  }
  const datos = JSON.parse(texto);
  return { ...vacia(), ...datos, pasos: Array.isArray(datos.pasos) ? datos.pasos : [] };
}

/**
 * Fusiona `cambios` con la instalación guardada y la escribe de forma atómica (`.tmp` + `rename`).
 * Sella `actualizadoEn` siempre, e `instaladoEn` la primera vez que hay `deploymentId`.
 *
 * @param {Partial<Instalacion>} cambios - Campos a cambiar.
 * @returns {Promise<Instalacion>} La instalación resultante.
 *
 * @example
 * await guardarInstalacion({ scriptId: '1AbC…' });
 *
 * @ai_context
 *   Cada paso del asistente que produce un dato (cuenta, hoja, proyecto, deployment) lo persiste
 *   aquí al momento: cerrar la pestaña o el instalador a mitad no pierde nada, y la próxima versión
 *   encuentra el deployment sin preguntar.
 */
export async function guardarInstalacion(cambios) {
  const actual = (await leerInstalacion()) ?? vacia();
  const ahora = new Date().toISOString();
  /** @type {Instalacion} */
  const nueva = { ...actual, ...cambios, actualizadoEn: ahora };
  if (nueva.deploymentId && !nueva.instaladoEn) nueva.instaladoEn = ahora;
  const destino = ficheroInstalacion();
  const tmp = `${destino}.tmp`;
  await writeFile(tmp, `${JSON.stringify(nueva, null, 2)}\n`, 'utf8');
  await rename(tmp, destino);
  return nueva;
}
