param(
 [string]$Apk = 'release/android/TideLedger-Android-1.0.0-preview.3.apk',
 [string]$BuildTools = '_work/android-sdk/tools/android-15'
)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath (Join-Path $PSScriptRoot '../..')
$path=(Resolve-Path -LiteralPath $Apk).Path
$hash=(Get-FileHash -LiteralPath $path).Hash
if((Get-Content -LiteralPath "$path.sha256" -Raw).Trim() -ne "$hash  $(Split-Path $path -Leaf)"){throw 'APK hash mismatch'}
java -jar "$BuildTools/lib/apksigner.jar" verify --verbose $path
if($LASTEXITCODE){throw 'APK signature failed'}
& "$BuildTools/zipalign.exe" -c 4 $path
if($LASTEXITCODE){throw 'zipalign failed'}
$info=& "$BuildTools/aapt2.exe" dump badging $path
$info|Where-Object {$_ -match '^package:|^minSdkVersion|^targetSdkVersion|^uses-permission|^launchable-activity'}
if(@($info|Where-Object {$_ -match '^uses-permission' -and $_ -ne "uses-permission: name='android.permission.INTERNET'"}).Count -gt 0){throw 'unexpected permission'}
if(!($info -match "^launchable-activity: name='io.github.washls.tideledger.MainActivity'")){throw 'missing entry point'}
$dir=Join-Path "$PWD/_work/android" ('check-'+[guid]::NewGuid().ToString('N'))
$zip=[IO.Compression.ZipFile]::OpenRead($path)
try{
 if($zip.Entries.FullName|Where-Object {$_ -match '(\\|\.\.|:|^/|\.p12$|cookies|\.sqlite|profile/|\.log$|accounts\.json)'} ){throw 'invalid entry'}
 [IO.Compression.ZipFileExtensions]::ExtractToDirectory($zip,$dir)
}finally{$zip.Dispose()}
$env:TIDE_WEB_ROOT=Join-Path $dir 'assets/site'
try{
 node android/tests/ui.mjs
 if($LASTEXITCODE){throw 'mobile tests failed'}
}finally{Remove-Item Env:TIDE_WEB_ROOT -ErrorAction SilentlyContinue}
"Checked $hash"
