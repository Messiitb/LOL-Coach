# Build a portable, self-contained release ZIP for LOL Coach (Windows x64).
# ASCII only: Windows PowerShell 5.1 mis-decodes UTF-8 scripts without BOM.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File build-release.ps1
param(
  [string]$BasePython = 'C:\Users\Administrator\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python',
  [string]$OutDir = '',
  [switch]$SkipZip
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $OutDir) { $OutDir = Join-Path $root 'dist' }
$serverSrc = Join-Path $root 'live-coach\server.mjs'
$verMatch = [regex]::Match((Get-Content -Raw -Encoding UTF8 $serverSrc), "APP_VERSION\s*=\s*'([^']+)'")
if (-not $verMatch.Success) { throw 'APP_VERSION not found in live-coach/server.mjs' }
$version = $verMatch.Groups[1].Value
$name = "LOL-Coach-v$version"
$stage = Join-Path $OutDir $name
$zip = Join-Path $OutDir "$name-win-x64.zip"
$devVenv = Join-Path $root 'live-coach\vendor\ffmpeg\venv'
$desktop = Join-Path $root 'desktop'
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'

function Invoke-Robocopy {
  param([string]$Src, [string]$Dst, [string[]]$XD = @(), [string[]]$XF = @())
  if (-not (Test-Path -LiteralPath $Src)) { throw "Source not found: $Src" }
  New-Item -ItemType Directory -Force -Path $Dst | Out-Null
  $args = @($Src, $Dst, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/R:1', '/W:1')
  if ($XD.Count -gt 0) { $args += '/XD'; $args += $XD }
  if ($XF.Count -gt 0) { $args += '/XF'; $args += $XF }
  & robocopy @args | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy failed ($LASTEXITCODE): $Src -> $Dst" }
}

function Get-SizeMB {
  param([string]$Path)
  $sum = (Get-ChildItem -LiteralPath $Path -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum
  return [math]::Round(($sum / 1MB), 1)
}

Write-Host "[1/9] Clean staging: $stage"
if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

Write-Host "[2/9] Copy runtime and live-coach payload"
$rt = Join-Path $stage 'runtime'
New-Item -ItemType Directory -Force -Path $rt | Out-Null
Copy-Item -LiteralPath (Join-Path $root 'runtime\node.exe') -Destination (Join-Path $rt 'node.exe') -Force

$lc = Join-Path $stage 'live-coach'
New-Item -ItemType Directory -Force -Path $lc | Out-Null
Copy-Item -LiteralPath (Join-Path $root 'live-coach\server.mjs') -Destination (Join-Path $lc 'server.mjs') -Force
Invoke-Robocopy -Src (Join-Path $root 'live-coach\src') -Dst (Join-Path $lc 'src') -XD @('__pycache__')
Invoke-Robocopy -Src (Join-Path $root 'live-coach\public') -Dst (Join-Path $lc 'public') -XD @('__pycache__')
New-Item -ItemType Directory -Force -Path (Join-Path $lc 'tools') | Out-Null
Copy-Item -LiteralPath (Join-Path $root 'live-coach\tools\minimap_worker.py') -Destination (Join-Path $lc 'tools\minimap_worker.py') -Force

$vendorDst = Join-Path $lc 'vendor'
New-Item -ItemType Directory -Force -Path $vendorDst | Out-Null
foreach ($mjs in 'engine.mjs', 'lane.mjs', 'loadout.mjs') {
  Copy-Item -LiteralPath (Join-Path $root "live-coach\vendor\$mjs") -Destination (Join-Path $vendorDst $mjs) -Force
}
Invoke-Robocopy -Src (Join-Path $root 'live-coach\vendor\lol-ai-coach') -Dst (Join-Path $vendorDst 'lol-ai-coach') -XD @('__pycache__', '.git')
Invoke-Robocopy -Src (Join-Path $root 'live-coach\vendor\minimap') -Dst (Join-Path $vendorDst 'minimap') -XD @('__pycache__')

Write-Host "[3/9] Build bundled Python environment (vendor/python)"
if (-not (Test-Path -LiteralPath (Join-Path $BasePython 'python.exe'))) { throw "Base Python not found: $BasePython" }
if (-not (Test-Path -LiteralPath (Join-Path $devVenv 'Lib\site-packages'))) { throw "Dev venv not found: $devVenv" }
$py = Join-Path $vendorDst 'python'
New-Item -ItemType Directory -Force -Path (Join-Path $py 'Lib\site-packages') | Out-Null
foreach ($f in 'python.exe', 'python3.dll', 'python312.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'LICENSE.txt') {
  $src = Join-Path $BasePython $f
  if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination (Join-Path $py $f) -Force }
}
Invoke-Robocopy -Src (Join-Path $BasePython 'DLLs') -Dst (Join-Path $py 'DLLs') -XD @('__pycache__')
Invoke-Robocopy -Src (Join-Path $BasePython 'Lib') -Dst (Join-Path $py 'Lib') -XD @('site-packages', '__pycache__', 'idlelib', 'tkinter', 'turtledemo', 'ensurepip', 'venv', 'unittest', 'test')

$pkgItems = @()
foreach ($item in 'numpy', 'numpy.libs', 'PIL', 'pillow.libs', 'numpy-2.3.5.dist-info', 'pillow-12.3.0.dist-info') {
  $p = Join-Path $BasePython "Lib\site-packages\$item"
  if (Test-Path -LiteralPath $p) { $pkgItems += $p }
}
foreach ($item in 'cv2', 'onnxruntime', 'imageio_ffmpeg', 'flatbuffers', 'google', 'packaging', 'numpy', 'numpy.libs', 'PIL', 'pillow.libs',
  'protobuf-7.37.1.dist-info', 'flatbuffers-26.12.11.dist-info', 'onnxruntime-1.32.0.dist-info', 'imageio_ffmpeg-0.8.2.dist-info',
  'opencv_python_headless-5.1.0.95.dist-info', 'packaging-26.4.dist-info', 'numpy-2.3.5.dist-info', 'pillow-12.3.0.dist-info') {
  $p = Join-Path $devVenv "Lib\site-packages\$item"
  if (Test-Path -LiteralPath $p) { $pkgItems += $p }
}
$seen = @{}
foreach ($item in $pkgItems) {
  $leaf = Split-Path -Leaf $item
  if ($seen.ContainsKey($leaf)) { continue }
  $seen[$leaf] = $true
  Copy-Item -LiteralPath $item -Destination (Join-Path $py "Lib\site-packages\$leaf") -Recurse -Force
}
Get-ChildItem -LiteralPath $py -Recurse -Directory -Filter '__pycache__' -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
# Minimap worker only needs OpenCV image codecs; the 41 MB videoio ffmpeg plugin is unused.
Get-ChildItem -LiteralPath (Join-Path $py 'Lib\site-packages\cv2') -Filter 'opencv_videoio_ffmpeg*.dll' -ErrorAction SilentlyContinue | Remove-Item -Force

Write-Host "[4/9] Compile desktop shell (LoLCoach.exe) from current source"
if (-not (Test-Path -LiteralPath $csc)) { throw "C# compiler not found: $csc" }
foreach ($dll in 'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll') {
  $src = Join-Path $desktop $dll
  if (-not (Test-Path -LiteralPath $src)) { throw "WebView2 SDK file missing: $src" }
  Copy-Item -LiteralPath $src -Destination (Join-Path $stage $dll) -Force
}
$cscArgs = @(
  '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
  ('/out:' + (Join-Path $stage 'LoLCoach.exe')),
  ('/win32icon:' + (Join-Path $desktop 'app.ico')),
  ('/win32manifest:' + (Join-Path $desktop 'app.manifest')),
  '/reference:System.dll', '/reference:System.Core.dll', '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll',
  '/reference:System.Web.Extensions.dll', '/reference:System.IO.Compression.dll', '/reference:System.IO.Compression.FileSystem.dll',
  ('/reference:' + (Join-Path $desktop 'Microsoft.Web.WebView2.Core.dll')),
  ('/reference:' + (Join-Path $desktop 'Microsoft.Web.WebView2.WinForms.dll')),
  (Join-Path $desktop 'src\LoLCoachDesktop.cs')
)
$buildOut = & $csc @cscArgs 2>&1
if ($LASTEXITCODE -ne 0) {
  $buildOut | ForEach-Object { Write-Host $_ }
  throw "C# compile failed (exit $LASTEXITCODE)"
}
if (-not (Test-Path -LiteralPath (Join-Path $stage 'LoLCoach.exe'))) { throw 'LoLCoach.exe was not produced' }

Write-Host "[5/9] Copy fresh user data (built-in voice pack + default voice registry)"
Invoke-Robocopy -Src (Join-Path $root 'live-coach-data\voice-pack') -Dst (Join-Path $stage 'live-coach-data\voice-pack') -XD @('__pycache__')
New-Item -ItemType Directory -Force -Path (Join-Path $stage 'live-coach-data\voices') | Out-Null
Copy-Item -LiteralPath (Join-Path $root 'live-coach-data\voices\voices.json') -Destination (Join-Path $stage 'live-coach-data\voices\voices.json') -Force

Write-Host "[6/9] Add launcher and user guide"
Copy-Item -LiteralPath (Join-Path $root 'packaging\start-launcher.cmd') -Destination (Join-Path $stage 'Start-LOL-Coach.cmd') -Force
Copy-Item -LiteralPath (Join-Path $root 'packaging\README-distribution.txt') -Destination (Join-Path $stage 'README.txt') -Force
$guide = Get-ChildItem -LiteralPath $root -Filter 'README-*.md' -File -ErrorAction SilentlyContinue | Select-Object -First 1
if ($guide) {
  Copy-Item -LiteralPath $guide.FullName -Destination (Join-Path $stage 'MANUAL-zh.md') -Force
}

$stageMB = Get-SizeMB $stage
$stageFiles = (Get-ChildItem -LiteralPath $stage -Recurse -File | Measure-Object).Count
Write-Host ("[7/9] Staging size: {0} MB in {1} files" -f $stageMB, $stageFiles)

if (-not $SkipZip) {
  Write-Host "[8/9] Create ZIP: $zip"
  Push-Location $OutDir
  try {
    & tar.exe -a -c -f $zip $name
    $tarCode = $LASTEXITCODE
  } finally { Pop-Location }
  if ($tarCode -ne 0 -or -not (Test-Path -LiteralPath $zip)) {
    Write-Host 'tar.exe failed, falling back to .NET ZipFile...'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::CreateFromDirectory($stage, $zip, [System.IO.Compression.CompressionLevel]::Optimal, $true)
  }
  $zipMB = [math]::Round(((Get-Item -LiteralPath $zip).Length / 1MB), 1)
  $hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
  $shaFile = Join-Path $OutDir 'SHA256SUMS.txt'
  $line = "$hash  $name-win-x64.zip"
  if (Test-Path -LiteralPath $shaFile) {
    $existing = Get-Content -LiteralPath $shaFile -Encoding ASCII | Where-Object { $_ -notmatch [regex]::Escape("$name-win-x64.zip") }
    @($existing) + @($line) | Where-Object { $_.Trim() } | Set-Content -LiteralPath $shaFile -Encoding ASCII
  } else {
    $line | Set-Content -LiteralPath $shaFile -Encoding ASCII
  }
  Write-Host ("[9/9] DONE: {0} ({1} MB), SHA256 {2}" -f $zip, $zipMB, $hash)
} else {
  Write-Host "[9/9] DONE (SkipZip): staging folder at $stage ($stageMB MB)"
}
