# Explicit isolated smoke test. Uses only the installed NDI 6 runtime.
# No CastLink installation, service, camera, microphone or server connection.
param(
    [Parameter(Mandatory=$true)][string]$Executable,
    [string]$Runtime = 'C:\Program Files\NDI\NDI 6 Runtime\v6\Processing.NDI.Lib.x64.dll'
)
$ErrorActionPreference = 'Stop'
$Executable = (Resolve-Path -LiteralPath $Executable).Path
$Runtime = (Resolve-Path -LiteralPath $Runtime).Path
if ($Runtime.Contains('"')) { throw 'Invalid runtime path' }
$SourceName = 'CastLinkRustIsolated' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$code = @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
public static class CastLinkNdiLoopback {
    const string Dll=@"__NDI_DLL__";
    [StructLayout(LayoutKind.Sequential)] struct Source { public IntPtr name,url; }
    [StructLayout(LayoutKind.Sequential)] struct FindCreate {
        [MarshalAs(UnmanagedType.I1)] public bool showLocal;
        public IntPtr groups,extraIps;
    }
    [StructLayout(LayoutKind.Sequential)] struct RecvCreate {
        public Source source; public int color,bandwidth;
        [MarshalAs(UnmanagedType.I1)] public bool allowFields;
        public IntPtr name;
    }
    [StructLayout(LayoutKind.Sequential)] struct Video {
        public int width,height,fourcc,rateN,rateD; public float aspect; public int format;
        public long timecode; public IntPtr data; public int stride; public IntPtr metadata; public long timestamp;
    }
    [StructLayout(LayoutKind.Sequential)] struct Audio {
        public int rate,channels,samples; public long timecode; public IntPtr data;
        public int stride; public IntPtr metadata; public long timestamp;
    }
    [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] [return:MarshalAs(UnmanagedType.I1)] static extern bool NDIlib_initialize();
    [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] static extern void NDIlib_destroy();
    [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] static extern IntPtr NDIlib_find_create_v2(ref FindCreate create);
    [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] static extern void NDIlib_find_destroy(IntPtr find);
    [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] [return:MarshalAs(UnmanagedType.I1)] static extern bool NDIlib_find_wait_for_sources(IntPtr find,uint timeout);
    [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] static extern IntPtr NDIlib_find_get_current_sources(IntPtr find,ref uint count);
    [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] static extern IntPtr NDIlib_recv_create_v3(ref RecvCreate create);
    [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] static extern void NDIlib_recv_destroy(IntPtr recv);
    [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] static extern int NDIlib_recv_capture_v2(IntPtr recv,ref Video video,ref Audio audio,IntPtr metadata,uint timeout);
    [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] static extern void NDIlib_recv_free_video_v2(IntPtr recv,ref Video video);
    [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] static extern void NDIlib_recv_free_audio_v2(IntPtr recv,ref Audio audio);
    public static string Run(string name) {
        if(!NDIlib_initialize())throw new Exception("NDI init failed");
        IntPtr find=IntPtr.Zero,recv=IntPtr.Zero;
        try {
            var fc=new FindCreate{showLocal=true};
            find=NDIlib_find_create_v2(ref fc);
            if(find==IntPtr.Zero)throw new Exception("Find failed");
            var watch=Stopwatch.StartNew();
            while(watch.Elapsed.TotalSeconds<8 && recv==IntPtr.Zero) {
                NDIlib_find_wait_for_sources(find,250);
                uint count=0;IntPtr list=NDIlib_find_get_current_sources(find,ref count);
                for(int i=0;i<count && list!=IntPtr.Zero;i++) {
                    var source=(Source)Marshal.PtrToStructure(IntPtr.Add(list,i*Marshal.SizeOf(typeof(Source))),typeof(Source));
                    string title=Marshal.PtrToStringAnsi(source.name);
                    if(title==name || (title!=null && title.EndsWith(" ("+name+")",StringComparison.Ordinal))) {
                        var rc=new RecvCreate{source=source,color=100,bandwidth=100,allowFields=false};
                        recv=NDIlib_recv_create_v3(ref rc);break;
                    }
                }
            }
            if(recv==IntPtr.Zero)throw new Exception("Isolated source not discovered");
            watch.Restart();int frames=0,audioPackets=0;bool tone=false;
            int width=0,height=0,rateN=0,rateD=0;
            double measureStart=-1; int startFrames=0,startAudio=0;
            while(watch.Elapsed.TotalSeconds<12 && (measureStart<0 || watch.Elapsed.TotalSeconds-measureStart<5)) {
                var v=new Video();var a=new Audio();
                int type=NDIlib_recv_capture_v2(recv,ref v,ref a,IntPtr.Zero,300);
                if(type==1) {
                    try {
                        if(v.data!=IntPtr.Zero) {
                            width=v.width;height=v.height;rateN=v.rateN;rateD=v.rateD;
                            if(width==1920&&height==1080&&rateN==60&&rateD==1)frames++;
                        }
                    } finally { NDIlib_recv_free_video_v2(recv,ref v); }
                } else if(type==2) {
                    try {
                        if(a.data!=IntPtr.Zero&&a.rate==48000&&a.channels==2&&a.samples>0&&a.samples<=48000) {
                            audioPackets++;
                            var samples=new float[Math.Min(a.samples,256)];
                            Marshal.Copy(a.data,samples,0,samples.Length);
                            foreach(float s in samples)if(Math.Abs(s)>0.00001f){tone=true;break;}
                        }
                    } finally { NDIlib_recv_free_audio_v2(recv,ref a); }
                }
                if(measureStart<0 && frames>=15 && audioPackets>=10 && tone) {
                    measureStart=watch.Elapsed.TotalSeconds;startFrames=frames;startAudio=audioPackets;
                }
            }
            double elapsed=watch.Elapsed.TotalSeconds-measureStart;
            double fps=(frames-startFrames)/elapsed;
            if(measureStart<0||elapsed<5||fps<45||audioPackets-startAudio<100||!tone)
                throw new Exception("Incomplete media: frames="+frames+" audio="+audioPackets+" tone="+tone+" fps="+fps);
            return "NDI loopback OK: "+width+"x"+height+" "+rateN+"/"+rateD+" measured_fps="+fps.ToString("F2",System.Globalization.CultureInfo.InvariantCulture)+" video="+(frames-startFrames)+" audio="+(audioPackets-startAudio)+" tone="+tone;
        } finally {
            if(recv!=IntPtr.Zero)NDIlib_recv_destroy(recv);
            if(find!=IntPtr.Zero)NDIlib_find_destroy(find);
            NDIlib_destroy();
        }
    }
}
'@
Add-Type -TypeDefinition ($code.Replace('__NDI_DLL__',$Runtime))
# Use a direct Process object so Windows PowerShell does not lose ExitCode
# after Start-Process returns a process with redirected streams.
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $Executable
$psi.Arguments = '--synthetic-ndi-probe ' + $SourceName + ' 1920 1080 60 25 "' + $Runtime + '"'
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$proc = New-Object System.Diagnostics.Process
$proc.StartInfo = $psi
if (-not $proc.Start()) { throw 'Sender did not start' }
$stdout = $proc.StandardOutput.ReadToEndAsync()
$stderr = $proc.StandardError.ReadToEndAsync()
try {
    [CastLinkNdiLoopback]::Run($SourceName)
    if (-not $proc.WaitForExit(30000)) { throw 'Sender did not stop' }
    $proc.WaitForExit()
    $stdout.Result
    if ($proc.ExitCode -ne 0) { $stderr.Result; throw "Sender failed: $($proc.ExitCode)" }
} finally {
    if (-not $proc.HasExited) { $proc.Kill(); $proc.WaitForExit() }
    $proc.Dispose()
}
