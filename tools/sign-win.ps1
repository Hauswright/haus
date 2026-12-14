<#
.SYNOPSIS
  Signs Haus.exe and haus-mcp.exe using Microsoft Azure Artifact Signing,
  verifies both Authenticode signatures, regenerates SHA256.txt, and outputs
  a ready-to-share signed release zip.

.EXAMPLE
  .\tools\sign-win.ps1 `
    -ZipPath .\Haus-v0.2.17-win-x64.zip `
    -Endpoint "https://eus.codesigning.azure.net" `
    -AccountName "haus-signing" `
    -CertProfileName "haus-public"
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ZipPath,
  [Parameter(Mandatory = $true)][string]$Endpoint,
  [Parameter(Mandatory = $true)][string]$AccountName,
  [Parameter(Mandatory = $true)][string]$CertProfileName,
  [string]$TimestampUrl = "http://timestamp.acs.microsoft.com"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $ZipPath)) {
  throw "Zip not found: $ZipPath"
}

$signtool = Get-ChildItem -Path "${env:ProgramFiles(x86)}\Windows Kits\10\bin" -Recurse -Filter "signtool.exe" -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -match "\\x64\\signtool\.exe$" } |
  Sort-Object FullName -Descending |
  Select-Object -First 1 -ExpandProperty FullName
if (-not $signtool) {
  throw "signtool.exe (x64) not found. Install Windows 10/11 SDK."
}

$dlib = Get-ChildItem -Path "$env:USERPROFILE\.nuget\packages", "$env:USERPROFILE\.dotnet\tools" -Recurse -Filter "Azure.CodeSigning.Dlib.dll" -ErrorAction SilentlyContinue |
  Sort-Object FullName -Descending |
  Select-Object -First 1 -ExpandProperty FullName
if (-not $dlib) {
  throw "Azure.CodeSigning.Dlib.dll not found. Install Microsoft.Trusted.Signing.Client via NuGet or dotnet tool."
}

$work = Join-Path ([System.IO.Path]::GetTempPath()) ("haus-sign-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $work | Out-Null

try {
  $extractDir = Join-Path $work "pkg"
  Expand-Archive -LiteralPath $ZipPath -DestinationPath $extractDir -Force

  $metaPath = Join-Path $work "metadata.json"
  @{
    Endpoint               = $Endpoint
    CodeSigningAccountName = $AccountName
    CertificateProfileName = $CertProfileName
  } | ConvertTo-Json | Set-Content -LiteralPath $metaPath -Encoding UTF8

  $targets = @("Haus.exe", "haus-mcp.exe") | ForEach-Object {
    $found = Get-ChildItem -Path $extractDir -Recurse -Filter $_ | Select-Object -First 1
    if (-not $found) { throw "Missing $_ inside $ZipPath" }
    $found.FullName
  }

  foreach ($exe in $targets) {
    Write-Host "Signing $exe ..."
    & $signtool sign /v /debug /fd SHA256 /tr $TimestampUrl /td SHA256 /dlib $dlib /dmdf $metaPath $exe
    if ($LASTEXITCODE -ne 0) { throw "signtool sign failed for $exe" }

    Write-Host "Verifying $exe ..."
    & $signtool verify /pa /v $exe
    if ($LASTEXITCODE -ne 0) { throw "signtool verify failed for $exe" }
  }

  $outZip = [System.IO.Path]::Combine(
    (Split-Path -Parent (Resolve-Path $ZipPath)),
    ([System.IO.Path]::GetFileNameWithoutExtension($ZipPath) + "-signed.zip")
  )
  if (Test-Path -LiteralPath $outZip) { Remove-Item -LiteralPath $outZip -Force }
  Compress-Archive -Path (Join-Path $extractDir "*") -DestinationPath $outZip -CompressionLevel Optimal

  $shaPath = Join-Path (Split-Path -Parent $outZip) "SHA256-signed.txt"
  $lines = @()
  $lines += ((Get-FileHash -LiteralPath $outZip -Algorithm SHA256).Hash.ToLower() + "  " + (Split-Path -Leaf $outZip))
  foreach ($exe in $targets) {
    $lines += ((Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLower() + "  " + (Split-Path -Leaf $exe))
  }
  $lines | Set-Content -LiteralPath $shaPath -Encoding UTF8

  Write-Host ""
  Write-Host "DONE! Signed package: $outZip"
  Write-Host "Checksums written to: $shaPath"
}
finally {
  if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
}
