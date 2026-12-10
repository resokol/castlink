#!/usr/bin/env python3
"""Explicit opt-in integration test: temporary loopback LiveKit, synthetic media.
Never connects to an existing CastLink server. Requires a local livekit-server binary.
"""
import argparse
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
import socket
import socketserver
import select
import threading
import subprocess
import tempfile
import time


def b64(value):
    return base64.urlsafe_b64encode(value).decode().rstrip("=")


def token(key, secret, identity, publish):
    now = int(time.time())
    fields = {
        "iss": key, "sub": identity, "name": "Fixture caster" if publish else "Fixture receiver", "nbf": now - 5, "exp": now + 300,
        "video": {
            "roomJoin": True, "room": "rust-local-test",
            "canPublish": publish, "canSubscribe": not publish, "canPublishData": False,
        },
    }
    if publish:
        fields["metadata"] = json.dumps({"admissionId": "test-admission", "admissionGeneration": 1})
    body = ".".join(b64(json.dumps(part, separators=(",", ":")).encode()) for part in (
        {"alg": "HS256", "typ": "JWT"}, fields,
    ))
    return body + "." + b64(hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest())


class SignalProxy(socketserver.ThreadingTCPServer):
    """Loopback-only relay for the receiver's WebSocket. RTP remains direct."""
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, blocked):
        self.blocked = blocked
        super().__init__(("127.0.0.1", 0), SignalProxyHandler)


class SignalProxyHandler(socketserver.BaseRequestHandler):
    def handle(self):
        if self.server.blocked.exists():
            return
        with socket.create_connection(("127.0.0.1", 17880), timeout=2) as upstream:
            self.request.settimeout(2)
            while not self.server.blocked.exists():
                readable, _, _ = select.select([self.request, upstream], [], [], 0.05)
                for src in readable:
                    try:
                        data = src.recv(65536)
                        if not data:
                            return
                        dst = upstream if src is self.request else self.request
                        dst.sendall(data)
                    except OSError:
                        return


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("server", type=Path, help="Path to the test LiveKit server executable")
    outputs=parser.add_mutually_exclusive_group()
    outputs.add_argument("--ndi-fixture", action="store_true", help="Route decoded frames into the native test ABI (Linux)")
    outputs.add_argument("--omt-fixture", action="store_true", help="Route decoded frames into the native OMT C ABI fixture (Linux)")
    outputs.add_argument("--srt", action="store_true", help="Route decoded frames to an isolated real encrypted SRT receiver")
    parser.add_argument("--signal-outages", action="store_true", help="Interrupt only the receiver loopback signaling relay; no production routes")
    args = parser.parse_args()
    if args.signal_outages and (args.ndi_fixture or args.omt_fixture or args.srt):
        parser.error("--signal-outages must run independently of sink fixtures")
    server = args.server.resolve(strict=True)
    features = "livekit-receiver" + (",ndi-output" if args.ndi_fixture else ",srt-output" if args.srt else ",omt-output" if args.omt_fixture else "")
    # Compile before starting short-lived tokens or an SRT listener.
    subprocess.run(["cargo","test","--locked","--features",features,"--no-run"],
        cwd=Path(__file__).resolve().parents[1],check=True,timeout=600)
    key, secret = "castlink-rust-local-test", secrets.token_hex(32)
    # Refuse to run against an existing process.
    for port, kind in [(17880, socket.SOCK_STREAM), (17881, socket.SOCK_STREAM), (17882, socket.SOCK_DGRAM)]:
        with socket.socket(socket.AF_INET, kind) as sock:
            sock.bind(("127.0.0.1", port))
    with tempfile.TemporaryDirectory(prefix="castlink-rust-lk-") as directory:
        config = Path(directory) / "livekit.yaml"
        config.write_text(
            "port: 17880\nbind_addresses: [127.0.0.1]\n"
            "rtc:\n  tcp_port: 17881\n  udp_port: 17882\n  use_external_ip: false\n"
            f"keys:\n  {key}: {secret}\n"
        )
        config.chmod(0o600)
        with (Path(directory) / "server.log").open("w+") as log:
            process = subprocess.Popen(
                [str(server), "--config", str(config), "--node-ip", "127.0.0.1"],
                stdout=log, stderr=subprocess.STDOUT,
            )
            srt_receiver = None
            proxy = None
            try:
                for _ in range(100):
                    if process.poll() is not None:
                        raise RuntimeError("Local LiveKit failed to start")
                    try:
                        with socket.create_connection(("127.0.0.1", 17880), timeout=0.1):
                            break
                    except OSError:
                        time.sleep(0.1)
                else:
                    raise RuntimeError("Local LiveKit startup timed out")
                env = dict(os.environ,
                           CASTLINK_LOCAL_PUBLISHER_TOKEN=token(key, secret, "rust-test-publisher", True),
                           CASTLINK_LOCAL_RECEIVER_TOKEN=token(key, secret, "rust-test-receiver", False))
                # SDK websocket transport consults HTTP_PROXY directly, not NO_PROXY.
                # This subprocess only uses the loopback fixture and cached Cargo dependencies.
                env.update(HTTP_PROXY="", http_proxy="", NO_PROXY="127.0.0.1", no_proxy="127.0.0.1",
                           CARGO_NET_OFFLINE="true")
                if args.signal_outages:
                    blocked = Path(directory) / "signal-blocked"
                    proxy = SignalProxy(blocked)
                    threading.Thread(target=proxy.serve_forever, daemon=True).start()
                    env.update(CASTLINK_LOCAL_RECEIVER_ENDPOINT=f"ws://127.0.0.1:{proxy.server_address[1]}",
                               CASTLINK_LOCAL_SIGNAL_BLOCK_FILE=str(blocked))
                if args.ndi_fixture:
                    library = Path(directory) / "libndi.so.6"
                    ndi_log = Path(directory) / "ndi-calls.log"
                    source = Path(__file__).resolve().parents[1] / "tests" / "ndi_fixture.c"
                    subprocess.run(["cc", "-shared", "-fPIC", "-O2", str(source), "-o", str(library)], check=True)
                    env.update(CASTLINK_LOCAL_NDI_FIXTURE=str(library), CASTLINK_NDI_FIXTURE_LOG=str(ndi_log))
                if args.omt_fixture:
                    library = Path(directory) / "libomt.so"
                    omt_log = Path(directory) / "omt-calls.log"
                    source = Path(__file__).resolve().parents[1] / "tests" / "omt_fixture.c"
                    subprocess.run(["cc","-shared","-fPIC","-O2",str(source),"-o",str(library)],check=True)
                    env.update(CASTLINK_LOCAL_OMT_FIXTURE=str(library),CASTLINK_OMT_FIXTURE_LOG=str(omt_log))
                if args.srt:
                    import shutil
                    ffmpeg = os.environ.get("CASTLINK_TEST_FFMPEG") or shutil.which("ffmpeg")
                    ffprobe = os.environ.get("CASTLINK_TEST_FFPROBE") or shutil.which("ffprobe")
                    if not ffmpeg or not ffprobe:
                        raise RuntimeError("FFmpeg and FFprobe required")
                    with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as sock:
                        sock.bind(("127.0.0.1",0))
                        port = sock.getsockname()[1]
                    recording=Path(directory)/"livekit-srt.ts"
                    url=f"srt://127.0.0.1:{port}?mode=listener&listen_timeout=12000000&latency=120000&timeout=12000000"
                    srt_receiver=subprocess.Popen([ffmpeg,"-hide_banner","-loglevel","error","-nostdin","-y",
                        "-passphrase","fixture&only@secret","-pbkeylen","16","-analyzeduration","500000","-probesize","32768",
                        "-i",url,"-map","0:v:0","-map","0:a:0","-t","4","-c","copy",str(recording)],
                        stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL)
                    env.update(CASTLINK_LOCAL_SRT_PORT=str(port),CASTLINK_TEST_FFMPEG=ffmpeg)
                subprocess.run(
                    ["cargo", "test", "--locked", "--features", features,
                     "local_livekit_camera_audio_and_unassignment", "--", "--ignored", "--nocapture"],
                    cwd=Path(__file__).resolve().parents[1], env=env, check=True, timeout=600,
                )
                if args.ndi_fixture:
                    lines = ndi_log.read_text().splitlines()
                    video = [line for line in lines if line.startswith("video LocalLiveKit 640 360 30323449 60 1")]
                    assert any(int(line.split()[-3]) > 140 for line in video), "No decoded media entered native video ABI"
                    audio = [line for line in lines if line.startswith("audio LocalLiveKit 48000 2 800")]
                    assert any(line.endswith(" 1") for line in audio), "No non-silent decoded media entered native audio ABI"
                    assert lines[-2:] == ["stop LocalLiveKit", "destroy"]
                    print(f"Native ABI verified: {len(video)} video calls, {len(audio)} audio calls")
                if args.omt_fixture:
                    lines=omt_log.read_text().splitlines()
                    video=[line for line in lines if line.startswith("video LocalLiveKitOMT 640 360 640 3231564e 60 1")]
                    audio=[line for line in lines if line.startswith("audio LocalLiveKitOMT 48000 2 800 31415046")]
                    assert any(int(line.split()[-4])>140 for line in video),"No decoded video entered OMT NV12 ABI"
                    assert any(line.split()[-2]=="1" for line in audio),"No non-silent decoded audio entered OMT planar ABI"
                    assert lines[-1]=="stop LocalLiveKitOMT" and "shutdown" not in lines
                    print(f"OMT native ABI verified: {len(video)} video calls, {len(audio)} audio calls")
                if args.srt:
                    if srt_receiver.wait(timeout=15)!=0:
                        raise RuntimeError("SRT receiver failed")
                    info=json.loads(subprocess.check_output([ffprobe,"-v","error","-show_entries",
                        "stream=codec_name,width,height,r_frame_rate,sample_rate,channels","-of","json",str(recording)]))
                    v=next(s for s in info["streams"] if s["codec_name"]=="h264")
                    a=next(s for s in info["streams"] if s["codec_name"]=="aac")
                    assert (v["width"],v["height"],v["r_frame_rate"])==(640,360,"30/1")
                    assert (a["sample_rate"],a["channels"])==("48000",2)
                    pcm=subprocess.check_output([ffmpeg,"-v","error","-i",str(recording),"-map","0:a:0","-f","s16le","pipe:1"])
                    import struct
                    assert any(abs(s[0])>100 for s in struct.iter_unpack("<h",pcm))
                    pixels=subprocess.check_output([ffmpeg,"-v","error","-i",str(recording),"-map","0:v:0",
                        "-vf","scale=2:2,format=gray","-f","rawvideo","pipe:1"])
                    assert max(pixels,default=0)>100,"no decoded caster image in SRT"
                    print("Real LiveKit → Rust → encrypted SRT: H.264 640x360 30 FPS, AAC stereo 48 kHz, decoded non-black video and non-silent audio")
            finally:
                if proxy is not None:
                    proxy.shutdown()
                    proxy.server_close()
                if srt_receiver is not None and srt_receiver.poll() is None:
                    srt_receiver.kill()
                    srt_receiver.wait()
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


if __name__ == "__main__":
    main()
