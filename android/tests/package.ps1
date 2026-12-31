param(
 [string]$Apk = '',
 [string]$BuildTools = '_work/android-sdk/tools/android-15'
)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath (Join-Path $PSScriptRoot '../..')
$version=(Get-Content -LiteralPath 'package.json' -Raw -Encoding UTF8 | ConvertFrom-Json).version
$manifest=[xml](Get-Content -LiteralPath 'android/native/AndroidManifest.xml' -Raw -Encoding UTF8)
$code=[int]$manifest.manifest.versionCode
$filename="TideLedger-v$version-Android.apk"
if(!$Apk){$Apk="release/android/$filename"}
if((Split-Path -Leaf $Apk) -cne $filename){throw 'APK filename must match project version'}
$classes=Join-Path "$PWD/_work/android" 'test-classes'
[IO.Directory]::CreateDirectory($classes)|Out-Null
javac -encoding UTF-8 -d $classes android/native/CloudProfiles.java android/tests/CloudProfilesTest.java
if($LASTEXITCODE){throw 'failed to compile cloud profile tests'}
java -cp $classes io.github.washls.tideledger.CloudProfilesTest
if($LASTEXITCODE){throw 'cloud profile tests failed'}
javac -encoding UTF-8 -d $classes android/native/ReleaseRules.java android/tests/ReleaseRulesTest.java
if($LASTEXITCODE){throw 'failed to compile updater tests'}
java -cp $classes io.github.washls.tideledger.ReleaseRulesTest
if($LASTEXITCODE){throw 'updater tests failed'}
javac -encoding UTF-8 -d $classes android/native/MaterialDownload.java android/tests/MaterialDownloadTest.java
if($LASTEXITCODE){throw 'material test compile failed'}
java -cp $classes io.github.washls.tideledger.MaterialDownloadTest
if($LASTEXITCODE){throw 'material download test failed'}
$path=(Resolve-Path -LiteralPath $Apk).Path
$hash=(Get-FileHash -LiteralPath $path).Hash
if((Get-Content -LiteralPath "$path.sha256" -Raw).Trim() -ne "$hash  $(Split-Path $path -Leaf)"){throw 'APK hash mismatch'}
java -jar "$BuildTools/lib/apksigner.jar" verify --verbose $path
if($LASTEXITCODE){throw 'APK signature failed'}
& "$BuildTools/zipalign.exe" -c 4 $path
if($LASTEXITCODE){throw 'zipalign failed'}
$info=& "$BuildTools/aapt2.exe" dump badging $path
if($LASTEXITCODE -or !$info[0].StartsWith("package: name='io.github.washls.tideledger' versionCode='$code' versionName='$version' ")){throw 'APK manifest/version mismatch'}
$info|Where-Object {$_ -match '^package:|^minSdkVersion|^targetSdkVersion|^uses-permission|^launchable-activity'}
if(@($info|Where-Object {$_ -match '^uses-permission' -and $_ -notin @("uses-permission: name='android.permission.INTERNET'","uses-permission: name='android.permission.REQUEST_INSTALL_PACKAGES'")}).Count -gt 0){throw 'unexpected permission'}
if(!($info -match "android.permission.REQUEST_INSTALL_PACKAGES")){throw 'missing update permission'}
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
