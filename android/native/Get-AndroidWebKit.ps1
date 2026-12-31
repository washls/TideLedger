# Standalone dependency resolution for both javac checks and the APK build.
$ErrorActionPreference = 'Stop'
$version = '1.12.1'
$sha256 = '18A0A51AD129E0C8563F031D46C8A7E61169F56AE84E562A0D75686941262111'
$cache = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot "../../_work/android-sdk/androidx-webkit/$version"))
[IO.Directory]::CreateDirectory($cache) | Out-Null

function Test-AndroidWebKitFile([string]$Path, [string]$Hash) {
  return (Test-Path -LiteralPath $Path -PathType Leaf) -and
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ceq $Hash
}

function Get-AndroidWebKitDependency([string]$Artifact, [string]$Hash) {
  $file = Join-Path $cache ([IO.Path]::GetFileName($Artifact))
  if (!(Test-AndroidWebKitFile $file $Hash)) {
    $download = "$file.$([guid]::NewGuid().ToString('N')).tmp"
    try {
      $url = "https://dl.google.com/dl/android/maven2/androidx/$Artifact"
      Invoke-WebRequest -Uri $url -OutFile $download -TimeoutSec 45 -MaximumRetryCount 2 -RetryIntervalSec 1
      if (!(Test-AndroidWebKitFile $download $Hash)) { throw "$Artifact SHA-256 校验失败" }
      [IO.File]::Move($download, $file, $true)
    } finally {
      if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download -Force }
    }
  }
  return $file
}

function Get-AndroidWebKitEntry([IO.Compression.ZipArchive]$Archive, [string]$Name) {
  $entry = $Archive.GetEntry($Name)
  if (!$entry) { throw "AndroidX WebKit 缺少 $Name" }
  $path = Join-Path $cache $entry.Name
  $stream = $entry.Open()
  try { $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)) }
  finally { $stream.Dispose() }
  if (!(Test-AndroidWebKitFile $path $hash)) {
    $temporary = "$path.$([guid]::NewGuid().ToString('N')).tmp"
    try {
      [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $temporary)
      [IO.File]::Move($temporary, $path, $true)
    } finally {
      if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
    }
  }
  return $path
}

$aar = Get-AndroidWebKitDependency "webkit/webkit/$version/webkit-$version.aar" $sha256
# Compile-only Java annotations for RestrictTo.Scope. The app never loads them.
$annotations = Get-AndroidWebKitDependency 'annotation/annotation/1.3.0/annotation-1.3.0.jar' '97DC45AFEFE3A1E421DA42B8B6E9F90491477C45FC6178203E3A5E8A05EE8553'
$archive = [IO.Compression.ZipFile]::OpenRead($aar)
try {
  [pscustomobject]@{
    Jar = Get-AndroidWebKitEntry $archive 'classes.jar'
    Annotations = $annotations
    License = Get-AndroidWebKitEntry $archive 'META-INF/androidx/webkit/webkit/LICENSE.txt'
  }
} finally { $archive.Dispose() }
