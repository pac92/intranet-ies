# Instalador de la intranet — Windows.
#
# Lo lanza instalar-windows.cmd con doble clic. Tres pasos:
#   [1/3] garantiza Node >= 20 (si falta, lo instala con winget tras preguntar);
#   [2/3] instala clasp en local (npm ci en esta carpeta, sin -g => sin permisos de administrador);
#   [3/3] arranca el asistente (node instalador\servidor.mjs), que abre el navegador.
#
# Relanzar es instantáneo: npm ci solo corre si clasp falta o no es la versión de package.json.
# El fichero se guarda en UTF-8 con BOM: Windows PowerShell 5.1 lee como ANSI un .ps1 sin BOM.

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
Set-Location -LiteralPath $PSScriptRoot

$NODE_MINIMO = 20
$DESCARGA_NODE = 'https://nodejs.org/es/download'

function Escribir-Paso([string]$texto) {
  Write-Host ''
  Write-Host $texto -ForegroundColor Cyan
}

function Fallar([string]$texto) {
  Write-Host ''
  Write-Host $texto -ForegroundColor Red
  exit 1
}

# Devuelve la versión mayor de un node.exe, o 0 si no se puede ejecutar.
function Version-Mayor([string]$node) {
  try {
    $v = & $node -p 'process.versions.node.split(''.'')[0]' 2>$null
    return [int]$v
  } catch {
    return 0
  }
}

# Busca un node.exe válido: primero el del PATH, después la ruta estándar del instalador oficial.
# Tras instalar con winget NO se confía en el PATH de esta sesión (no se refresca).
function Buscar-Node {
  $candidatos = @()
  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($cmd) { $candidatos += $cmd.Source }
  $candidatos += (Join-Path $env:ProgramFiles 'nodejs\node.exe')
  foreach ($c in $candidatos) {
    if ((Test-Path -LiteralPath $c) -and ((Version-Mayor $c) -ge $NODE_MINIMO)) { return $c }
  }
  return $null
}

# ---------------------------------------------------------------------------------------------
Escribir-Paso "[1/3] Comprobando Node.js (hace falta la versión $NODE_MINIMO o superior)…"
$node = Buscar-Node

if (-not $node) {
  Write-Host "No hay Node.js $NODE_MINIMO o superior en este ordenador."
  $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
  if ($winget) {
    $resp = Read-Host '¿Lo instalo ahora con winget? (S/n)'
    if ($resp -eq '' -or $resp -match '^[sSyY]') {
      & $winget.Source install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
      $node = Buscar-Node
    }
  }
  if (-not $node) {
    Start-Process $DESCARGA_NODE
    Fallar ("No he podido instalar Node.js automáticamente.`n" +
      "Se ha abierto $DESCARGA_NODE : instala la versión LTS y vuelve a hacer doble clic en el instalador.")
  }
}
Write-Host "Node.js listo: $node"

# ---------------------------------------------------------------------------------------------
Escribir-Paso '[2/3] Preparando clasp (la herramienta de Google que publica la intranet)…'
$alDia = 'const f=require(''fs'');try{const q=JSON.parse(f.readFileSync(''package.json'',''utf8'')).dependencies[''@google/clasp''];const i=JSON.parse(f.readFileSync(''node_modules/@google/clasp/package.json'',''utf8'')).version;process.exit(q===i?0:1)}catch(e){process.exit(1)}'
& $node -e $alDia
if ($LASTEXITCODE -ne 0) {
  $npm = Join-Path (Split-Path -Parent $node) 'npm.cmd'
  if (-not (Test-Path -LiteralPath $npm)) { Fallar "No encuentro npm junto a Node.js ($npm)." }
  & $npm ci --omit=dev --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { Fallar 'No se ha podido instalar clasp. Revisa la conexión a internet y vuelve a intentarlo.' }
} else {
  Write-Host 'clasp ya estaba instalado.'
}

# ---------------------------------------------------------------------------------------------
Escribir-Paso '[3/3] Abriendo el asistente en tu navegador… (no cierres esta ventana mientras lo uses)'
& $node (Join-Path $PSScriptRoot 'instalador\servidor.mjs')
exit $LASTEXITCODE
