# Intranet IES

**La intranet de tu instituto, dentro de tu Google Workspace**

`v3.20.1` · `Licencia AGPL-3.0` · `Google Workspace`

![Panel de inicio de jefatura: anuncios, expulsiones, horario, guardias del día y semáforo de convivencia del centro.](docs/img/inicio-jefatura.webp)

## Qué es

Guardias, ausencias, convivencia, horarios, calendario y tutoría en una sola aplicación que funciona sobre el Google Workspace del propio centro: los datos no salen de él.

Vive entero en el Google Workspace de vuestro centro: la aplicación es un proyecto de Apps Script de
vuestra cuenta y los datos, una hoja de cálculo de vuestro Drive. No hay servidores externos, ni
suscripciones, ni cuotas de pago: nada sale de vuestro dominio.

## Lo que hace

| | |
| --- | --- |
| **Inicio de cada docente**<br>Panel de inicio de un docente: su horario de hoy, guardias y anuncios.<br>![Panel de inicio de un docente: su horario de hoy, guardias y anuncios.](docs/img/inicio-profesor.webp) | **También en el móvil**<br>La intranet en el móvil: panel de inicio de un docente.<br>![La intranet en el móvil: panel de inicio de un docente.](docs/img/inicio-movil.webp) |
| **Guardias del día**<br>Parte de guardias del día: ausencias por tramo y docentes de guardia asignados.<br>![Parte de guardias del día: ausencias por tramo y docentes de guardia asignados.](docs/img/guardias-parte-dia.webp) | **Semáforo de convivencia**<br>Alumnado del centro con su semáforo de puntos de convivencia.<br>![Alumnado del centro con su semáforo de puntos de convivencia.](docs/img/alumnado-semaforo.webp) |
| **Ficha del alumno**<br>Ficha de un alumno: puntos de convivencia, partes, recuperaciones y medidas.<br>![Ficha de un alumno: puntos de convivencia, partes, recuperaciones y medidas.](docs/img/alumno-drawer-puntos.webp) | **Mi tutoría**<br>Mi tutoría: la convivencia del grupo de un vistazo.<br>![Mi tutoría: la convivencia del grupo de un vistazo.](docs/img/tutoria-convivencia.webp) |
| **Calendario del centro**<br>Calendario del centro en vista mensual, con actividades, reuniones y días no lectivos.<br>![Calendario del centro en vista mensual, con actividades, reuniones y días no lectivos.](docs/img/calendario-mes.webp) | **Horarios**<br>Horario semanal de una unidad, importado del programa de horarios.<br>![Horario semanal de una unidad, importado del programa de horarios.](docs/img/horarios.webp) |
| **Planos de clase**<br>Plano de clase de un grupo: el alumnado sentado por parejas frente a la pizarra.<br>![Plano de clase de un grupo: el alumnado sentado por parejas frente a la pizarra.](docs/img/puestos-plano.webp) | **Automatizaciones de correo**<br>Editor de automatizaciones de correo: cuándo se envía, a quién y con qué texto.<br>![Editor de automatizaciones de correo: cuándo se envía, a quién y con qué texto.](docs/img/automatizaciones-editor.webp) |
| **Partes del personal no docente**<br>Partes del personal no docente: las conductas que el centro le ha designado, a un toque.<br>![Partes del personal no docente: las conductas que el centro le ha designado, a un toque.](docs/img/partes-pas.webp) |   |

## Qué necesitas

- Un **Google Workspace del centro** (el de Educación sirve). No vale una cuenta personal `@gmail.com`:
  la intranet se publica solo para las personas de vuestro dominio.
- Una **cuenta institucional para instalarla** (por ejemplo, la de dirección o una creada para ello).
  La intranet trabaja en su nombre: guarda en su Drive y envía correos desde ella.
- Un ordenador con **Windows 10 o posterior, macOS 12 o posterior, o Linux**.
- Unos **30 minutos**.

## Instalar en 3 pasos

1. Descarga el fichero `.zip` de la última versión desde [la página de Releases](https://github.com/pac92/intranet-ies/releases/latest).
2. Descomprímelo en una carpeta de tu ordenador (por ejemplo, Documentos).
3. Haz doble clic en el lanzador de tu sistema:
   - **Windows:** `instalar-windows.cmd`. Si aparece «Windows protegió su PC», pulsa
     **Más información › Ejecutar de todas formas**.
   - **macOS:** `instalar-mac.command`. La primera vez, haz **clic derecho › Abrir** (si no, macOS
     dirá que no puede comprobar el desarrollador).
   - **Linux:** abre una terminal en la carpeta y ejecuta `bash instalar-linux.sh`.

Se abrirá una página en tu navegador que te guía paso a paso: instala lo que falte en el ordenador,
conecta tu cuenta, publica la intranet y te deja la pantalla de puesta en marcha **ya rellenada**.
Si no desmarcas la casilla de la bienvenida, envía estadísticas anónimas de la instalación (qué pasos
se completan y en cuál falla), sin ningún dato del centro, para saber cuántos centros la usan y dónde
se atascan.

![Pantalla de primer arranque: se pega el identificador de la hoja de cálculo del centro.](docs/img/setup-inicial.webp)

Después, la propia intranet te acompaña con la puesta a punto del centro: personas, horarios, cargos
y comprobaciones. Lo explica [la guía de primeros pasos](https://docs.intranet-ies.es/instalacion/).

![Puesta a punto: comprobaciones de que el centro está bien configurado.](docs/img/puesta-a-punto.webp)

## Actualizar

Cuando salga una versión nueva:

1. Haz antes una **copia de seguridad** desde la intranet: **Jefatura › Base de datos**.
2. Descarga el `.zip` nuevo, descomprímelo y vuelve a hacer doble clic en el lanzador.

El instalador reconoce la instalación de ese ordenador y la actualiza **sin cambiar la dirección** de
la intranet: el claustro sigue usando el mismo enlace.

## Privacidad

- Todo se ejecuta con la cuenta del centro que instala la intranet, dentro de vuestro Workspace.
- Las personas de las capturas no existen: los datos son ficticios y los avatares, ilustraciones.

## Preguntas frecuentes

**Tengo varias cuentas de Google abiertas en el navegador y algo falla.**
Google se confunde cuando hay varias sesiones a la vez. Crea un **perfil de Chrome** solo con la
cuenta del centro y usa la intranet (y el instalador) desde ese perfil.

**Google dice «Google no ha verificado esta aplicación».**
Es normal: la aplicación es vuestra, la acabáis de publicar con vuestra cuenta. Pulsa
**Configuración avanzada › Ir a …** y acepta los permisos.

**El instalador dice que el administrador tiene Apps Script restringido.**
Quien administra vuestro Workspace debe permitir Apps Script (y la API de Apps Script) para la cuenta
que instala, en la consola de administración de Google.

**Quiero actualizar desde otro ordenador.**
El instalador guarda los datos de la instalación (no los de la intranet) en una carpeta de
configuración: `%APPDATA%\intranet-ies` en Windows, `~/Library/Application Support/intranet-ies` en
macOS y `~/.config/intranet-ies` en Linux. Copia el fichero `instalacion.json` de esa carpeta a la
misma carpeta del otro ordenador y conecta allí la misma cuenta.

**¿Cuántas veces se puede actualizar?**
Google limita el número de versiones que guarda cada proyecto de Apps Script. La cifra está en
`versionesPorScript` del fichero `version.json`, y el instalador te avisa cuando te acercas al
límite.

## Licencia y créditos

Intranet IES se distribuye bajo la licencia **GNU Affero General Public License v3.0** (fichero
`LICENSE`).

Avatares de las capturas: estilo **Notionists**, de **Zoish** (CC0 1.0), generados con
**DiceBear** (MIT).
