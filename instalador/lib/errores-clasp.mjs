/**
 * Traducción de la salida de clasp a mensajes que entiende un centro.
 *
 * @module errores-clasp
 *
 * @ai_context
 *   Quien instala es jefatura o la coordinación TIC, no un desarrollador: un `invalid_grant` o un
 *   «User has not enabled the Apps Script API» no le dicen qué hacer. Cada error conocido se
 *   convierte en una frase y, cuando lo hay, en el paso del asistente al que volver para arreglarlo.
 */

/**
 * @typedef {{ codigo: string, mensaje: string, volverAPaso?: string }} ErrorTraducido
 */

/**
 * Reglas por orden de prioridad: la primera que casa gana. Cada `cuando` recibe la salida ya en
 * minúsculas.
 *
 * @type {{ cuando: (s: string) => boolean, error: ErrorTraducido }[]}
 */
const REGLAS = [
  {
    cuando: (s) =>
      s.includes('apps script api') &&
      (s.includes('not enabled') || s.includes('has not been used')),
    error: {
      codigo: 'api-desactivada',
      mensaje:
        'Falta activar la API de Apps Script en la cuenta del centro. Actívala y vuelve a intentarlo.',
      volverAPaso: 'api',
    },
  },
  {
    cuando: (s) =>
      s.includes('disabled by your administrator') || s.includes('admin_policy_enforced'),
    error: {
      codigo: 'bloqueado-admin',
      mensaje:
        'El administrador de Google Workspace tiene Apps Script restringido para esta cuenta. ' +
        'Pídele que permita Apps Script y el acceso de «clasp» a la cuenta que instala, y vuelve a intentarlo.',
    },
  },
  {
    cuando: (s) =>
      s.includes('invalid_grant') || s.includes('not logged in') || s.includes('no credentials'),
    error: {
      codigo: 'sin-sesion',
      mensaje: 'La sesión de este ordenador con Google caducó. Vuelve a conectarlo.',
      volverAPaso: 'login',
    },
  },
  {
    cuando: (s) => s.includes('requested entity was not found'),
    error: {
      codigo: 'script-no-existe',
      mensaje:
        'Ese proyecto de Apps Script ya no existe o pertenece a otra cuenta. Elige o crea otro.',
      volverAPaso: 'proyecto',
    },
  },
  {
    cuando: (s) => s.includes('maximum number of versions') || s.includes('version limit'),
    error: {
      codigo: 'sin-versiones',
      mensaje:
        'Este proyecto ha llegado al tope de versiones que Google permite por proyecto de Apps Script. ' +
        'Para seguir actualizando hace falta un proyecto nuevo (y la dirección de la intranet cambiará).',
    },
  },
];

/** Líneas finales de la salida que se muestran en un error desconocido. */
const LINEAS_DETALLE = 20;

/**
 * Traduce la salida de un clasp fallido a un error legible.
 *
 * @param {string} salida - stdout + stderr de clasp.
 * @returns {ErrorTraducido} Código estable, mensaje humano y, si procede, paso del asistente al que volver.
 *
 * @example
 * traducirErrorClasp('Error: invalid_grant'); // → { codigo: 'sin-sesion', …, volverAPaso: 'login' }
 *
 * @ai_context
 *   El asistente pinta el `mensaje` en una tarjeta y ofrece «Ir al paso X» con `volverAPaso`. Un
 *   error desconocido incluye las últimas líneas para que el centro las copie si pide ayuda.
 */
export function traducirErrorClasp(salida) {
  const texto = String(salida ?? '');
  const s = texto.toLowerCase();
  const regla = REGLAS.find((r) => r.cuando(s));
  if (regla) return { ...regla.error };
  const cola = texto.trimEnd().split(/\r?\n/).slice(-LINEAS_DETALLE).join('\n');
  return {
    codigo: 'desconocido',
    mensaje: `No se ha podido completar la operación. Copia esto si pides ayuda:\n\n${cola}`,
  };
}
