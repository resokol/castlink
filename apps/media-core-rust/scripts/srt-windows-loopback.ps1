# Isolated Windows test of the Rust SRT worker using already-installed FFmpeg.
# Does not start CastLink or connect to any non-loopback address.
param(
    [Parameter(Mandatory=$true)][string]$Executable,
    [Parameter(Mandatory=$true)][string]$FFmpeg,
    [Parameter(Mandatory=$true)][string]$FFprobe
)
$ErrorActionPreference='Stop'
$exe=(Resolve-Path -LiteralPath $Executable).Path
$ffmpeg=(Resolve-Path -LiteralPath $FFmpeg).Path
$ffprobe=(Resolve-Path -LiteralPath $FFprobe).Path
$dir=Join-Path ([IO.Path]::GetTempPath()) ('CastLinkSrtLoopback-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null
$recording=Join-Path $dir 'received.ts'
$audio=Join-Path $dir 'audio.raw'
$udp=[Net.Sockets.UdpClient]::new([Net.IPEndPoint]::new([Net.IPAddress]::Loopback,0))
$port=$udp.Client.LocalEndPoint.Port
$udp.Close()
$password='fixture&only@secret'
function Start-TestProcess([string]$Path,[string]$Arguments,[bool]$InputEnabled=$false) {
    $psi=New-Object Diagnostics.ProcessStartInfo
    $psi.FileName=$Path
    $psi.Arguments=$Arguments
    $psi.UseShellExecute=$false
    $psi.CreateNoWindow=$true
    $psi.RedirectStandardInput=$InputEnabled
    $psi.RedirectStandardOutput=$true
    $psi.RedirectStandardError=$true
    $p=New-Object Diagnostics.Process
    $p.StartInfo=$psi
    if (-not $p.Start()) { throw 'Test process failed to start' }
    return @{Process=$p;Out=$p.StandardOutput.ReadToEndAsync();Err=$p.StandardError.ReadToEndAsync()}
}
function Stop-TestProcess($Handle) {
    if ($null -ne $Handle) {
        if (-not $Handle.Process.HasExited) { $Handle.Process.Kill(); $Handle.Process.WaitForExit() }
        $Handle.Process.Dispose()
    }
}
$sender=$null; $receiver=$null
try {
    $sender=Start-TestProcess $exe '--synthetic-srt-probe' $true
    $input=@{seconds=12;srt=@{executable=$ffmpeg;width=1920;height=1080;fps=60;
        config=@{mode='listener';address='127.0.0.1';port=$port;latency_ms=120;
            passphrase=$password;key_length=16;bitrate_kbps=4000}}}
    $sender.Process.StandardInput.Write(($input | ConvertTo-Json -Compress -Depth 5))
    $sender.Process.StandardInput.Close()
    Start-Sleep -Milliseconds 700
    $url="srt://127.0.0.1:${port}?mode=caller&connect_timeout=8000&latency=120000&timeout=12000000"
    $recvArgs='-hide_banner -loglevel error -nostdin -y -passphrase "'+$password+'" -pbkeylen 16 -analyzeduration 500000 -probesize 32768 -i "'+$url+'" -map 0:v:0 -map 0:a:0 -t 3 -c copy "'+$recording+'"'
    $receiver=Start-TestProcess $ffmpeg $recvArgs
    if (-not $receiver.Process.WaitForExit(20000)) { throw 'SRT receiver timed out' }
    $receiver.Process.WaitForExit()
    if ($receiver.Process.ExitCode -ne 0) { $receiver.Err.Result; throw 'SRT receiver failed' }
    $info=(& $ffprobe -v error -count_frames -show_entries 'stream=codec_name,width,height,r_frame_rate,sample_rate,channels,nb_read_frames,start_time,duration' -of json $recording | Out-String) | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0) { throw 'FFprobe failed' }
    $v=$info.streams | Where-Object codec_name -eq 'h264' | Select-Object -First 1
    $a=$info.streams | Where-Object codec_name -eq 'aac' | Select-Object -First 1
    if ($null -eq $v -or $null -eq $a -or $v.width -ne 1920 -or $v.height -ne 1080 -or $v.r_frame_rate -ne '60/1' -or [int]$v.nb_read_frames -lt 172 -or $a.sample_rate -ne '48000' -or $a.channels -ne 2) { throw 'Unexpected media format or frame count' }
    & $ffmpeg -v error -y -i $recording -map '0:a:0' -f s16le $audio
    if ($LASTEXITCODE -ne 0) { throw 'Audio decode failed' }
    $bytes=[IO.File]::ReadAllBytes($audio); $tone=$false
    for ($i=0; $i+1 -lt $bytes.Length; $i+=2) { if ([Math]::Abs([int][BitConverter]::ToInt16($bytes,$i)) -gt 100) { $tone=$true; break } }
    if (-not $tone) { throw 'Decoded AAC is silent' }
    $culture=[Globalization.CultureInfo]::InvariantCulture
    $startDelta=[Math]::Abs([double]::Parse($v.start_time,$culture)-[double]::Parse($a.start_time,$culture))
    $durationDelta=[Math]::Abs([double]::Parse($v.duration,$culture)-[double]::Parse($a.duration,$culture))
    if ($startDelta -gt 0.15 -or $durationDelta -gt 0.20) { throw 'Audio/video packet timeline differs unexpectedly' }
    "SRT Windows loopback OK: H.264 1920x1080 60/1 decoded_frames=$($v.nb_read_frames), AAC LC 48k stereo tone=$tone, start_delta=$startDelta sec, duration_delta=$durationDelta sec"
    if (-not $sender.Process.WaitForExit(20000)) { throw 'SRT sender timed out during stop' }
    $sender.Process.WaitForExit()
    $sender.Out.Result
    if ($sender.Process.ExitCode -ne 0) { $sender.Err.Result; throw 'Rust probe failed' }
} finally {
    Stop-TestProcess $receiver
    # Let the Rust worker stop and reap its own encoder before forced cleanup.
    if ($null -ne $sender -and -not $sender.Process.HasExited) { $null=$sender.Process.WaitForExit(18000) }
    Stop-TestProcess $sender
    foreach ($f in @($recording,$audio)) { Remove-Item -LiteralPath $f -ErrorAction SilentlyContinue }
    if (-not (Get-ChildItem -LiteralPath $dir -Force)) { Remove-Item -LiteralPath $dir }
}
