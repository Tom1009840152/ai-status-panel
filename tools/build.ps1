# Portable Windows x64 build. Only the bundled Electron runtime and our local sources ship.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$version = '40.8.0'
$expected = '1a4e17a87e04bdd21c327f187556cb8d0cd33c499aefc174256f826a1849cfb6'
$name = "electron-v$version-win32-x64.zip"
$dist = Join-Path $root 'dist'
$bundle = Join-Path $dist 'AI-Status-Panel'
$appDir = Join-Path $bundle 'resources\app'
$executable = Join-Path $bundle 'AI-Status-Panel.exe'
$stamp = Join-Path $bundle '.runtime-version'
$archive = Join-Path $env:USERPROFILE "AppData\Local\electron\Cache\$name"
if ($env:ELECTRON_ZIP) { $archive = $env:ELECTRON_ZIP }
[void][System.IO.Directory]::CreateDirectory($bundle)
if (!(Test-Path -LiteralPath $stamp) -or (Get-Content -LiteralPath $stamp -Raw).Trim() -ne $expected -or !(Test-Path -LiteralPath $executable)) {
    if (!(Test-Path -LiteralPath $archive)) {
        $archive = Join-Path $dist $name
        if (!(Test-Path -LiteralPath $archive)) {
            Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/electron/electron/releases/download/v$version/$name" -OutFile $archive
        }
    }
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash -ne $expected) {
        throw 'Unexpected Electron archive SHA-256.'
    }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($archive)
    try {
        foreach ($entry in $zip.Entries) {
            if (!$entry.Name -or $entry.FullName -eq 'resources/default_app.asar') { continue }
            $target = [IO.Path]::GetFullPath((Join-Path $bundle $entry.FullName))
            if (!$target.StartsWith($bundle + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe archive entry' }
            if ($entry.FullName -eq 'electron.exe') { $target = $executable }
            [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $true)
        }
    } finally { $zip.Dispose() }
    [IO.File]::WriteAllText($stamp, $expected)
}
foreach ($dir in @('desktop', 'src', 'third_party\ttokttok-pet', 'third_party\clawd-pet')) {
    [void][IO.Directory]::CreateDirectory((Join-Path $appDir $dir))
}
foreach ($file in @('package.json','third_party\ttokttok-pet\LICENSE','third_party\clawd-pet\LICENSE')) {
    Copy-Item -LiteralPath (Join-Path $root $file) -Destination (Join-Path $appDir $file) -Force
}
$petSource = Join-Path $root 'third_party\clawd-pet'
$petDestination = Join-Path $appDir 'third_party\clawd-pet'
foreach ($file in (Get-ChildItem -LiteralPath $petSource -Filter 'clawd-*.svg' -File)) {
    Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $petDestination $file.Name) -Force
}
foreach ($dir in @('desktop','src')) {
    $files = Get-ChildItem -LiteralPath (Join-Path $root $dir) -File
    foreach ($file in $files) {
        if ($file.Extension -in @('.js','.html','.css','.png','.ico')) {
            Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $appDir $dir) -Force
        }
    }
}
# Compile the small Windows HID utility with the in-box .NET Framework compiler.
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$brightness = Join-Path $appDir 'desktop\WaveshareBrightness.exe'
& $compiler /nologo /target:exe /platform:x64 /optimize+ "/out:$brightness" (Join-Path $root 'desktop\WaveshareBrightness.cs')
if ($LASTEXITCODE -ne 0) { throw 'Could not compile the Waveshare brightness control.' }
Write-Output $executable
