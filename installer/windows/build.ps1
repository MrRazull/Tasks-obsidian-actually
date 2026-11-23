[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$BundleDir,

    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$OutputPath
)

# Build a single-file WinForms installer from one accepted plugin bundle.
# The bundle directory must contain main.js, manifest.json and styles.css.
# This script does not access the network or any Obsidian vault.

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

function Get-Sha256Hex {
    param([Parameter(Mandatory = $true)][string]$Path)

    $algorithm = [System.Security.Cryptography.SHA256]::Create()
    $stream = [System.IO.File]::OpenRead($Path)
    try {
        return ([System.BitConverter]::ToString($algorithm.ComputeHash($stream))).Replace('-', '').ToLowerInvariant()
    }
    finally {
        $stream.Dispose()
        $algorithm.Dispose()
    }
}

function Assert-NonEmptyFile {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Label
    )

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "$Label is missing: $Path"
    }

    $file = Get-Item -LiteralPath $Path
    if ($file.Length -le 0) {
        throw "$Label is empty: $Path"
    }

    return $file.FullName
}

$scriptDirectory = [System.IO.Path]::GetFullPath($PSScriptRoot)
$bundleRoot = (Resolve-Path -LiteralPath $BundleDir).ProviderPath
$bundleFiles = [ordered]@{}
foreach ($name in @('main.js', 'manifest.json', 'styles.css')) {
    $bundleFiles[$name] = Assert-NonEmptyFile -Path (Join-Path $bundleRoot $name) -Label "Bundle file $name"
}

try {
    $manifestText = [System.IO.File]::ReadAllText($bundleFiles['manifest.json'], [System.Text.Encoding]::UTF8)
    $manifest = ConvertFrom-Json -InputObject $manifestText -ErrorAction Stop
}
catch {
    throw "Bundle manifest.json is not valid UTF-8 JSON: $($_.Exception.Message)"
}

$idProperty = $manifest.PSObject.Properties['id']
$versionProperty = $manifest.PSObject.Properties['version']
if ($null -eq $idProperty -or $null -eq $versionProperty) {
    throw 'Bundle manifest.json must contain id and version fields.'
}
$pluginId = [string]$idProperty.Value
$pluginVersion = [string]$versionProperty.Value
if ($pluginId -ne 'obsidian-kanban' -and $pluginId -ne 'obsidian-tasks-plugin') {
    throw "Unsupported plugin id in manifest.json: $pluginId"
}
if ([string]::IsNullOrWhiteSpace($pluginVersion)) {
    throw 'Bundle manifest.json has an empty version.'
}

$sourcePaths = @(
    (Assert-NonEmptyFile -Path (Join-Path $scriptDirectory 'Installer.cs') -Label 'Installer.cs'),
    (Assert-NonEmptyFile -Path (Join-Path $scriptDirectory 'InstallerUi.cs') -Label 'InstallerUi.cs')
)

if ([string]::IsNullOrWhiteSpace($env:WINDIR)) {
    throw 'WINDIR is not set; cannot locate the .NET Framework C# compiler.'
}

$compilerCandidates = @()
if ([System.Environment]::Is64BitOperatingSystem) {
    $compilerCandidates += Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
}
$compilerCandidates += Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'

$compiler = $null
foreach ($candidate in $compilerCandidates) {
    if (Test-Path -LiteralPath $candidate -PathType Leaf) {
        $compiler = (Resolve-Path -LiteralPath $candidate).ProviderPath
        break
    }
}
if ($null -eq $compiler) {
    throw 'No .NET Framework v4 C# compiler was found in Framework64 or Framework.'
}

$outputFull = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
if ([System.IO.Path]::GetExtension($outputFull) -ine '.exe') {
    throw 'OutputPath must end in .exe.'
}

$outputDirectory = [System.IO.Path]::GetDirectoryName($outputFull)
if (Test-Path -LiteralPath $outputFull) {
    throw "OutputPath already exists; choose a new path to avoid overwriting it: $outputFull"
}
[System.IO.Directory]::CreateDirectory($outputDirectory) | Out-Null

$buildToken = [System.Guid]::NewGuid().ToString('N')
$stageName = 'obsidian-plugin-installer-' + $buildToken
$stageExe = Join-Path $outputDirectory ($stageName + '.exe')
$responseFile = Join-Path ([System.IO.Path]::GetTempPath()) ($stageName + '.rsp')

$bundleHashesBefore = [ordered]@{}
foreach ($name in @('main.js', 'manifest.json', 'styles.css')) {
    $bundleHashesBefore[$name] = Get-Sha256Hex -Path $bundleFiles[$name]
}
$sourceHashesBefore = [ordered]@{}
foreach ($sourcePath in $sourcePaths) {
    $sourceHashesBefore[[System.IO.Path]::GetFileName($sourcePath)] = Get-Sha256Hex -Path $sourcePath
}

$responseLines = @(
    '/nologo',
    '/target:winexe',
    '/platform:anycpu',
    '/utf8output',
    '/codepage:65001',
    '/optimize+',
    '/reference:System.dll',
    '/reference:System.Core.dll',
    '/reference:System.Windows.Forms.dll',
    '/reference:System.Drawing.dll',
    '/reference:System.Web.Extensions.dll',
    ('/out:"' + $stageExe + '"'),
    ('/resource:"' + $bundleFiles['main.js'] + '",main.js'),
    ('/resource:"' + $bundleFiles['manifest.json'] + '",manifest.json'),
    ('/resource:"' + $bundleFiles['styles.css'] + '",styles.css'),
    ('"' + $sourcePaths[0] + '"'),
    ('"' + $sourcePaths[1] + '"')
)

$utf8Bom = New-Object -TypeName System.Text.UTF8Encoding -ArgumentList $true
try {
    [System.IO.File]::WriteAllLines($responseFile, [string[]]$responseLines, $utf8Bom)

    $previousErrorActionPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        & $compiler ('@' + $responseFile)
        $compilerExitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previousErrorActionPreference
    }

    if ($compilerExitCode -ne 0) {
        throw "C# compiler exited with code $compilerExitCode."
    }
    if (-not (Test-Path -LiteralPath $stageExe -PathType Leaf) -or (Get-Item -LiteralPath $stageExe).Length -le 0) {
        throw 'C# compiler returned success but produced no non-empty executable.'
    }

    foreach ($name in @('main.js', 'manifest.json', 'styles.css')) {
        $currentHash = Get-Sha256Hex -Path $bundleFiles[$name]
        if ($currentHash -ne $bundleHashesBefore[$name]) {
            throw "Bundle file changed during compilation: $name"
        }
    }
    foreach ($sourcePath in $sourcePaths) {
        $sourceName = [System.IO.Path]::GetFileName($sourcePath)
        $currentHash = Get-Sha256Hex -Path $sourcePath
        if ($currentHash -ne $sourceHashesBefore[$sourceName]) {
            throw "Installer source changed during compilation: $sourceName"
        }
    }

    $outputHash = Get-Sha256Hex -Path $stageExe
    [System.IO.File]::Move($stageExe, $outputFull)

    $compilerVersion = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($compiler).FileVersion
    $receipt = [ordered]@{
        kind = 'windows-plugin-installer-build'
        plugin_id = $pluginId
        plugin_version = $pluginVersion
        compiler = [System.IO.Path]::GetFileName($compiler)
        compiler_version = $compilerVersion
        platform = 'AnyCPU'
        bundle_sha256 = $bundleHashesBefore
        installer_sources_sha256 = $sourceHashesBefore
        output_file = [System.IO.Path]::GetFileName($outputFull)
        output_sha256 = $outputHash
    }
    Write-Output ($receipt | ConvertTo-Json -Compress)
}
finally {
    foreach ($temporaryPath in @($stageExe, $responseFile)) {
        try {
            [System.IO.File]::Delete($temporaryPath)
        }
        catch {
            Write-Warning "Could not remove this build's temporary file: $temporaryPath"
        }
    }
}
