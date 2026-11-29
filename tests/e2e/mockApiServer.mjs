/**
 * Mock backend for the player end-to-end test.
 *
 *  GET /api/songs/:id   -> { data: [song] } after a configurable delay
 *  POST /__control      -> { delay, fail } adjusts the next responses
 *  GET  /__reset        -> clears delay/failure flags and the request log
 *  GET  /__requests     -> list of requested song ids (in order)
 *  /audio/:id.wav       -> a 10s silent WAV, with Range support
 *  *                    -> 200 {} so the user API calls stay quiet
 */
import { createServer } from "node:http";

const PORT = 5299;
const BASE = `http://127.0.0.1:${PORT}`;

const state = { delay: 0, fail: false, requests: [] };

const createWav = (seconds = 10, rate = 8000) => {
  const samples = seconds * rate;
  const buffer = Buffer.alloc(44 + samples);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + samples, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate, 28); // byte rate
  buffer.writeUInt16LE(1, 32);
  buffer.writeUInt16LE(8, 34); // 8-bit samples
  buffer.write("data", 36);
  buffer.writeUInt32LE(samples, 40);
  buffer.fill(128, 44); // silence
  return buffer;
};

const WAV = createWav();

const songs = {
  "song-1": {
    id: "song-1",
    name: "Online One",
    primaryArtists: "Artist A",
    duration: 10,
    downloadUrl: [{ url: `${BASE}/audio/song-1.wav` }],
    image: [{ url: `${BASE}/cover/1.jpg` }],
  },
  "song-2": {
    id: "song-2",
    name: "Online Two",
    primaryArtists: "Artist B",
    duration: 10,
    downloadUrl: [{ url: `${BASE}/audio/song-2.wav` }],
    image: [{ url: `${BASE}/cover/2.jpg` }],
  },
};

const json = (res, status, body) => {
  res.writeHead(status, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
  });
  res.end(JSON.stringify(body));
};

const readBody = (req) =>
  new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
  });

const server = createServer(async (req, res) => {
  if (req.method === "OPTIONS") return json(res, 204, {});
  const url = new URL(req.url, BASE);

  if (url.pathname === "/__control") {
    const body = await readBody(req);
    if (typeof body.delay === "number") state.delay = body.delay;
    if (typeof body.fail === "boolean") state.fail = body.fail;
    return json(res, 200, state);
  }
  if (url.pathname === "/__requests") {
    return json(res, 200, { requests: state.requests });
  }
  if (url.pathname === "/__reset") {
    state.delay = 0;
    state.fail = false;
    state.requests = [];
    return json(res, 200, state);
  }

  const songMatch = url.pathname.match(/^\/api\/songs\/(.+)$/);
  if (songMatch) {
    const id = decodeURIComponent(songMatch[1]);
    state.requests.push(id);
    const delay = state.delay;
    const fail = state.fail;
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if (fail) return json(res, 500, { error: "boom" });
    const song = songs[id];
    return json(res, 200, { data: song ? [song] : [] });
  }

  if (url.pathname.startsWith("/audio/")) {
    const range = req.headers.range;
    if (range) {
      const [startRaw, endRaw] = range.replace("bytes=", "").split("-");
      const start = Number(startRaw) || 0;
      const end = endRaw ? Number(endRaw) : WAV.length - 1;
      res.writeHead(206, {
        "content-type": "audio/wav",
        "content-range": `bytes ${start}-${end}/${WAV.length}`,
        "content-length": end - start + 1,
        "accept-ranges": "bytes",
        "access-control-allow-origin": "*",
      });
      return res.end(WAV.subarray(start, end + 1));
    }
    res.writeHead(200, {
      "content-type": "audio/wav",
      "content-length": WAV.length,
      "accept-ranges": "bytes",
      "access-control-allow-origin": "*",
    });
    return res.end(WAV);
  }

  if (url.pathname.startsWith("/cover/")) {
    res.writeHead(200, {
      "content-type": "image/png",
      "access-control-allow-origin": "*",
    });
    // 1x1 transparent PNG
    return res.end(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
        "base64"
      )
    );
  }

  return json(res, 200, {});
});

server.listen(PORT, "127.0.0.1", () => {
  console.log("mock api listening on 5299");
});
