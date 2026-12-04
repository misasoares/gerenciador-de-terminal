# Sobe o instalador do Windows numa release que o scripts/release.sh (Mac) ja publicou.
# uso (no Windows, depois do release.sh no Mac): git pull; git checkout v<versao>; npm run release:win -- <versao>
# Gera o setup na mesma tag, envia o .exe e regrava o SHA256SUMS com a linha dele (os apps conferem o hash por ali).
# So ASCII aqui: o powershell.exe 5.1 le o -File sem BOM no codepage do sistema.
param([string]$V)
function Stop-Release([string]$m) { Write-Host "release-win: $m" -ForegroundColor Red; exit 1 }

Set-Location (Split-Path -Parent $PSScriptRoot)
if ($V -notmatch '^\d+\.\d+\.\d+$') { Stop-Release "versao invalida: '$V' (ex.: npm run release:win -- 0.8.3)" }
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { Stop-Release 'gh nao instalado (winget install GitHub.cli; gh auth login)' }
gh auth status *> $null
if ($LASTEXITCODE -ne 0) { Stop-Release 'gh sem login (gh auth login)' }
if (git status --porcelain) { Stop-Release 'ha mudancas nao commitadas' }

git fetch --tags --quiet origin
$head = (git rev-parse HEAD).Trim()
$tag = (git rev-parse "v$V^{commit}" 2>$null)
if (-not $tag -or $head -ne $tag.Trim()) { Stop-Release "o HEAD nao esta na tag v$V (git checkout v$V)" }
$pkg = (Get-Content package.json -Raw | ConvertFrom-Json).version
if ($pkg -ne $V) { Stop-Release "package.json esta em $pkg, nao $V" }
$rel = gh release view "v$V" --json isDraft,isPrerelease,assets | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or -not $rel) { Stop-Release "a release v$V nao existe; publique antes pelo Mac (npm run release -- $V)" }
if (-not ($rel.assets | Where-Object name -eq 'SHA256SUMS')) { Stop-Release "a release v$V nao tem SHA256SUMS" }

Write-Host "== Windows"
Get-ChildItem dist -Filter 'gerenciador-de-terminal-*-setup.exe*' -ErrorAction SilentlyContinue | Remove-Item -Force
npm run pack:win
if ($LASTEXITCODE -ne 0) { Stop-Release 'o build do Windows falhou' }
$name = "gerenciador-de-terminal-$V-win-x64-setup.exe"
$exe = Join-Path (Resolve-Path dist) $name
if (-not (Test-Path -LiteralPath $exe)) { Stop-Release "o build nao gerou dist\$name" }

$tmp = Join-Path ([IO.Path]::GetTempPath()) ("gt-release-win-" + [Guid]::NewGuid())
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
  gh release download "v$V" --pattern SHA256SUMS --dir $tmp
  if ($LASTEXITCODE -ne 0) { Stop-Release 'nao consegui baixar o SHA256SUMS' }
  $sums = Join-Path $tmp 'SHA256SUMS'
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $exe).Hash.ToLower()
  $lines = @(Get-Content -LiteralPath $sums | Where-Object { $_ -and $_ -notmatch ([regex]::Escape($name) + '$') })
  $lines += "$hash  $name"
  # LF e sem BOM, como o shasum do Mac
  [IO.File]::WriteAllText($sums, (($lines -join "`n") + "`n"), (New-Object Text.UTF8Encoding $false))
  gh release upload "v$V" $exe $sums --clobber
  if ($LASTEXITCODE -ne 0) { Stop-Release 'o upload falhou' }
} finally {
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
gh release view "v$V" --json assets --jq '.assets[].name'
Write-Host "publicado: $name em v$V"
