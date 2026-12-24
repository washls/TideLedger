# Private ECDSA key is unrelated to Android application signing.
param([Parameter(Mandatory)][ValidateSet('init','sign')][string]$Mode)
$ErrorActionPreference='Stop'
$public = Join-Path $PSScriptRoot '../src/materialKey.json'
$homeDir = Join-Path $env:LOCALAPPDATA 'TideLedger/MaterialSigning'
$keyPath = Join-Path $homeDir 'p256-v1.dpapi'
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
$key = [Security.Cryptography.ECDsa]::Create([Security.Cryptography.ECCurve+NamedCurves]::nistP256)
try {
  if ($Mode -eq 'init') {
    if ((Test-Path -LiteralPath $public) -or (Test-Path -LiteralPath $keyPath)) { throw 'Key already exists. Refusing to overwrite signing identity.' }
    [IO.Directory]::CreateDirectory($homeDir) | Out-Null
    if ((Get-Item -LiteralPath $homeDir).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) { throw 'Unexpected signing path' }
    $raw = $key.ExportPkcs8PrivateKey()
    $blob = [Security.Cryptography.ProtectedData]::Protect($raw,$null,$scope)
    $stream = [IO.File]::Open($keyPath, [IO.FileMode]::CreateNew)
    try { $stream.Write($blob,0,$blob.Length); $stream.Flush($true) } finally { $stream.Dispose() }
    $pin = [Convert]::ToBase64String($key.ExportSubjectPublicKeyInfo())
    [IO.File]::WriteAllText($public, (@{spki=$pin}|ConvertTo-Json -Compress)+[Environment]::NewLine)
    Write-Output 'Created a DPAPI-protected signing key. Only its public key was added to src.'
  } else {
    $text = [Console]::In.ReadToEnd()
    if (!$text -or $text.Length -gt 8192 -or ($text | ConvertFrom-Json).scope -cne 'TideLedger/materials/v2') {throw 'Invalid signing request'}
    $raw = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($keyPath),$null,$scope)
    $read=0
    $key.ImportPkcs8PrivateKey($raw,[ref]$read)
    if ($read -ne $raw.Length -or [Convert]::ToBase64String($key.ExportSubjectPublicKeyInfo()) -cne (Get-Content -Raw -LiteralPath $public | ConvertFrom-Json).spki) {throw 'Incorrect signing key'}
    $signature = $key.SignData([Text.Encoding]::UTF8.GetBytes($text),[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.DSASignatureFormat]::IeeeP1363FixedFieldConcatenation)
    [Console]::Write([Convert]::ToBase64String($signature))
  }
} finally {
  if($raw){[Array]::Clear($raw,0,$raw.Length)}
  if ($key) {$key.Dispose()}
}
