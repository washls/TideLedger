$ErrorActionPreference='Stop'
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$bridge = Get-ChildItem -LiteralPath "$env:WINDIR\Microsoft.NET\assembly\GAC_MSIL\System.Runtime.WindowsRuntime" -File -Recurse -Filter 'System.Runtime.WindowsRuntime.dll' | Select-Object -First 1 -ExpandProperty FullName
$refs = "/r:" + (Get-ChildItem -Path "${env:ProgramFiles(x86)}\Windows Kits\10\UnionMetadata" -File -Filter Windows.winmd -Recurse | Where-Object DirectoryName -NotMatch "Facade" | Select-Object -First 1 -ExpandProperty FullName)
& "$framework\csc.exe" /nologo /target:exe /platform:x64 /out:_work\PageReader.exe /codepage:65001 /r:System.Drawing.dll /r:System.Runtime.dll /r:System.Runtime.InteropServices.WindowsRuntime.dll "/r:$bridge" $refs tools\PageReader.cs
exit $LASTEXITCODE
