param([ValidateSet('app','source','all')][string]$Mode = 'all')
$ErrorActionPreference = 'Stop'
$base = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$release = Join-Path $base 'release'
$version = (Get-Content -LiteralPath (Join-Path $base 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') {throw 'Invalid product version'}
$folder = "潮迹-$version"
$program = Join-Path $release $folder
$sourceItems = @('.github/workflows/materials.yml','src','tools','tests','assets','android/web','android/native','android/tests','android/README.md','android/DESIGN.md','android/tsconfig.json','android/web-build.mjs','android/build.ps1','docs/images','docs/使用说明.md','docs/开发说明.md','docs/第三方说明.md','package.json','package-lock.json','tsconfig.json','.gitignore','.gitattributes','README.md','LICENSE')
function New-TideArchive {
 param([string]$FileName,[string[]]$Items,[string]$RelativeTo,[string]$Prefix)
 $dest = Join-Path $release $FileName
 if (Test-Path -LiteralPath $dest) {throw "已有压缩包 $FileName，请先将旧包另存。"}
 $files = foreach ($item in $Items) {
   $entry = Get-Item -LiteralPath (Join-Path $RelativeTo $item) -Force
   if($entry.PSIsContainer){Get-ChildItem -LiteralPath $entry.FullName -Recurse -File -Force} else {$entry}
 }
 $zip = [IO.Compression.ZipFile]::Open($dest,[IO.Compression.ZipArchiveMode]::Create)
 try {
   foreach($file in $files){
     $rel=[IO.Path]::GetRelativePath($RelativeTo,$file.FullName).Replace('\','/')
     if ($rel -match '(^|/)(\.{2}|archive|reports|data|qa-[^/]*|_work|node_modules|profile|backups)/|\.sqlite|\.log$|\.db$|\.csv$|\.(p12|pem|key|keystore|jks|dpapi|apk|idsig|aab)$' -or $file.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {throw "Unexpected archive member $rel"}
     [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$file.FullName,$Prefix+$rel,[IO.Compression.CompressionLevel]::Optimal) | Out-Null
   }
 } finally {$zip.Dispose()}
 $check=[IO.Compression.ZipFile]::OpenRead($dest)
 try {
   if ($check.Entries.Count -ne $files.Count){throw 'Archive file count mismatch'}
   foreach($item in $check.Entries) {
     $stream=$item.Open()
     try {$a=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream))} finally {$stream.Dispose()}
     $src=Join-Path $RelativeTo $item.FullName.Substring($Prefix.Length)
     if((Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash -ne $a){throw "Hash mismatch $src"}
   }
   Write-Output "$FileName verified $($files.Count) files"
 } finally {$check.Dispose()}
 $fileHash=(Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash
 [IO.File]::WriteAllText("$dest.sha256","$fileHash  $FileName"+[Environment]::NewLine)
}
if($Mode -in @('app','all')){
 if(Get-ChildItem -LiteralPath $program -Directory -Force | Where-Object {$_.Name -notin 'resources','locales','licenses'}){throw 'Release must be a clean portable folder'}
 if ((Get-Item -LiteralPath (Join-Path $program '潮迹.exe')).VersionInfo.ProductVersion -ne $version) {throw 'Rebuild EXE before packaging'}
 New-TideArchive -FileName "TideLedger-v$version-Windows-x64.zip" -Items @($folder) -RelativeTo $release -Prefix ''
}
if($Mode -in @('source','all')){
 New-TideArchive -FileName "潮迹-v$version-源码.zip" -Items $sourceItems -RelativeTo $base -Prefix 'TideLedger/'
}
