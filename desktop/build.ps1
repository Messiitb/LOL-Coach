# Build the LOL Coach desktop shell (.NET Framework 4.8 + WebView2).
$ErrorActionPreference = 'Stop'

$desktop = $PSScriptRoot
$root = Split-Path -Parent $desktop
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$src = Join-Path $desktop 'src\LoLCoachDesktop.cs'
$manifest = Join-Path $desktop 'app.manifest'
$icon = Join-Path $desktop 'app.ico'
$sourceIcon = Join-Path $root 'live-coach\public\assets\app-icon.ico'
$exe = Join-Path $desktop 'LoLCoach.exe'
$sdk = Join-Path $desktop 'vendor\webview2-1.0.4402.50'
$coreDll = Join-Path $sdk 'lib\net462\Microsoft.Web.WebView2.Core.dll'
$winformsDll = Join-Path $sdk 'lib\net462\Microsoft.Web.WebView2.WinForms.dll'
$loaderDll = Join-Path $sdk 'runtimes\win-x64\native\WebView2Loader.dll'

if (-not (Test-Path -LiteralPath $csc)) { throw "C# compiler not found: $csc" }
if (-not (Test-Path -LiteralPath $src)) { throw "Source not found: $src" }
if (-not (Test-Path -LiteralPath $coreDll)) { throw "WebView2 SDK not found: $coreDll" }
if (-not (Test-Path -LiteralPath $winformsDll)) { throw "WebView2 SDK not found: $winformsDll" }
if (-not (Test-Path -LiteralPath $loaderDll)) { throw "WebView2Loader not found: $loaderDll" }

if (-not (Test-Path -LiteralPath $icon)) {
    Copy-Item -LiteralPath $sourceIcon -Destination $icon
}

Copy-Item -LiteralPath $coreDll -Destination (Join-Path $desktop 'Microsoft.Web.WebView2.Core.dll') -Force
Copy-Item -LiteralPath $winformsDll -Destination (Join-Path $desktop 'Microsoft.Web.WebView2.WinForms.dll') -Force
Copy-Item -LiteralPath $loaderDll -Destination (Join-Path $desktop 'WebView2Loader.dll') -Force

$cscArgs = @(
    '/nologo'
    '/target:winexe'
    '/platform:x64'
    '/optimize+'
    '/codepage:65001'
    ('/out:' + $exe)
    ('/win32icon:' + $icon)
    ('/win32manifest:' + $manifest)
    '/reference:System.dll'
    '/reference:System.Core.dll'
    '/reference:System.Drawing.dll'
    '/reference:System.Windows.Forms.dll'
    '/reference:System.Web.Extensions.dll'
    '/reference:System.IO.Compression.dll'
    '/reference:System.IO.Compression.FileSystem.dll'
    ('/reference:' + (Join-Path $desktop 'Microsoft.Web.WebView2.Core.dll'))
    ('/reference:' + (Join-Path $desktop 'Microsoft.Web.WebView2.WinForms.dll'))
    $src
)

$output = & $csc @cscArgs 2>&1
if ($LASTEXITCODE -ne 0) {
    $output | ForEach-Object { Write-Host $_ }
    throw "C# compile failed (exit $LASTEXITCODE)"
}
if ($output) { $output | ForEach-Object { Write-Host $_ } }
if (-not (Test-Path -LiteralPath $exe)) { throw "Compile did not produce $exe" }
$item = Get-Item -LiteralPath $exe
Write-Host ("Built: {0} ({1:N0} bytes)" -f $item.FullName, $item.Length)
