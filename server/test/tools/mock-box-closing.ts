// Closing time against `npx bargames mock-box` (SDK 0.24.1+). Start the mock box and the app as
// in CLAUDE.md ("Mock box on this PC"), with ADMIN_PASSWORD=dev-password-123, then:
//   GW=http://localhost:<P> npx tsx server/test/tools/mock-box-closing.ts
// It sets the pretend venue to close in 2 minutes, plays a long song, turns closing time on
// (0 minutes after) and waits up to 4 minutes for the music to stop and requests to go off.
import { makeMp3 } from "../fakes.js";
const GW = process.env.GW ?? "http://localhost:7681";
const G = `${GW}/music`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const j = async (r: Response) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const login = await j(await fetch(G + "/api/admin/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "dev-password-123" }) }));
const H = { authorization: `Bearer ${login.token}` };
const call = async (m: string, p: string, b?: unknown) => j(await fetch(G + "/api/admin" + p, { method: m, headers: { ...H, ...(b ? { "content-type": "application/json" } : {}) }, body: b ? JSON.stringify(b) : undefined }));

console.log("hours:", JSON.stringify(await j(await fetch(`${GW}/__bargames/dev/hours?state=closes&in=2`))));
await call("PUT", "/settings", { source: "files", closing: { enabled: true, afterMinutes: 0, reopen: true } });
await call("PUT", "/rules", { approval: "auto", requestsOpen: true });
const up = await j(await fetch(G + "/api/admin/library", { method: "POST", headers: { ...H, "content-type": "application/octet-stream", "x-filename": "closing.mp3" }, body: makeMp3({ title: `Last Call ${Date.now().toString(36)}`, artist: "Mock Band" }, 600) }));
console.log(await call("POST", "/queue", { sourceId: `file:${up.track.id}` }), up.track.title);
const started = Date.now();
let stopped = false;
for (let i = 0; i < 48 && !stopped; i++) {
  await wait(5000);
  const h = await call("GET", "/host");
  const s = await call("GET", "/state");
  const line = `${Math.round((Date.now() - started) / 1000)}s | ${h.nowPlaying ? `${h.nowPlaying.title} ${h.nowPlaying.playing ? "playing" : "paused"}` : "nothing"} | requests ${h.rules.requestsOpen ? "on" : "off"} | held ${h.held} | hours ${s.hours ? (s.hours.known ? (s.hours.open ? "open" : "closed") : `unknown (${s.hours.why})`) : "-"}`;
  console.log(line);
  stopped = h.held === "closing" && !h.rules.requestsOpen && !h.nowPlaying?.playing;
}
console.log(stopped ? "ALL OK: the music stopped at closing time" : "FAILED: nothing stopped");
process.exit(stopped ? 0 : 1);
