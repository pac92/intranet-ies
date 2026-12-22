/**
 * Asistente web del instalador (vanilla, sin build). Habla solo con el servidor local
 * (`servidor.mjs`): el navegador nunca ejecuta clasp.
 *
 * El estado vive en el servidor (`/api/estado` → `instalacion.json`), así que cerrar la pestaña y
 * volver retoma donde se quedó. Todo texto que llega de fuera (salida de clasp, errores) se pinta
 * con `textContent`, nunca como HTML.
 *
 * @module asistente
 *
 * @ai_context
 *   Guía a la jefatura o al TIC de un centro, paso a paso y sin terminal, desde «tengo un zip» hasta
 *   «el claustro tiene la dirección de su intranet». En una segunda versión del zip pasa a modo
 *   actualizar: misma dirección, una versión más.
 */

// ---------------------------------------------------------------------------------------------
// Infraestructura

const TOKEN = new URLSearchParams(location.search).get('t') ?? '';
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

/**
 * Crea un elemento. Las cadenas hijas son texto (nunca HTML).
 *
 * @param {string} tag
 * @param {Record<string, any>} [props]
 * @param {...(Node | string | null | false | undefined)} hijos
 * @returns {HTMLElement}
 */
function h(tag, props = {}, ...hijos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') /** @type {any} */ (el)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of hijos) if (c) el.append(c);
  return el;
}

/** Error de la API con la forma `{ codigo, mensaje, volverAPaso?, detalle? }`. */
class ErrorApi extends Error {
  /** @param {{ codigo: string, mensaje: string, volverAPaso?: string, detalle?: string }} e */
  constructor(e) {
    super(e.mensaje);
    this.info = e;
  }
}

/**
 * Llama a la API del servidor local.
 *
 * @param {'GET' | 'POST'} metodo
 * @param {string} ruta
 * @param {object} [cuerpo]
 */
async function api(metodo, ruta, cuerpo) {
  let r;
  try {
    r = await fetch(ruta, {
      method: metodo,
      headers: {
        'X-Instalador-Token': TOKEN,
        ...(cuerpo ? { 'Content-Type': 'application/json' } : {}),
      },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
  } catch {
    throw new ErrorApi({
      codigo: 'sin-servidor',
      mensaje:
        'No puedo hablar con el instalador. ¿Has cerrado su ventana? Vuelve a hacer doble clic en el lanzador.',
    });
  }
  const j = await r.json().catch(() => ({
    ok: false,
    error: { codigo: 'respuesta', mensaje: `Respuesta inesperada (${r.status}).` },
  }));
  if (!j.ok) throw new ErrorApi(j.error);
  return j;
}

/** Estado global: lo que devuelve `/api/estado` y los datos estáticos del bundle. */
const S = {
  /** @type {any} */ estado: null,
  /** @type {{ versiones: any[], repoUrl: string | null, docsUrl: string | null }} */
  datos: { versiones: [], repoUrl: null, docsUrl: null },
  /** @type {string} */ actual: 'bienvenida',
  modo: 'instalar',
  confirmarNueva: false,
  /** @type {HTMLElement | null} */ log: null,
  /** @type {HTMLElement | null} */ fase: null,
};

const inst = () => S.estado?.instalacion ?? {};
const nombreProducto = () => S.estado?.version?.producto ?? 'Intranet';

async function recargarEstado() {
  S.estado = await api('GET', '/api/estado');
}

/** Marca un paso como hecho en el servidor. @param {string} paso */
async function marcar(paso) {
  await api('POST', '/api/paso', { paso });
  await recargarEstado();
}

// Log en vivo de clasp (SSE). El token va en la query: EventSource no admite cabeceras.
const eventos = new EventSource(`/api/eventos?t=${encodeURIComponent(TOKEN)}`);
eventos.addEventListener('linea', (e) => {
  if (!S.log) return;
  S.log.append(`${JSON.parse(e.data).texto}\n`);
  S.log.scrollTop = S.log.scrollHeight;
});
eventos.addEventListener('fase', (e) => {
  if (S.fase) S.fase.textContent = JSON.parse(e.data).texto;
});
eventos.addEventListener('enlace', (e) => {
  if (!S.fase) return;
  const url = JSON.parse(e.data).url;
  S.fase.replaceChildren(
    'Si no se ha abierto el navegador, ',
    h('a', { href: url, target: '_blank', rel: 'noopener' }, 'abre este enlace'),
    '.',
  );
});

/** Bloque de progreso en vivo (fase + log plegable). */
function bloqueProgreso() {
  S.fase = h('p', { className: 'fase' });
  S.log = h('pre', { className: 'log', role: 'log', 'aria-live': 'polite' });
  return h('div', {}, S.fase, h('details', {}, h('summary', {}, 'Ver el detalle técnico'), S.log));
}

// ---------------------------------------------------------------------------------------------
// Errores

/** @param {unknown} e */
function mostrarError(e) {
  const info =
    e instanceof ErrorApi
      ? e.info
      : { codigo: 'interno', mensaje: String(/** @type {any} */ (e)?.message ?? e) };
  const caja = $('error');
  const paso = info.volverAPaso && PASOS.find((p) => p.id === info.volverAPaso);
  caja.replaceChildren(
    h('strong', {}, 'Algo no ha ido bien'),
    h('p', {}, info.mensaje),
    paso &&
      h(
        'button',
        { type: 'button', className: 'boton secundario', onclick: () => ir(paso.id, 'instalar') },
        `Ir al paso «${paso.titulo}»`,
      ),
    info.detalle &&
      h(
        'details',
        {},
        h('summary', {}, 'Ver detalle técnico (cópialo si pides ayuda)'),
        h('pre', { className: 'log' }, info.detalle),
      ),
  );
  caja.hidden = false;
  caja.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function limpiarError() {
  $('error').hidden = true;
}

/**
 * Ejecuta una acción con el botón deshabilitado y los errores pintados.
 *
 * @param {HTMLButtonElement} boton
 * @param {() => Promise<void>} fn
 */
async function accion(boton, fn) {
  limpiarError();
  boton.disabled = true;
  try {
    await fn();
  } catch (e) {
    mostrarError(e);
  } finally {
    boton.disabled = false;
  }
}

// ---------------------------------------------------------------------------------------------
// Pasos del modo instalar

/**
 * @typedef {{ id: string, titulo: string, hecho: () => boolean, pintar: (c: HTMLElement) => void,
 *   alContinuar?: () => Promise<void> }} Paso
 */

/** Casilla que marca el paso como hecho en el servidor. @param {string} paso @param {string} texto */
function casilla(paso, texto) {
  const input = h('input', {
    type: 'checkbox',
    checked: inst().pasos?.includes(paso) ?? false,
    onchange: async (/** @type {Event} */ ev) => {
      if (/** @type {HTMLInputElement} */ (ev.target).checked)
        await marcar(paso).catch(mostrarError);
      pintarNavegacion();
    },
  });
  return h('label', { className: 'casilla' }, input, h('span', {}, texto));
}

/**
 * Casilla «Enviar estadísticas anónimas» (marcada por defecto). Solo se pinta si el bundle trae
 * configuración de estadísticas; si no, devuelve un fragmento vacío.
 * <!-- REVISAR COPY -->
 *
 * @returns {Node}
 */
function casillaEstadisticas() {
  const t = S.estado?.telemetria;
  if (!t?.disponible) return document.createDocumentFragment();
  const input = h('input', {
    type: 'checkbox',
    checked: t.activa,
    onchange: async (/** @type {Event} */ ev) => {
      const activa = /** @type {HTMLInputElement} */ (ev.target).checked;
      try {
        await api('POST', '/api/telemetria', { activa });
        t.activa = activa;
      } catch (e) {
        mostrarError(e);
      }
    },
  });
  return h(
    'label',
    { className: 'casilla' },
    input,
    h(
      'span',
      {},
      'Enviar estadísticas anónimas de instalación (pasos y errores, nunca datos del centro). Nos ayuda a saber cuántos centros la usan y dónde se atascan.',
    ),
  );
}

/** @type {Paso[]} */
const PASOS = [
  {
    id: 'bienvenida',
    titulo: 'Bienvenida',
    hecho: () => inst().pasos?.includes('bienvenida') ?? false,
    alContinuar: () => marcar('bienvenida'),
    pintar: (c) =>
      c.append(
        h(
          'p',
          {},
          `Vas a instalar ${nombreProducto()} en el Google Workspace de tu centro. Al terminar tendrás la dirección de vuestra intranet, lista para dársela al claustro.`,
        ),
        h('p', {}, 'Cuenta con unos 30 minutos. Necesitas:'),
        h(
          'ul',
          {},
          h('li', {}, 'Una cuenta de Google Workspace del centro (no sirve una @gmail.com).'),
          h('li', {}, 'Poder activar en esa cuenta la API de Apps Script (te decimos cómo).'),
          h('li', {}, 'Una hoja de cálculo vacía de esa misma cuenta (la creamos juntos).'),
        ),
        h(
          'p',
          { className: 'mudo' },
          'Puedes cerrar esta pestaña cuando quieras: al volver, seguirás donde lo dejaste.',
        ),
        casillaEstadisticas(),
      ),
  },
  {
    id: 'cuenta',
    titulo: 'La cuenta del centro',
    hecho: () => inst().pasos?.includes('cuenta') ?? false,
    pintar: (c) =>
      c.append(
        h(
          'p',
          {},
          'La intranet trabaja en nombre de la cuenta que la instala: guarda los datos en su Drive y envía los correos desde ella. Por eso debe ser una cuenta institucional del centro (por ejemplo, la de dirección o una creada para esto), no la personal de nadie.',
        ),
        h(
          'details',
          {},
          h('summary', {}, 'Soy administrador de Workspace y quiero crear una cuenta nueva'),
          h(
            'p',
            {},
            'Entra en ',
            h(
              'a',
              { href: 'https://admin.google.com', target: '_blank', rel: 'noopener' },
              'admin.google.com',
            ),
            ' › Usuarios › Añadir un usuario nuevo.',
          ),
        ),
        h(
          'p',
          { className: 'aviso' },
          'Abre un perfil de Chrome que tenga solo esa cuenta y sigue el resto de la instalación desde él. Con varias cuentas abiertas a la vez, Google se confunde.',
        ),
        casilla('cuenta', 'Tengo la cuenta del centro y el navegador abierto con ella.'),
      ),
  },
  {
    id: 'api',
    titulo: 'Activar la API',
    hecho: () => inst().pasos?.includes('api') ?? false,
    pintar: (c) =>
      c.append(
        h(
          'p',
          {},
          'Con la cuenta del centro, abre ',
          h(
            'a',
            {
              href: 'https://script.google.com/home/usersettings',
              target: '_blank',
              rel: 'noopener',
            },
            'la configuración de Apps Script',
          ),
          ' y pon el interruptor «API de Google Apps Script» en Activada.',
        ),
        h(
          'p',
          { className: 'mudo' },
          'Si aparece que está desactivado por el administrador, quien administra vuestro Workspace tiene que permitir Apps Script para esa cuenta desde la consola de administración.',
        ),
        casilla('api', 'He activado la API de Apps Script.'),
      ),
  },
  {
    id: 'login',
    titulo: 'Conectar este ordenador',
    hecho: () => Boolean(inst().cuentaClasp),
    pintar: (c) => {
      const cuenta = inst().cuentaClasp;
      const conectar = h(
        'button',
        { type: 'button', className: 'boton' },
        cuenta ? 'Conectar con otra cuenta' : 'Conectar este ordenador',
      );
      const salir = h(
        'button',
        { type: 'button', className: 'enlace' },
        '¿No es esa cuenta? Desconectar',
      );
      conectar.addEventListener('click', () =>
        accion(/** @type {HTMLButtonElement} */ (conectar), async () => {
          await api('POST', '/api/login');
          await recargarEstado();
          pintar();
        }),
      );
      salir.addEventListener('click', () =>
        accion(/** @type {HTMLButtonElement} */ (salir), async () => {
          await api('POST', '/api/logout');
          await recargarEstado();
          pintar();
        }),
      );
      const aviso =
        S.estado?.instalacion?.dominio &&
        ['gmail.com', 'googlemail.com'].includes(S.estado.instalacion.dominio);
      c.append(
        h(
          'p',
          {},
          'Se abrirá una página de Google para que des permiso a este ordenador a publicar en tu cuenta. Elige la cuenta del centro y acepta.',
        ),
        cuenta ? h('p', { className: 'ok' }, `✓ Conectado como ${cuenta}`) : null,
        aviso
          ? h(
              'p',
              { className: 'aviso' },
              'Es una cuenta personal de Gmail: la intranet necesita una cuenta de Google Workspace del centro.',
            )
          : null,
        h('div', { className: 'fila' }, conectar, cuenta ? salir : null),
        bloqueProgreso(),
      );
    },
  },
  {
    id: 'hoja',
    titulo: 'La hoja de datos',
    hecho: () => Boolean(inst().ssId),
    pintar: (c) => {
      const input = /** @type {HTMLInputElement} */ (
        h('input', {
          type: 'text',
          id: 'campo-hoja',
          value: inst().ssId ?? '',
          autocomplete: 'off',
        })
      );
      const estado = h('p', { className: 'mudo' });
      const validar = async () => {
        const { extraerIdHoja } = await import('/lib/google-ids.mjs');
        const id = input.value.trim() ? extraerIdHoja(input.value) : null;
        if (id) {
          input.value = id;
          estado.className = 'ok';
          estado.textContent = '✓ Hoja reconocida';
        } else {
          estado.className = 'mudo';
          estado.textContent = input.value.trim()
            ? 'Eso no parece la dirección de una hoja de cálculo de Google.'
            : '';
        }
        return id;
      };
      input.addEventListener('input', validar);
      PASOS_ACCION.hoja = async () => {
        if (!(await validar()))
          throw new ErrorApi({
            codigo: 'hoja-invalida',
            mensaje: 'Pega la dirección de una hoja de cálculo de Google.',
          });
        const r = await api('POST', '/api/validar', { hoja: input.value });
        if (!r.hoja)
          throw new ErrorApi({
            codigo: 'hoja-invalida',
            mensaje: 'Eso no parece la dirección de una hoja de cálculo de Google.',
          });
        await recargarEstado();
      };
      c.append(
        h(
          'p',
          {},
          'Los datos de la intranet viven en una hoja de cálculo de la cuenta del centro. Créala vacía y no la toques nunca a mano: la intranet la prepara sola.',
        ),
        h(
          'div',
          { className: 'fila' },
          h(
            'a',
            {
              className: 'boton secundario',
              href: 'https://sheets.new',
              target: '_blank',
              rel: 'noopener',
            },
            'Crear hoja vacía',
          ),
          h('span', { className: 'mudo' }, `Nombre sugerido: «${nombreProducto()} — Datos»`),
        ),
        h('label', { htmlFor: 'campo-hoja' }, 'Pega aquí la dirección de la hoja'),
        input,
        estado,
        h(
          'p',
          { className: 'aviso' },
          'Debe ser de la misma cuenta que conectaste en el paso anterior.',
        ),
      );
      if (input.value) validar();
    },
  },
  {
    id: 'admin',
    titulo: 'Administración',
    hecho: () => Boolean(inst().adminEmail),
    pintar: (c) => {
      const input = /** @type {HTMLInputElement} */ (
        h('input', {
          type: 'email',
          id: 'campo-admin',
          value: inst().adminEmail || inst().cuentaClasp || '',
          autocomplete: 'email',
        })
      );
      const aviso = h(
        'p',
        { className: 'aviso', hidden: true },
        'Ese correo es de otro dominio que la cuenta conectada. Asegúrate de que es correcto.',
      );
      PASOS_ACCION.admin = async () => {
        const r = await api('POST', '/api/validar', { email: input.value });
        if (!r.email?.valido)
          throw new ErrorApi({
            codigo: 'email-invalido',
            mensaje: 'Escribe un correo electrónico válido.',
          });
        await recargarEstado();
        if (r.email.avisoDominio && aviso.hidden) {
          aviso.hidden = false;
          throw new ErrorApi({
            codigo: 'aviso-dominio',
            mensaje: 'Revisa el aviso y pulsa Continuar de nuevo si es correcto.',
          });
        }
      };
      c.append(
        h(
          'p',
          {},
          'La persona que administra la intranet: podrá configurarla entera y dar permisos al resto. Normalmente, la propia cuenta del centro o la de dirección.',
        ),
        h('label', { htmlFor: 'campo-admin' }, 'Correo de administración'),
        input,
        aviso,
      );
    },
  },
  {
    id: 'proyecto',
    titulo: 'El proyecto',
    hecho: () => Boolean(inst().scriptId) && !S.confirmarNueva,
    pintar: (c) => {
      const titulo = /** @type {HTMLInputElement} */ (
        h('input', { type: 'text', id: 'campo-titulo', value: inst().titulo || nombreProducto() })
      );
      const existente = /** @type {HTMLInputElement} */ (
        h('input', { type: 'text', id: 'campo-script', autocomplete: 'off' })
      );
      /** @param {object} cuerpo */
      const usar = async (cuerpo) => {
        await api('POST', '/api/proyecto', {
          ...cuerpo,
          confirmarNueva: S.confirmarNueva || undefined,
        });
        S.confirmarNueva = false;
        await recargarEstado();
        pintar();
      };
      const crear = h('button', { type: 'button', className: 'boton' }, 'Crear el proyecto');
      crear.addEventListener('click', () =>
        accion(/** @type {HTMLButtonElement} */ (crear), () =>
          usar({ modo: 'crear', titulo: titulo.value }),
        ),
      );
      const usarExistente = h(
        'button',
        { type: 'button', className: 'boton secundario' },
        'Usar este proyecto',
      );
      usarExistente.addEventListener('click', () =>
        accion(/** @type {HTMLButtonElement} */ (usarExistente), () =>
          usar({ modo: 'existente', script: existente.value }),
        ),
      );
      c.append(
        h(
          'p',
          {},
          'La intranet se guarda como un proyecto de Apps Script en la cuenta del centro.',
        ),
        inst().scriptId && !S.confirmarNueva
          ? h('p', { className: 'ok' }, `✓ Proyecto listo (${inst().titulo || inst().scriptId})`)
          : null,
        h('label', { htmlFor: 'campo-titulo' }, 'Nombre del proyecto'),
        titulo,
        h('div', { className: 'fila' }, crear),
        h(
          'details',
          {},
          h('summary', {}, 'Ya tengo un proyecto de Apps Script'),
          h('label', { htmlFor: 'campo-script' }, 'Dirección o ID del proyecto'),
          existente,
          h('div', { className: 'fila' }, usarExistente),
        ),
        bloqueProgreso(),
      );
    },
  },
  {
    id: 'publicar',
    titulo: 'Publicar',
    hecho: () => Boolean(inst().webAppUrl),
    pintar: (c) => {
      const boton = h(
        'button',
        { type: 'button', className: 'boton grande' },
        'Publicar la intranet',
      );
      boton.addEventListener('click', () =>
        accion(/** @type {HTMLButtonElement} */ (boton), async () => {
          await api('POST', '/api/publicar');
          await recargarEstado();
          pintar();
        }),
      );
      c.append(
        h(
          'p',
          {},
          'Ahora se sube la aplicación al proyecto y se publica. Tarda uno o dos minutos.',
        ),
        inst().webAppUrl
          ? h('p', { className: 'ok' }, '✓ Publicada')
          : h('div', { className: 'fila' }, boton),
        h(
          'p',
          { className: 'mudo' },
          'Si algo falla después de empezar, no vuelvas a pulsar: lee el mensaje y copia el detalle técnico si pides ayuda.',
        ),
        bloqueProgreso(),
      );
    },
  },
  {
    id: 'abrir',
    titulo: 'Abrir la intranet',
    hecho: () => inst().pasos?.includes('abrir') ?? false,
    pintar: (c) => {
      const i = inst();
      const url = `${i.webAppUrl}?ss=${encodeURIComponent(i.ssId ?? '')}&admin=${encodeURIComponent(i.adminEmail ?? '')}`;
      c.append(
        h(
          'p',
          {},
          h(
            'a',
            { className: 'boton grande', href: url, target: '_blank', rel: 'noopener' },
            'Abrir mi intranet',
          ),
        ),
        h(
          'p',
          {},
          'Google te pedirá permisos para la aplicación. Si aparece «Google no ha verificado esta aplicación», es normal: es vuestra propia aplicación. Pulsa «Configuración avanzada» › «Ir a …» y acepta.',
        ),
        h(
          'p',
          {},
          'Llegarás a la pantalla de puesta en marcha con los datos ya rellenos. Pulsa «Analizar hoja» y después «Crear estructura», sin datos de ejemplo.',
        ),
        h('img', {
          className: 'captura',
          src: 'setup-inicial.webp',
          alt: 'Pantalla de puesta en marcha de la intranet, con el campo de la hoja de cálculo.',
        }),
        casilla('abrir', 'Ya veo la intranet.'),
      );
    },
  },
  {
    id: 'listo',
    titulo: '¡Lista!',
    hecho: () => true,
    pintar: (c) => pintarFinal(c, '¡Tu intranet está lista!'),
  },
];

/** Acciones de «Continuar» que dependen de los campos pintados (las rellena `pintar`). */
/** @type {Record<string, () => Promise<void>>} */
const PASOS_ACCION = {};

/**
 * Pantalla final común (instalación y actualización).
 *
 * @param {HTMLElement} c
 * @param {string} titulo
 */
function pintarFinal(c, titulo) {
  const url = inst().webAppUrl ?? '';
  const copiar = h('button', { type: 'button', className: 'boton secundario' }, 'Copiar');
  copiar.addEventListener('click', async () => {
    await navigator.clipboard.writeText(url).catch(() => {});
    copiar.textContent = 'Copiada ✓';
  });
  const cerrar = h('button', { type: 'button', className: 'boton' }, 'Cerrar el instalador');
  cerrar.addEventListener('click', () =>
    accion(/** @type {HTMLButtonElement} */ (cerrar), async () => {
      await api('POST', '/api/salir');
      eventos.close();
      $('paso').replaceChildren(
        h('h2', {}, 'Instalador cerrado'),
        h('p', {}, 'Ya puedes cerrar esta pestaña.'),
      );
      $('navegacion').hidden = true;
    }),
  );
  const guia = S.datos.docsUrl
    ? h(
        'a',
        { href: `${S.datos.docsUrl}/instalacion/`, target: '_blank', rel: 'noopener' },
        'la guía de primeros pasos',
      )
    : 'la guía de primeros pasos (README.md, en la carpeta del instalador)';
  c.replaceChildren(
    h('h2', { tabIndex: -1 }, titulo),
    h('code', { className: 'url' }, url),
    h('div', { className: 'fila' }, copiar),
    h(
      'p',
      {},
      h('strong', {}, 'Guárdala: es la dirección que daréis al claustro. '),
      'No cambiará cuando actualicéis.',
    ),
    h('p', {}, 'Siguiente: ', guia, '.'),
    h(
      'p',
      { className: 'mudo' },
      `La configuración del instalador está en ${S.estado?.carpetaConfig ?? ''}. Guárdala si vas a actualizar desde otro ordenador.`,
    ),
    h('div', { className: 'fila' }, cerrar),
  );
}

// ---------------------------------------------------------------------------------------------
// Modo actualizar

/** @param {string} v */
const sinSufijo = (v) => v.replace(/[-+].*$/, '');

/** @param {string} a @param {string} b */
function mayorQue(a, b) {
  const pa = sinSufijo(a).split('.').map(Number);
  const pb = sinSufijo(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
}

/** @param {HTMLElement} c */
function pintarActualizar(c) {
  const instalada = inst().version || '(desconocida)';
  const nueva = S.estado.version.version;
  const posteriores = S.datos.versiones.filter(
    (v) => !inst().version || mayorQue(v.version, inst().version),
  );

  const copia = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox' }));
  const boton = /** @type {HTMLButtonElement} */ (
    h('button', { type: 'button', className: 'boton grande', disabled: true }, 'Actualizar')
  );
  copia.addEventListener('change', () => (boton.disabled = !copia.checked));
  const contador = h('div', { className: 'mudo' }, 'Consultando las versiones usadas…');

  boton.addEventListener('click', () =>
    accion(boton, async () => {
      await api('POST', '/api/actualizar');
      await recargarEstado();
      pintarFinal(c, 'Hecho: misma dirección de siempre');
      enfocar();
    }),
  );

  const nuevaInstalacion = h(
    'button',
    { type: 'button', className: 'enlace' },
    'Empezar una instalación nueva',
  );
  nuevaInstalacion.addEventListener('click', () => {
    const confirmar = /** @type {HTMLInputElement} */ (
      h('input', { type: 'text', id: 'campo-confirmar', autocomplete: 'off' })
    );
    const seguir = /** @type {HTMLButtonElement} */ (
      h(
        'button',
        { type: 'button', className: 'boton secundario', disabled: true },
        'Empezar de nuevo',
      )
    );
    confirmar.addEventListener(
      'input',
      () => (seguir.disabled = confirmar.value.trim().toUpperCase() !== 'NUEVA'),
    );
    seguir.addEventListener('click', () => {
      S.confirmarNueva = true;
      ir('proyecto', 'instalar');
    });
    nuevaInstalacion.replaceWith(
      h(
        'div',
        { className: 'aviso' },
        h(
          'p',
          {},
          'Una instalación nueva crea otra intranet con otra dirección: el claustro tendría que cambiar de enlace y la actual dejaría de actualizarse desde aquí.',
        ),
        h('label', { htmlFor: 'campo-confirmar' }, 'Escribe NUEVA para confirmarlo'),
        confirmar,
        h('div', { className: 'fila' }, seguir),
      ),
    );
  });

  c.append(
    h(
      'p',
      {},
      `Este ordenador ya publicó la intranet. Versión instalada: `,
      h('strong', {}, instalada),
      ` → nueva: `,
      h('strong', {}, nueva),
      '.',
    ),
    posteriores.length
      ? h(
          'details',
          { open: true },
          h('summary', {}, 'Qué cambia'),
          ...posteriores.map((v) =>
            h(
              'div',
              {},
              h('h3', {}, `v${v.version} — ${v.titulo}`),
              h('ul', {}, ...v.novedades.map((/** @type {string} */ n) => h('li', {}, n))),
            ),
          ),
        )
      : null,
    contador,
    h(
      'label',
      { className: 'casilla' },
      copia,
      h('span', {}, 'He hecho una copia de seguridad (Jefatura › Base de datos).'),
    ),
    casillaEstadisticas(),
    h('div', { className: 'fila' }, boton),
    bloqueProgreso(),
    h('p', { className: 'mudo' }, nuevaInstalacion),
  );

  api('GET', '/api/versiones')
    .then((r) => {
      if (r.usadas == null || !r.tope) {
        contador.textContent = r.usadas == null ? '' : `Has usado ${r.usadas} versiones.`;
        return;
      }
      const pct = Math.min(100, Math.round((r.usadas / r.tope) * 100));
      const alto = pct >= 90;
      contador.replaceChildren(
        `Has usado ${r.usadas} de ${r.tope} versiones.`,
        h(
          'div',
          { className: `barra${alto ? ' alto' : ''}` },
          h('div', { style: `width:${pct}%` }),
        ),
        alto
          ? h(
              'p',
              { className: 'aviso' },
              'Quedan pocas: cuando se agoten hará falta un proyecto nuevo (y otra dirección).',
            )
          : null,
      );
    })
    .catch((e) => {
      contador.textContent = '';
      mostrarError(e);
    });
}

// ---------------------------------------------------------------------------------------------
// Navegación y pintado

/** Índice del primer paso sin completar (hasta él se puede navegar). */
const primeroPendiente = () => {
  const i = PASOS.findIndex((p) => !p.hecho());
  return i === -1 ? PASOS.length - 1 : i;
};

function enfocar() {
  /** @type {HTMLElement | null} */ (document.querySelector('#paso h2'))?.focus();
}

/** @param {string} id @param {'instalar' | 'actualizar'} [modo] */
function ir(id, modo) {
  if (modo) S.modo = modo;
  S.actual = id;
  limpiarError();
  pintar();
  enfocar();
}

function pintarLista() {
  const lista = $('lista-pasos');
  const progreso = document.querySelector('.progreso');
  if (S.modo === 'actualizar') {
    /** @type {HTMLElement} */ (progreso).hidden = true;
    return;
  }
  /** @type {HTMLElement} */ (progreso).hidden = false;
  const tope = primeroPendiente();
  lista.replaceChildren(
    ...PASOS.map((p, i) =>
      h(
        'li',
        {
          className: p.hecho() && p.id !== 'listo' && i < tope ? 'hecho' : '',
          'aria-current': p.id === S.actual ? 'step' : undefined,
        },
        h(
          'button',
          { type: 'button', disabled: i > tope, onclick: () => ir(p.id) },
          h('span', { className: 'texto' }, p.titulo),
        ),
      ),
    ),
  );
}

function pintarNavegacion() {
  const nav = $('navegacion');
  const i = PASOS.findIndex((p) => p.id === S.actual);
  const paso = PASOS[i];
  nav.hidden = S.modo === 'actualizar' || paso.id === 'listo';
  /** @type {HTMLButtonElement} */ ($('atras')).disabled = i === 0;
  /** @type {HTMLButtonElement} */ ($('continuar')).disabled =
    !paso.hecho() && !PASOS_ACCION[paso.id] && !paso.alContinuar;
  pintarLista();
}

function pintar() {
  const c = $('paso');
  c.replaceChildren();
  S.log = null;
  S.fase = null;
  if (S.modo === 'actualizar') {
    c.append(h('h2', { tabIndex: -1 }, 'Actualizar la intranet'));
    pintarActualizar(c);
  } else {
    const paso = PASOS.find((p) => p.id === S.actual) ?? PASOS[0];
    delete PASOS_ACCION[paso.id];
    c.append(h('h2', { tabIndex: -1 }, paso.titulo));
    paso.pintar(c);
  }
  pintarNavegacion();
}

$('atras').addEventListener('click', () => {
  const i = PASOS.findIndex((p) => p.id === S.actual);
  if (i > 0) ir(PASOS[i - 1].id);
});

$('continuar').addEventListener('click', () =>
  accion(/** @type {HTMLButtonElement} */ ($('continuar')), async () => {
    const i = PASOS.findIndex((p) => p.id === S.actual);
    const paso = PASOS[i];
    await (PASOS_ACCION[paso.id] ?? paso.alContinuar)?.();
    if (!paso.hecho())
      throw new ErrorApi({
        codigo: 'paso-incompleto',
        mensaje: 'Completa este paso antes de continuar.',
      });
    ir(PASOS[i + 1].id);
  }).finally(pintarNavegacion),
);

// ---------------------------------------------------------------------------------------------
// Arranque

try {
  if (!TOKEN) {
    throw new ErrorApi({
      codigo: 'sin-token',
      mensaje:
        'Abre el asistente con la dirección que muestra la ventana del instalador (incluye una clave de acceso).',
    });
  }
  const [, datos] = await Promise.all([
    recargarEstado(),
    fetch('datos.json')
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
  ]);
  if (datos) S.datos = datos;
  $('producto').textContent = nombreProducto();
  $('subtitulo').textContent = `Asistente de instalación · v${S.estado.version.version}`;
  document.title = `Instalar ${nombreProducto()}`;
  S.modo = S.estado.modo;
  S.actual = PASOS[primeroPendiente()].id;
  pintar();
  enfocar();
} catch (e) {
  $('paso').replaceChildren(h('h2', {}, 'No se puede iniciar el asistente'));
  mostrarError(e);
}
