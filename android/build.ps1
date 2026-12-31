param(
 [string]$BuildTools = '_work/android-sdk/tools/android-15',
 [string]$Platform = '_work/android-sdk/platform/android-35/android.jar',
 [switch]$Unsigned,
 [switch]$SkipWeb
)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath (Join-Path $PSScriptRoot '..')
$version=(Get-Content -LiteralPath 'package.json' -Raw -Encoding UTF8 | ConvertFrom-Json).version
$manifest=[xml](Get-Content -LiteralPath 'android/native/AndroidManifest.xml' -Raw -Encoding UTF8)
if($version -notmatch '^\d+\.\d+\.\d+$' -or $manifest.manifest.versionName -cne $version){
 throw 'Android versionName 与 package.json 版本不一致，请同步版本并递增 versionCode'
}
$bt=(Resolve-Path -LiteralPath $BuildTools).Path
$jar=(Resolve-Path -LiteralPath $Platform).Path
$webKit = & "$PSScriptRoot/native/Get-AndroidWebKit.ps1"
function Invoke-AndroidTool([string]$Program,[string[]]$Parameters){
  & $Program @Parameters
  if($LASTEXITCODE -ne 0){throw "构建工具失败 $Program"}
}
$work=Join-Path $PWD '_work/android'
$folder=Join-Path $work ('compile-'+[guid]::NewGuid().ToString('N'))
foreach($sub in 'classes','dex'){[IO.Directory]::CreateDirectory("$folder/$sub") | Out-Null}
if(!$SkipWeb){
 Invoke-AndroidTool 'node' @('node_modules/typescript/bin/tsc','-p','android/tsconfig.json')
 Invoke-AndroidTool 'node' @('android/web-build.mjs')
}
Invoke-AndroidTool "$bt/aapt2.exe" @('compile','--dir',"$work/res",'-o',"$folder/res.zip")
Invoke-AndroidTool "$bt/aapt2.exe" @('link','-o',"$folder/base.apk",'-I',$jar,'--manifest','android/native/AndroidManifest.xml',"$folder/res.zip")
Invoke-AndroidTool 'javac' @(
  '-encoding','UTF-8','-source','8','-target','8','-Xlint:-options','-bootclasspath',"$bt/core-lambda-stubs.jar;$jar",
  '-classpath',"$($webKit.Jar);$($webKit.Annotations)",'-d',"$folder/classes",
  'android/native/MainActivity.java','android/native/CloudSessions.java','android/native/CloudProfiles.java',
  'android/native/Updater.java','android/native/ReleaseRules.java','android/native/ApkProvider.java',
  'android/native/MaterialFiles.java','android/native/MaterialDownload.java'
)
Invoke-AndroidTool 'jar' @('cf',"$folder/classes.jar",'-C',"$folder/classes",'.')
Invoke-AndroidTool 'java' @('-cp',"$bt/lib/d8.jar",'com.android.tools.r8.D8','--release','--lib',$jar,'--min-api','28','--output',"$folder/dex","$folder/classes.jar",$webKit.Jar)
# Write assets with explicit ZIP paths. Some Windows aapt2 versions put
# backslashes in nested names, which Android AssetManager cannot resolve.
$items=@{'assets/licenses/androidx-webkit-LICENSE.txt'=$webKit.License}
foreach($f in (Get-ChildItem -LiteralPath "$work/assets" -File -Recurse -Force)){
 $path=[IO.Path]::GetRelativePath($work,$f.FullName).Replace('\','/')
 if($path -cnotmatch '^assets/(official\.js|site/(icon\.png|index\.html|ui\.(css|js)|assets/(catalog\.json|(icons|portraits)/[0-9]+\.webp))|licenses/(NOTICES\.md|TideLedger\.txt|(fflate|echarts|zrender|lucide-react|tslib|react-dom|react|scheduler)-(licenses-LICENSE-d3|LICENSE(\.txt)?|NOTICE)\.txt))$'){throw "意外的 APK 资源 $path"}
 if($f.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)){throw '资源链接无效'}
 $items[$path]=$f.FullName
}
foreach($path in 'assets/official.js','assets/site/index.html','assets/site/icon.png','assets/site/ui.css','assets/site/ui.js','assets/licenses/TideLedger.txt'){
 if(!$items.ContainsKey($path)){throw "缺少 $path"}
}
$zip=[IO.Compression.ZipFile]::Open("$folder/base.apk",[IO.Compression.ZipArchiveMode]::Update)
try{
 foreach($path in ($items.Keys|Sort-Object)){
  [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$items[$path],$path,[IO.Compression.CompressionLevel]::Optimal)|Out-Null
 }
 [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,"$folder/dex/classes.dex",'classes.dex',[IO.Compression.CompressionLevel]::Optimal)|Out-Null
} finally {$zip.Dispose()}
Invoke-AndroidTool "$bt/zipalign.exe" @('-f','4',"$folder/base.apk","$folder/aligned.apk")
if($Unsigned){Write-Output "已编译未签名包 $folder/aligned.apk";return}
# Local preview identity. Never put a signing key or password into the project or APK.
$keys=Join-Path $env:LOCALAPPDATA 'TideLedger/AndroidSigning'
[IO.Directory]::CreateDirectory($keys)|Out-Null
$keystore=Join-Path $keys 'preview.p12'
$secret=Join-Path $keys 'preview.dpapi'
if(!(Test-Path -LiteralPath $secret)){
 if(Test-Path -LiteralPath $keystore){throw '签名密钥已有对应密码，无法创建新密码'}
 $rand=[Security.Cryptography.RandomNumberGenerator]::GetBytes(36)
 $bytes=[Security.Cryptography.ProtectedData]::Protect($rand,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
 [IO.File]::WriteAllBytes($secret,$bytes)
}
$rand=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($secret),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
$env:TIDE_PREVIEW_PASS=[Convert]::ToBase64String($rand)
try{
 if(!(Test-Path -LiteralPath $keystore)){
  Invoke-AndroidTool 'keytool' @('-genkeypair','-alias','tide-preview','-keyalg','RSA','-keysize','3072','-validity','10000','-storetype','PKCS12','-keystore',$keystore,'-storepass:env','TIDE_PREVIEW_PASS','-dname','CN=TideLedger Android Preview')
 }
 $apk="$folder/TideLedger-v$version-Android.apk"
 Invoke-AndroidTool 'java' @('-jar',"$bt/lib/apksigner.jar",'sign', '--min-sdk-version','24','--ks',$keystore,'--ks-key-alias','tide-preview','--ks-pass','env:TIDE_PREVIEW_PASS','--v4-signing-enabled','false','--out',$apk,"$folder/aligned.apk")
} finally {Remove-Item Env:TIDE_PREVIEW_PASS -ErrorAction SilentlyContinue}
Invoke-AndroidTool 'java' @('-jar',"$bt/lib/apksigner.jar",'verify','--verbose','--print-certs',$apk)
Invoke-AndroidTool "$bt/zipalign.exe" @('-c','4',$apk)
$check=[IO.Compression.ZipFile]::OpenRead($apk)
try{
 foreach($entry in $check.Entries){
  if($entry.FullName -match '\\|(?:^|/)\.\.(?:/|$)'){throw 'APK 资源路径异常'}
  if(!$items.ContainsKey($entry.FullName) -and $entry.FullName -cnotmatch '^(classes.dex|AndroidManifest.xml|resources.arsc|res/drawable-nodpi(-v4)?/tide.png|META-INF/(TIDE-PRE\.(RSA|SF)|MANIFEST.MF))$'){throw "额外文件 $($entry.FullName)"}
 }
 foreach($path in $items.Keys){
  $entry=$check.GetEntry($path)
  if(!$entry){throw "路径不兼容 $path"}
  $stream=$entry.Open()
  try{$hash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream))}finally{$stream.Dispose()}
  if((Get-FileHash -LiteralPath $items[$path]).Hash -ne $hash){throw "内容校验失败 $path"}
 }
 Write-Output "检查通过，共 $($check.Entries.Count) 项，$($items.Count) 个资源逐一读回一致"
}finally{$check.Dispose()}
[IO.Directory]::CreateDirectory("$PWD/release/android") | Out-Null
$dest=Join-Path "$PWD/release/android" (Split-Path $apk -Leaf)
Copy-Item -LiteralPath $apk -Destination $dest -Force
$hash=(Get-FileHash -LiteralPath $dest).Hash
[IO.File]::WriteAllText("$dest.sha256","$hash  $(Split-Path $dest -Leaf)"+[Environment]::NewLine)
Write-Output "$hash $dest"
