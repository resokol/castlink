# Isolated smoke test against official libomt v1.0.0.19.
# Never opens a CastLink room, captures a device or changes installed software.
param(
    [Parameter(Mandatory=$true)][string]$Executable,
    [Parameter(Mandatory=$true)][string]$Runtime
)
$ErrorActionPreference='Stop'
$exe=(Resolve-Path -LiteralPath $Executable).Path
$runtime=(Resolve-Path -LiteralPath $Runtime).Path
if ($runtime.Contains('"')) { throw 'Invalid runtime path' }
$vmx=Join-Path (Split-Path $runtime) 'libvmx.dll'
if ((Get-FileHash -LiteralPath $runtime -Algorithm SHA256).Hash -ne '673B1D33222295F1C9190C54CEFC89D5E322301702532E2C8FE78A16E8AA28DA' -or
    (Get-FileHash -LiteralPath $vmx -Algorithm SHA256).Hash -ne 'EFFD2EB33A85689DA940AB6744CF8931448445144C5D7991AC50908800AF19BE') {
    throw 'This smoke test requires verified official libomt v1.0.0.19 and libvmx'
}
$dir=Join-Path ([IO.Path]::GetTempPath()) ('CastLinkOmtLoopback-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null
Copy-Item -LiteralPath $runtime,$vmx -Destination $dir
$local=Join-Path $dir 'libomt.dll'
$name='CastLinkRustOMTIsolated'+[Guid]::NewGuid().ToString('N').Substring(0,8)
# Request a unique ephemeral port in temporary settings. The Win32
# v1.0.0.19 platform override may disregard OMT_STORAGE_PATH; never edit
# the global settings file. Determine the actual listener of our own PID.
# DNS-SD is tested first, then direct loopback if discovery is unavailable.
$reserve=[Net.Sockets.TcpListener]::new([Net.IPAddress]::IPv6Any,0)
$reserve.Server.DualMode=$true
$reserve.Start()
$port=$reserve.LocalEndpoint.Port
$reserve.Stop()
[IO.File]::WriteAllText((Join-Path $dir 'settings.xml'),"<Settings><NetworkPortStart>$port</NetworkPortStart><NetworkPortEnd>$port</NetworkPortEnd></Settings>")
$code=@'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
public static class CastLinkOmtLoopback {
    const string Dll=@"__OMT_DLL__";
    [StructLayout(LayoutKind.Sequential)] struct Frame {
        public int kind; public long timestamp; public int codec,width,height,stride,flags,rateN,rateD;
        public float aspect; public int color,sampleRate,channels,samplesPerChannel;
        public IntPtr data; public int dataLength; public IntPtr compressed; public int compressedLength;
        public IntPtr metadata; public int metadataLength;
    }
    [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] static extern IntPtr omt_discovery_getaddresses(ref int count);
    [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] static extern IntPtr omt_receive_create([MarshalAs(UnmanagedType.LPStr)] string address,int frameTypes,int format,int flags);
    [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] static extern IntPtr omt_receive(IntPtr receiver,int frameTypes,int timeout);
    [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] static extern void omt_receive_destroy(IntPtr receiver);
    [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] static extern void omt_shutdown();
    public static string Run(string name,int port) {
        IntPtr recv=IntPtr.Zero;
        try {
            var watch=Stopwatch.StartNew();
            bool discovered=false;
            while(watch.Elapsed.TotalSeconds<5 && recv==IntPtr.Zero) {
                int count=0; IntPtr list=omt_discovery_getaddresses(ref count);
                if(list!=IntPtr.Zero && count>0 && count<10000) {
                    for(int i=0;i<count;i++) {
                        string title=Marshal.PtrToStringAnsi(Marshal.ReadIntPtr(list,i*IntPtr.Size));
                        if(title==name || (title!=null && title.EndsWith(" ("+name+")",StringComparison.Ordinal))) {
                            recv=omt_receive_create(title,6,0,0);discovered=recv!=IntPtr.Zero;break;
                        }
                    }
                }
                if(recv==IntPtr.Zero)Thread.Sleep(100);
            }
            if(recv==IntPtr.Zero)recv=omt_receive_create("omt://127.0.0.1:"+port,6,0,0);
            if(recv==IntPtr.Zero)throw new Exception("Isolated OMT receiver could not be created");
            watch.Restart();int frames=0,audio=0;bool tone=false,picture=false;
            double measureStart=-1;int firstFrames=0,firstAudio=0;
            long lastVideo=0,lastAudio=0,lastVideoAtStart=0,lastAudioAtStart=0;
            while(watch.Elapsed.TotalSeconds<14 && (measureStart<0 || watch.Elapsed.TotalSeconds-measureStart<5)) {
                IntPtr p=omt_receive(recv,6,200);
                if(p==IntPtr.Zero)continue;
                var f=(Frame)Marshal.PtrToStructure(p,typeof(Frame));
                if(f.kind==2 && f.data!=IntPtr.Zero && f.dataLength>0) {
                    if(f.width==1920 && f.height==1080 && f.rateN==60 && f.rateD==1) {
                        frames++;lastVideo=f.timestamp;
                        // Receiver requested UYVY, whose luma is at odd byte offsets.
                        if(f.codec==0x59565955 && f.dataLength>=2 && Marshal.ReadByte(f.data,1)>35)picture=true;
                    }
                } else if(f.kind==4 && f.data!=IntPtr.Zero && f.sampleRate==48000 && f.channels==2 &&
                          f.samplesPerChannel>0 && f.samplesPerChannel<=48000 && f.dataLength>=f.samplesPerChannel*8) {
                    audio++;lastAudio=f.timestamp;
                    if(f.codec==0x31415046) {
                        var samples=new float[Math.Min(f.samplesPerChannel,256)];
                        Marshal.Copy(f.data,samples,0,samples.Length);
                        foreach(float x in samples)if(Math.Abs(x)>0.0001f){tone=true;break;}
                    }
                }
                if(measureStart<0 && frames>=15 && audio>=10 && tone && picture) {
                    measureStart=watch.Elapsed.TotalSeconds;firstFrames=frames;firstAudio=audio;
                    lastVideoAtStart=lastVideo;lastAudioAtStart=lastAudio;
                }
            }
            if(measureStart<0)throw new Exception("No valid OMT video/audio: video="+frames+" audio="+audio+" tone="+tone+" picture="+picture);
            double elapsed=watch.Elapsed.TotalSeconds-measureStart;
            double fps=(frames-firstFrames)/elapsed;
            double audioRate=(audio-firstAudio)/elapsed;
            double timestampDelta=Math.Abs((double)lastVideo-lastAudio)/10000000.0;
            double durationDelta=Math.Abs((double)(lastVideo-lastVideoAtStart)-(lastAudio-lastAudioAtStart))/10000000.0;
            if(elapsed<5 || fps<45 || audioRate<45 || !tone || !picture || timestampDelta>0.20 || durationDelta>0.20)
                throw new Exception("Incomplete OMT stream: fps="+fps+" audioRate="+audioRate+" timestampDelta="+timestampDelta+" durationDelta="+durationDelta);
            return "OMT loopback OK: 1920x1080 60/1 measured_fps="+fps.ToString("F2",System.Globalization.CultureInfo.InvariantCulture)+
                " video="+(frames-firstFrames)+" audio="+(audio-firstAudio)+" tone="+tone+" picture="+picture+" discovery="+discovered+
                " timestamp_delta_ms="+(timestampDelta*1000).ToString("F2",System.Globalization.CultureInfo.InvariantCulture)+
                " duration_delta_ms="+(durationDelta*1000).ToString("F2",System.Globalization.CultureInfo.InvariantCulture);
        } finally {
            if(recv!=IntPtr.Zero)omt_receive_destroy(recv);
            omt_shutdown();
        }
    }
}
'@
$proc=$null
$oldPath=$env:PATH
$oldStorage=$env:OMT_STORAGE_PATH
try {
    # Best-effort official storage override; Win32 v1.0.0.19 may ignore it.
    # This harness never calls the settings setters or edits system settings.
    $env:OMT_STORAGE_PATH=$dir
    $env:PATH=$dir+';'+$oldPath
    Add-Type -TypeDefinition ($code.Replace('__OMT_DLL__',$local))
    $psi=New-Object Diagnostics.ProcessStartInfo
    $psi.FileName=$exe
    $psi.Arguments='--synthetic-omt-probe '+$name+' 1920 1080 60 25 "'+$local+'" 100'
    $psi.WorkingDirectory=$dir
    $psi.UseShellExecute=$false
    $psi.CreateNoWindow=$true
    $psi.RedirectStandardOutput=$true
    $psi.RedirectStandardError=$true
    $proc=New-Object Diagnostics.Process
    $proc.StartInfo=$psi
    if (-not $proc.Start()) { throw 'OMT test sender failed to start' }
    $stdout=$proc.StandardOutput.ReadToEndAsync()
    $stderr=$proc.StandardError.ReadToEndAsync()
    # Some Win32 libomt builds use their default port despite the storage
    # override. Determine the actual listener of this test process only.
    $actualPort=$null
    for ($i=0; $i -lt 30 -and -not $actualPort; $i++) {
        if ($proc.HasExited) { $stderr.Result; throw 'OMT sender exited before listening' }
        $listeners=@(Get-NetTCPConnection -OwningProcess $proc.Id -State Listen -ErrorAction SilentlyContinue)
        if ($listeners.Count -eq 1) { $actualPort=$listeners[0].LocalPort }
        elseif ($listeners | Where-Object LocalPort -eq $port) { $actualPort=$port }
        if (-not $actualPort) { Start-Sleep -Milliseconds 100 }
    }
    if (-not $actualPort) { throw 'Cannot identify the isolated sender listener' }
    "OMT isolated sender TCP port=$actualPort"
    [CastLinkOmtLoopback]::Run($name,$actualPort)
    if (-not $proc.WaitForExit(30000)) { throw 'OMT sender did not stop' }
    $proc.WaitForExit()
    $stdout.Result
    if ($proc.ExitCode -ne 0) { $stderr.Result; throw 'OMT sender failed' }
} finally {
    if ($null -ne $proc) {
        if (-not $proc.HasExited) { $proc.Kill(); $proc.WaitForExit() }
        if ($null -ne $stderr -and $proc.ExitCode -ne 0) { $stderr.Result }
        $proc.Dispose()
    }
    $env:PATH=$oldPath
    $env:OMT_STORAGE_PATH=$oldStorage
    # The receiver DLL may remain mapped in this PowerShell process.
    # Return the unique directory for cleanup once the process exits.
    "OMT_TEST_DIRECTORY=$dir"
}
