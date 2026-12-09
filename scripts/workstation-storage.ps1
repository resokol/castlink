param([Parameter(Mandatory=$true)][string]$OutputPath)
if (!(Test-Path -LiteralPath 'D:\AGENTS.md')) { return }
if ((Get-Content -LiteralPath 'D:\AGENTS.md' -Raw) -notmatch 'Workstation project storage policy') { return }
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if ($root -ine 'D:\CastLink\Source' -and !$root.StartsWith('D:\CastLink\Work\', [StringComparison]::OrdinalIgnoreCase)) { throw 'CastLink build source must be under D:\CastLink\Source or Work' }
$out = [IO.Path]::GetFullPath($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath))
if (!$out.StartsWith('D:\CastLink\', [StringComparison]::OrdinalIgnoreCase) -or $out.StartsWith('D:\CastLink\History\', [StringComparison]::OrdinalIgnoreCase)) { throw 'CastLink build output must be under D:\CastLink, outside History' }
if ((Get-PSDrive C).Free -lt 20GB -or (Get-PSDrive D).Free -lt 100GB) { throw 'Insufficient build disk space' }
$env:TEMP = $env:TMP = 'D:\CastLink\Temp'
New-Item -ItemType Directory -Path $env:TEMP -Force | Out-Null
