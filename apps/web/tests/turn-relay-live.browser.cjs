// Manual loopback proof. A real LiveKit endpoint with built-in TURN must be set up first.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const http = require("node:http");
const { createRequire } = require("node:module");
const { randomUUID } = require("node:crypto");
const localRequire = createRequire(require.resolve("../package.json"));
const { AccessToken } = localRequire("livekit-server-sdk");
const { chromium } = require(process.env.CASTLINK_QA_PLAYWRIGHT || "playwright");
const sdk = readFileSync(localRequire.resolve("livekit-client"), "utf8");
const fixture = JSON.parse(readFileSync(process.env.CASTLINK_TURN_QA_FIXTURE, "utf8"));
const { inspectTurn } = require("../../../scripts/turn-health.cjs");
const endpoint = new URL(fixture.url);
assert.equal(endpoint.hostname, "127.0.0.1");
assert.equal(endpoint.protocol, "ws:");
const turnHost = fixture.turnHost || endpoint.hostname;
const transport = fixture.transport || "udp";
assert.ok(["udp", "tls443"].includes(transport));

async function main() {
  const probe = await inspectTurn({
    CASTLINK_GUEST_RELAY_ENABLED: "1", CASTLINK_TURN_TRANSPORT: transport,
    CASTLINK_TURN_ENDPOINT_HOST: turnHost, CASTLINK_TURN_LOCAL_HOST: fixture.turnLocalHost || turnHost,
    CASTLINK_TURN_UDP_PORT: String(fixture.turnPort), CASTLINK_TURN_TLS_PORT: String(fixture.turnPort),
    CASTLINK_TURN_HEALTH_CA_FILE: fixture.caFile,
  });
  assert.equal(probe.status, "transport-ok");
  assert.equal(probe.relaySession, "not-tested");

  const server = http.createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end("<!doctype html><body></body>");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CASTLINK_QA_CHROMIUM || "/usr/bin/chromium", headless: true,
      args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required", "--disable-background-timer-throttling", "--allow-loopback-in-peer-connection",
        ...(fixture.turnLocalHost && transport === "tls443" ? [`--host-resolver-rules=MAP ${turnHost} ${fixture.turnLocalHost}`] : []),
        ...(fixture.tlsSpki && transport === "tls443" ? [`--ignore-certificate-errors-spki-list=${fixture.tlsSpki}`] : []),
      ] });
    const publisher = await browser.newPage(), receiver = await browser.newPage();
    const traceIce = () => {
      window.turnQaIce = [];
      const Native = window.RTCPeerConnection;
      window.RTCPeerConnection = new Proxy(Native, { construct(target, args) {
        const peer = Reflect.construct(target, args);
        window.turnQaIce.push({
          policy: args[0]?.iceTransportPolicy,
          servers: args[0]?.iceServers?.map(server => ({
            urls: server.urls, usernamePresent: Boolean(server.username), credentialPresent: Boolean(server.credential),
          })) || [],
        });
        peer.addEventListener("icecandidateerror", event => window.turnQaIce.push({ errorCode: event.errorCode }));
        peer.addEventListener("icecandidate", event => window.turnQaIce.push({
          candidate: event.candidate?.type || null, protocol: event.candidate?.protocol || null,
        }));
        return peer;
      } });
    };
    await publisher.addInitScript(traceIce);
    await receiver.addInitScript(traceIce);
    for (const page of [publisher, receiver]) {
      await page.goto("http://127.0.0.1:" + server.address().port);
      await page.addScriptTag({ content: sdk });
    }
    const roomName = "turn-phase2-" + randomUUID();
    async function token(identity, canPublish) {
      const jwt = new AccessToken(fixture.apiKey, fixture.apiSecret, { identity, ttl: "2m" });
      jwt.addGrant({ room: roomName, roomJoin: true, canPublish, canSubscribe: !canPublish, canPublishData: false });
      return jwt.toJwt();
    }
    await publisher.evaluate(async ({ url, token }) => {
      const room = new LivekitClient.Room({ singlePeerConnection: false });
      await room.connect(url, token, { autoSubscribe: false });
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext("2d");
      let frame = 0;
      setInterval(() => {
        ctx.fillStyle = "#224488"; ctx.fillRect(0, 0, 640, 360);
        ctx.fillStyle = "#ffff44"; ctx.fillRect((frame++ * 5) % 550, 20, 50, 120);
      }, 34);
      const audio = new AudioContext();
      const sound = audio.createOscillator();
      const stream = audio.createMediaStreamDestination();
      sound.frequency.value = 440;
      sound.connect(stream);
      await audio.resume();
      sound.start();
      await room.localParticipant.publishTrack(canvas.captureStream(30).getVideoTracks()[0], { source: "camera", simulcast: false });
      await room.localParticipant.publishTrack(stream.stream.getAudioTracks()[0], { source: "microphone", dtx: false });
      window.turnQaRoom = room;
    }, { url: fixture.url, token: await token("publisher", true) }).catch(async error => {
      console.error(JSON.stringify({ role: "publisher", signaling: await publisher.evaluate(() => window.turnQaIce) }));
      throw error;
    });

    await receiver.evaluate(async ({ url, token }) => {
      const room = new LivekitClient.Room({ singlePeerConnection: false });
      window.turnQaRoom = room;
      window.turnQaTracks = [];
      room.on(LivekitClient.RoomEvent.TrackSubscribed, track => {
        window.turnQaTracks.push(track);
        document.body.append(track.attach());
      });
      await room.connect(url, token, { autoSubscribe: true, rtcConfig: { iceTransportPolicy: "relay" } });
    }, { url: fixture.url, token: await token("receiver", false) }).catch(async error => {
      console.error(JSON.stringify({ role: "receiver", signaling: await receiver.evaluate(() => window.turnQaIce) }));
      throw error;
    });
    await receiver.waitForFunction(() => document.querySelector("video")?.getVideoPlaybackQuality().totalVideoFrames > 5 &&
      document.querySelector("audio")?.readyState >= 2, undefined, { timeout: 15000 });
    const evidence = await receiver.evaluate(async () => {
      const audio = new AudioContext();
      await audio.resume();
      const analyser = audio.createAnalyser();
      analyser.fftSize = 2048;
      audio.createMediaStreamSource(document.querySelector("audio").srcObject).connect(analyser);
      await new Promise(resolve => setTimeout(resolve, 160));
      const bins = new Float32Array(analyser.frequencyBinCount);
      analyser.getFloatFrequencyData(bins);
      const peak = bins.reduce((best, level, index) => level > bins[best] ? index : best, 0);
      const video = document.querySelector("video");
      const selected = [];
      for (const track of window.turnQaTracks) {
        const report = await track.getRTCStatsReport();
        for (const transport of report.values()) {
          if (transport.type !== "transport") continue;
          const pair = report.get(transport.selectedCandidatePairId);
          const candidate = pair && report.get(pair.localCandidateId);
          if (candidate) selected.push({ type: candidate.candidateType, protocol: candidate.protocol, relayProtocol: candidate.relayProtocol });
        }
      }
      const sample = { frames: video.getVideoPlaybackQuality().totalVideoFrames, width: video.videoWidth, height: video.videoHeight,
        frequency: peak * audio.sampleRate / analyser.fftSize, level: bins[peak], selected };
      await audio.close();
      return sample;
    });
    assert.ok(evidence.frames > 5);
    assert.ok(Math.abs(evidence.frequency - 440) < 40 && evidence.level > -50);
    assert.ok(evidence.selected.length && evidence.selected.every(candidate => candidate.type === "relay"));
    assert.ok(evidence.selected.every(candidate => candidate.relayProtocol === (transport === "udp" ? "udp" : "tls")));
    console.log(JSON.stringify({ probe, signaling: await receiver.evaluate(() => window.turnQaIce), media: evidence }));
  } finally {
    await browser?.close();
    server.close();
  }
}
main().catch(error => { console.error(String(error)); process.exitCode = 1; });
