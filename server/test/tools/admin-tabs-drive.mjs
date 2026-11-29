// Admin tabs under path routing (`mock-box --base /music`): switching a tab keeps the admin's
// address (not the guest page's), and a reload stays on that tab. Headless Edge over the
// DevTools protocol; it closes Edge itself. Start the mock box and the app first (CLAUDE.md).
//   GW=http://localhost:<P> DEBUG_PORT=<free> node server/test/tools/admin-tabs-drive.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const GW = process.env.GW ?? "http://localhost:7781";
const DEBUG = Number(process.env.DEBUG_PORT ?? 9433);
const EDGE = process.env.EDGE ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let ok = true;
const expect = (what, cond, extra = "") => {
  console.log(cond ? "  ok  " : "  FAIL", what, cond ? "" : extra);
  ok &&= !!cond;
};

const profile = mkdtempSync(path.join(tmpdir(), "music-tabs-"));
const edge = spawn(EDGE, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${DEBUG}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
let wsUrl = "";
for (let i = 0; i < 40 && !wsUrl; i++) {
  await wait(250);
  wsUrl = await fetch(`http://127.0.0.1:${DEBUG}/json/version`).then((r) => r.json()).then((v) => v.webSocketDebuggerUrl).catch(() => "");
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0;
let session = "";
const pending = new Map();
ws.addEventListener("message", (m) => {
  const msg = JSON.parse(String(m.data));
  if (msg.id && pending.has(msg.id)) (pending.get(msg.id)(msg), pending.delete(msg.id));
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
    ws.send(JSON.stringify({ id: n, method, params, ...(session ? { sessionId: session } : {}) }));
  });
const { targetId } = await send("Target.createTarget", { url: "about:blank" });
session = (await send("Target.attachToTarget", { targetId, flatten: true })).sessionId;
await send("Page.enable");
const evaluate = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
const settle = async () => {
  for (let i = 0; i < 40; i++) {
    await wait(250);
    if ((await evaluate("document.readyState")) === "complete" && (await evaluate("!!document.querySelector('#root > *')"))) break;
  }
  await wait(800);
};
const selectedTab = () => evaluate(`document.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? ""`);

try {
  // Staff sign-in through the pretend gateway, straight to the admin.
  await send("Page.navigate", { url: `${GW}/__bargames/staff?next=${encodeURIComponent("/music/admin")}` });
  await settle();
  if (!(await evaluate("location.pathname")).endsWith("/admin")) (await send("Page.navigate", { url: `${GW}/music/admin` }), await settle());
  expect(`on the admin (${await evaluate("location.pathname")})`, (await evaluate("location.pathname")) === "/music/admin");
  for (const tab of ["Rules", "Settings", "History"]) {
    await evaluate(`[...document.querySelectorAll('[role="tab"]')].find((b) => b.textContent === ${JSON.stringify(tab)}).click()`);
    await wait(300);
    const href = await evaluate("location.pathname + location.hash");
    expect(`${tab}: the address stays in the admin (${href})`, href === `/music/admin#${tab.toLowerCase()}`);
    await send("Page.reload");
    await settle();
    expect(`${tab}: a reload stays on it (${await evaluate("location.pathname")}, tab ${await selectedTab()})`, (await evaluate("location.pathname")) === "/music/admin" && (await selectedTab()) === tab);
  }
} catch (err) {
  console.log("  FAIL", err.message);
  ok = false;
} finally {
  session = "";
  await send("Browser.close").catch(() => undefined);
  ws.close();
  await wait(500);
  if (edge.exitCode === null) edge.kill();
  await wait(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* still locked */ }
}
console.log(ok ? "\nALL OK" : "\nSOMETHING FAILED");
process.exit(ok ? 0 : 1);
