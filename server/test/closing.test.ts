// Closing time (business hours, SDK 0.24.0): with a fake clock and fake hours, on the files
// source and a fake box.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { VenueOpenState } from "@bargames/sdk";
import { makeBarGames } from "../src/bargames.js";
import { FakeAudio, makeMp3, startApp, type TestApp } from "./fakes.js";

const MIN = 60_000;

describe("closing time", () => {
  let t: TestApp;
  let fake: FakeAudio;
  let clock = Date.parse("2026-11-28T20:00:00Z");
  /** The venue's openings: [from, to) in ms. known: false = the box doesn't know. */
  let hours: { known: boolean; open: [number, number][] } = { known: true, open: [] };
  const venueOpen = async (at: number): Promise<VenueOpenState> => {
    if (!hours.known) return { known: false, open: false, why: "not-set" };
    const o = hours.open.find(([a, b]) => at >= a && at < b);
    return o ? { known: true, open: true, closesAt: new Date(o[1]).toISOString() } : { known: true, open: false };
  };
  type Host = { held: string | null; problem: string; rules: { requestsOpen: boolean } };
  const host = async () => (await (await t.get("/api/admin/host", t.token)).json()) as Host;
  let n = 0;
  async function playOne() {
    const body = makeMp3({ title: `Late Song ${++n}`, artist: "Band" }, 200);
    const up = await fetch(t.url + "/api/admin/library", { method: "POST", headers: { authorization: `Bearer ${t.token}`, "content-type": "application/octet-stream", "x-filename": `late${n}.mp3` }, body });
    const tr = ((await up.json()) as { track: { id: string } }).track;
    const r = await t.send("POST", "/api/request", { sourceId: `file:${tr.id}` });
    assert.equal(r.status, 200, await r.clone().text());
    await t.music.player.tick();
    await t.music.player.tick();
    assert.equal(fake.sessions.at(-1)!.state, "playing");
  }

  before(async () => {
    const bg = makeBarGames({ defaultName: "Music", coreUrl: "http://127.0.0.1:1", token: "box-token" });
    let url = "";
    fake = new FakeAudio(() => url, "box-token");
    t = await startApp({ bg, audio: fake.api(), now: () => clock, venueOpen });
    url = t.url;
    await t.call("PUT", "/settings", { source: "files" });
    await t.call("PUT", "/rules", { approval: "auto", perGuestCount: 0, maxPendingPerGuest: 0, noRepeatMinutes: 0 });
  });
  after(() => t.stop());

  test("off by default: closing changes nothing", async () => {
    hours = { known: true, open: [[clock - 60 * MIN, clock + MIN]] };
    await t.music.closing.check();
    clock += 30 * MIN;
    await t.music.closing.check();
    assert.equal(t.music.store.rules.requestsOpen, true);
    assert.equal((await host()).held, null);
  });

  test("closing + N: the music stops once, requests go off, staff can carry on", async () => {
    await t.call("PUT", "/settings", { closing: { enabled: true, afterMinutes: 10 } });
    const closeAt = clock + 2 * MIN;
    hours = { known: true, open: [[clock - 60 * MIN, closeAt]] };
    await playOne();
    await t.music.closing.check();
    clock = closeAt + 5 * MIN; // closed, but not yet closing + 10
    await t.music.closing.check();
    assert.equal(fake.sessions.at(-1)!.state, "playing");
    clock = closeAt + 10 * MIN + 1000;
    await t.music.closing.check();
    assert.equal(fake.sessions.at(-1)!.state, "paused", "the song was paused");
    let h = await host();
    assert.equal(h.held, "closing");
    assert.match(h.problem, /Closing time/);
    assert.equal(h.rules.requestsOpen, false);
    const blocked = await t.send("POST", "/api/request", { sourceId: "file:x" });
    assert.notEqual(blocked.status, 200);

    // Staff carry on: the song plays on, and closing time leaves it alone tonight.
    await t.call("POST", "/player/resume");
    assert.equal(fake.sessions.at(-1)!.state, "playing");
    h = await host();
    assert.equal(h.held, null);
    clock += 20 * MIN;
    await t.music.closing.check();
    assert.equal(fake.sessions.at(-1)!.state, "playing", "not stopped again");
    assert.equal((await host()).held, null);
  });

  test("opening turns requests back on when asked to", async () => {
    await t.call("PUT", "/settings", { closing: { enabled: true, afterMinutes: 0, reopen: true } });
    await t.call("PUT", "/rules", { requestsOpen: true });
    const closeAt = clock + MIN;
    const openAt = closeAt + 12 * 60 * MIN;
    hours = { known: true, open: [[clock - 60 * MIN, closeAt], [openAt, openAt + 8 * 60 * MIN]] };
    await t.music.closing.check();
    clock = closeAt + 1000;
    await t.music.closing.check();
    assert.equal(t.music.store.rules.requestsOpen, false);
    assert.equal((await host()).held, "closing");
    clock = openAt + 1000;
    await t.music.closing.check();
    assert.equal(t.music.store.rules.requestsOpen, true);
    assert.equal((await host()).held, null);
    assert.equal(t.music.store.settings.closedByHours, false);
  });

  test("hours the box doesn't know change nothing", async () => {
    await t.call("PUT", "/settings", { closing: { enabled: true, afterMinutes: 0, reopen: false } });
    hours = { known: false, open: [] };
    await t.music.closing.check();
    clock += 24 * 60 * MIN;
    await t.music.closing.check();
    assert.equal(t.music.store.rules.requestsOpen, true);
    assert.equal((await host()).held, null);
    const state = (await (await t.get("/api/admin/state", t.token)).json()) as { hours: { known: boolean; why: string } };
    assert.deepEqual([state.hours.known, state.hours.why], [false, "not-set"]);
  });

  test("the minutes are checked", async () => {
    const r = await t.send("PUT", "/api/admin/settings", { closing: { afterMinutes: 999 } }, t.token);
    assert.equal(r.status, 400);
  });
});
