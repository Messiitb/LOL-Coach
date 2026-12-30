# Build and publish a LOL Coach release to GitHub Releases.
# ASCII only: Windows PowerShell 5.1 mis-decodes UTF-8 scripts without BOM.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File release-github.ps1 -Notes "Fixed ...","Improved ..."
#   powershell -NoProfile -ExecutionPolicy Bypass -File release-github.ps1 -NotesFile .\release-notes.md
#   powershell -NoProfile -ExecutionPolicy Bypass -File release-github.ps1 -SkipBuild -DryRun
#
# The version comes from live-coach/server.mjs (APP_VERSION). Everything is uploaded
# to the GitHub Release tagged v<version>:
#   LOL-Coach-v<version>-win-x64.zip   portable package
#   update.json                         update manifest read by the in-app updater
#   SHA256SUMS.txt                      checksums
[CmdletBinding(PositionalBinding = $false)]
param(
  [string]$Repo = 'Messiitb/LOL-Coach',
  [string[]]$Notes = @(),
  [string]$NotesFile = '',
  [switch]$SkipBuild,
  [switch]$Draft,
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$outDir = Join-Path $root 'dist'
$serverSrc = Join-Path $root 'live-coach\server.mjs'
$verMatch = [regex]::Match((Get-Content -Raw -Encoding UTF8 $serverSrc), "APP_VERSION\s*=\s*'([^']+)'")
if (-not $verMatch.Success) { throw 'APP_VERSION not found in live-coach/server.mjs' }
$version = $verMatch.Groups[1].Value
$name = "LOL-Coach-v$version"
$zipName = "$name-win-x64.zip"
$zip = Join-Path $outDir $zipName
$tag = "v$version"
$title = "LOL Coach $tag"
$u8 = New-Object System.Text.UTF8Encoding($false)

$gh = 'C:\Program Files\GitHub CLI\gh.exe'
if (-not (Test-Path -LiteralPath $gh)) { $gh = 'gh' }
$git = 'C:\Program Files\Git\cmd\git.exe'

Write-Host "[release] Repo: $Repo  Version: $version  Tag: $tag"
if (-not $SkipBuild) {
  Write-Host '[release] Running build-release.ps1 ...'
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'build-release.ps1')
  if ($LASTEXITCODE -ne 0) { throw "build-release.ps1 failed ($LASTEXITCODE)" }
}
if (-not (Test-Path -LiteralPath $zip)) { throw "Release zip not found: $zip (run build-release.ps1 first)" }

if (Test-Path -LiteralPath $git) {
  $dirty = & $git -C $root status --porcelain
  if ($dirty) {
    Write-Host 'WARNING: working tree has uncommitted changes; commit and push before publishing so the tag matches the source.'
    if (-not $DryRun) {
      throw 'Uncommitted changes detected. Commit and push first, or pass -SkipBuild with a clean tree.'
    }
  }
}

# ---- release notes ----
$noteLines = @()
if ($NotesFile) {
  if (-not (Test-Path -LiteralPath $NotesFile)) { throw "Notes file not found: $NotesFile" }
  $noteLines = @(Get-Content -LiteralPath $NotesFile -Encoding UTF8 | ForEach-Object { $_.Trim() } | Where-Object { $_ })
} else {
  $noteLines = @($Notes | ForEach-Object { $_ -split "`r?`n" } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
}
if ($noteLines.Count -eq 0) { $noteLines = @("LOL Coach $tag") }

# ---- update manifest (read by the in-app updater via releases/latest/download/update.json) ----
$item = Get-Item -LiteralPath $zip
$hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
$downloadUrl = "https://github.com/$Repo/releases/download/$tag/$zipName"
$publishedAt = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
$manifest = [ordered]@{
  version     = $version
  title       = $title
  notes       = @($noteLines)
  url         = $downloadUrl
  pageUrl     = "https://github.com/$Repo/releases/tag/$tag"
  sha256      = $hash
  size        = [int64]$item.Length
  publishedAt = $publishedAt
}
$updateJson = Join-Path $outDir 'update.json'
[System.IO.File]::WriteAllText($updateJson, ($manifest | ConvertTo-Json -Depth 5), $u8)

# ---- GitHub release notes markdown ----
$mdPath = Join-Path $outDir "release-notes-$tag.md"
$mdLines = @("# $title", '')
foreach ($line in $noteLines) { $mdLines += "- $line" }
$mdLines += @(
  '',
  '## Downloads',
  "- $zipName (portable, Windows x64)",
  '- update.json / SHA256SUMS.txt',
  '',
  "SHA256: ``$hash``",
  "Size: $($item.Length) bytes"
)
[System.IO.File]::WriteAllText($mdPath, (($mdLines -join "`r`n") + "`r`n"), $u8)

$shaFile = Join-Path $outDir 'SHA256SUMS.txt'
Write-Host "[release] zip:    $zip"
Write-Host "[release] sha256: $hash"
Write-Host "[release] size:   $($item.Length) bytes"
Write-Host "[release] manifest url: https://github.com/$Repo/releases/latest/download/update.json"
Write-Host "[release] update.json:"
Write-Output (Get-Content -LiteralPath $updateJson -Raw -Encoding UTF8)

if ($DryRun) {
  Write-Host '[release] DryRun - nothing uploaded.'
  exit 0
}

# ---- publish ----
& $gh auth status *> $null
if ($LASTEXITCODE -ne 0) { throw "GitHub CLI is not logged in. Run: gh auth login --hostname github.com --git-protocol https --web" }

$createArgs = @('release', 'create', $tag, $zip, $updateJson)
if (Test-Path -LiteralPath $shaFile) { $createArgs += $shaFile }
$createArgs += @('--repo', $Repo, '--title', $title, '--notes-file', $mdPath)
if ($Draft) { $createArgs += '--draft' } else { $createArgs += '--latest' }
Write-Host "[release] Publishing: gh $($createArgs -join ' ')"
& $gh @createArgs
if ($LASTEXITCODE -ne 0) { throw "gh release create failed ($LASTEXITCODE)" }
Write-Host "[release] DONE: https://github.com/$Repo/releases/tag/$tag"
Write-Host "[release] Latest manifest: https://github.com/$Repo/releases/latest/download/update.json"
