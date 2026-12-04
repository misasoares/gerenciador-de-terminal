# Atualiza o Gerenciador de Terminal no Windows depois que o app fecha: roda o instalador NSIS em modo
# silencioso na mesma pasta e reabre o app. Roda fora da pasta do app (o app copia este arquivo para a
# pasta de atualizacoes), porque o instalador sobrescreve a pasta do app.
# uso: update-helper.ps1 win-setup <pid do app> <exe instalado> <setup baixado> <pasta updates> <versao nova> <versao atual>
# Sem rollback: o instalador troca tudo de uma vez; se ele falhar, o app anterior continua e reabre.
# So ASCII aqui: o powershell.exe 5.1 le o -File sem BOM no codepage do sistema.
param([string]$Kind, [int]$AppPid, [string]$Target, [string]$Art, [string]$Upd, [string]$To, [string]$From)

$waitExit = if ($env:GT_HELPER_WAIT_EXIT) { [int]$env:GT_HELPER_WAIT_EXIT } else { 30 }
$waitOk = if ($env:GT_HELPER_WAIT_OK) { [int]$env:GT_HELPER_WAIT_OK } else { 60 }
$log = Join-Path $Upd 'helper.log'
$dir = Split-Path -Parent $Target

function Write-Log([string]$m) { Add-Content -LiteralPath $log -Value ((Get-Date -Format 'yyyy-MM-ddTHH:mm:ss') + ' ' + $m) }

function Set-Failed([string]$m) {
  Write-Log ('falhou: ' + $m)
  $at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  Set-Content -LiteralPath (Join-Path $Upd 'failed.json') -Value ('{"from":"' + $From + '","to":"' + $To + '","at":"' + $at + '"}')
}

function Start-App {
  # testes: um .ps1 que recebe o exe no lugar de abrir o app
  if ($env:GT_HELPER_LAUNCH) { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $env:GT_HELPER_LAUNCH $Target; return }
  Start-Process -FilePath $Target -WorkingDirectory $dir
}

# processos que ainda seguram arquivos da pasta do app (o app, as janelas, o daemon)
function Get-AppProcs {
  $prefix = $dir.TrimEnd('\') + '\'
  @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Id -eq $AppPid -or ($_.Path -and $_.Path.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) })
}

Write-Log ("inicio: $Kind $From -> $To ($Target)")
if ($Kind -ne 'win-setup') { Set-Failed ('tipo desconhecido: ' + $Kind); exit 1 }

$deadline = (Get-Date).AddSeconds($waitExit)
while ((Get-AppProcs).Count -gt 0) {
  if ((Get-Date) -gt $deadline) {
    Set-Failed ("o app nao fechou em ${waitExit}s; nada foi trocado")
    exit 1
  }
  Start-Sleep -Milliseconds 500
}

# /S: silencioso; --updated: o instalador sabe que e atualizacao; /D= tem que ser o ultimo e sem aspas
$p = Start-Process -FilePath $Art -ArgumentList @('--updated', '/S', "/D=$dir") -Wait -PassThru
if ($p.ExitCode -ne 0) {
  Set-Failed ('o instalador saiu com codigo ' + $p.ExitCode)
  Start-App
  exit 1
}

Write-Log ("instalado; abrindo $To")
Remove-Item -LiteralPath (Join-Path $Upd "ok-$To") -Force -ErrorAction SilentlyContinue
Start-App

$deadline = (Get-Date).AddSeconds($waitOk)
while (-not (Test-Path -LiteralPath (Join-Path $Upd "ok-$To"))) {
  if ((Get-Date) -gt $deadline) {
    # sem copia da versao anterior para voltar: so registra
    Write-Log ("a versao $To nao confirmou em ${waitOk}s")
    exit 1
  }
  Start-Sleep -Milliseconds 500
}
Remove-Item -LiteralPath (Join-Path $Upd "ok-$To") -Force -ErrorAction SilentlyContinue
Write-Log ("ok: $To")
exit 0
