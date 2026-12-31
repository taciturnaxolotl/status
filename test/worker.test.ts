import { afterEach, beforeEach, expect, setSystemTime, spyOn, test } from "bun:test";
import { dayGrade, uptime } from "../src/fleet";
import worker from "../src/index";
import { fakeEnv } from "./fakes";

const START = Date.UTC(2026, 11, 30, 12);
const service = (name: string) => ({ name, description: `${name} — does things <b>`, domain: `${name}.test`, health_url: `https://${name}.test/health` });
const manifest = {
	prattle: { hostname: "prattle", tailscale_host: "prattle", type: "server", services: [service("garage"), service("spindle")] },
	terebithia: { hostname: "terebithia", tailscale_host: "terebithia", type: "server", services: [service("knot"), service("pear"), service("herald"), service("l4")] },
	beef: { hostname: "beef", tailscale_host: "beef", type: "server", services: [] },
	atalanta: { hostname: "atalanta", tailscale_host: "atalanta", type: "client", services: [] },
};

let world: ReturnType<typeof fakeEnv>;
let codes: Record<string, number>;
let offline: Set<string>;
let brokenHosts: Set<string>;

beforeEach(() => {
	world = fakeEnv();
	codes = {};
	offline = new Set();
	brokenHosts = new Set();
	setSystemTime(START);
	spyOn(console, "error").mockImplementation(() => {});
	spyOn(globalThis, "fetch").mockImplementation((async (input: string) => {
		const { hostname } = new URL(input);
		if (brokenHosts.has(hostname)) throw new TypeError("connection refused");
		if (hostname === "dots.dunkirk.sh") return Response.json(manifest);
		if (hostname === "api.tailscale.com") {
			return Response.json({ devices: Object.keys(manifest).map((hostname) => ({ hostname, connectedToControl: !offline.has(hostname) })) });
		}
		return new Response("ok", { status: codes[hostname.split(".")[0]] ?? 200 });
	}) as unknown as typeof fetch);
});
afterEach(() => setSystemTime());

const tick = async (minutes = 5) => {
	await worker.scheduled({} as ScheduledController, world.env);
	setSystemTime(Date.now() + minutes * 60_000);
};
const kill = (host: "prattle" | "terebithia") => {
	offline.add(host);
	for (const s of manifest[host].services) codes[s.name] = 502;
};
const get = (path: string, init?: RequestInit) => worker.fetch(new Request(`https://infra.test${path}`, init), world.env);
const json = async (path: string) => (await get(path)).json() as Promise<any>;

test("a healthy fleet", async () => {
	await tick();
	expect(await json("/api/status/overall")).toEqual({
		ok: true, status: "up", uptime_90d: 100, services_total: 6, services_monitored: 6, machines_total: 4,
	});
	const html = await (await get("/")).text();
	expect(html).toContain("All systems operational");
	expect(html).toContain("updated 5m ago");
	expect(html).toContain("does things &lt;b&gt;");
	expect(html).not.toContain('class="incidents"');
});

test("slow and erroring checks do not count as downtime, and every surface agrees", async () => {
	codes.knot = 500;
	await tick();
	codes.knot = 502;
	await tick();
	expect((await json("/api/status/service/knot")).uptime_90d).toBe(50);
	const overall = (await json("/api/status/overall")).uptime_90d;
	expect(overall).toBe(91.66);
	expect(await (await get("/")).text()).toContain(`at ${overall}%`);
	expect(await (await get("/badge")).text()).toContain(`degraded ${overall}%`);
});

test("one service down shows how long, across down and timeout", async () => {
	await tick();
	codes.knot = 502;
	await tick();
	world.sqlite.exec("UPDATE service_latest SET status = 'timeout' WHERE service_id = 'knot'");
	await tick();
	await tick(0);
	const html = await (await get("/")).text();
	expect(html).toContain('<span class="down">knot</span>is down<span class="incident-time">for 10m</span>');
	expect(html).toContain("Some systems degraded");
});

test("a dead host is one problem, not one per service", async () => {
	codes.garage = codes.spindle = 502;
	offline.add("prattle");
	await tick();
	const html = await (await get("/")).text();
	expect(html.match(/class="incident-banner"/g)).toHaveLength(1);
	expect(html).toContain('<span class="down">prattle</span>is offline<span class="incident-time">garage, spindle</span>');
	expect((await json("/api/status")).status).toBe("down");
});

test("history reads only today until the day rolls over", async () => {
	await tick();
	world.reads.length = 0;
	const today = Math.floor(START / 86400_000);
	const windows = () => world.reads.filter((r) => r.includes("ping_daily")).map((r) => JSON.parse(r.slice(r.lastIndexOf("[")))[0]);
	await tick(24 * 60);
	expect(windows()).toEqual([today]);
	await tick();
	expect(windows()).toEqual([today, today + 1 - 89]);
});

test("old days age out and yesterday keeps its place", async () => {
	const today = Math.floor(START / 86400_000);
	const add = world.sqlite.query("INSERT INTO ping_daily VALUES ('knot', ?, ?, ?)");
	add.run(today - 90, "down", 288);
	add.run(today - 1, "down", 288);
	await tick();
	const html = await (await get("/")).text();
	expect(html).toContain("<title>Dec 29: 0.00% up</title>");
	expect((await json("/api/status/service/knot")).uptime_90d).toBe(0.34);
});

test("keeps what it last knew when the manifest and Tailscale are down", async () => {
	kill("prattle");
	await tick();
	brokenHosts = new Set(["dots.dunkirk.sh", "api.tailscale.com"]);
	await tick();
	const { machines } = await json("/api/status");
	expect(machines.map((m: any) => [m.name, m.online])).toEqual([["prattle", false], ["terebithia", true], ["beef", true], ["atalanta", true]]);
	expect((await json("/api/status/overall")).services_monitored).toBe(6);
});

test("serves the last snapshot, marked stale, when D1 is down", async () => {
	await tick(60);
	world.env.DB.prepare = () => { throw new Error("D1 is down"); };
	const res = await get("/");
	expect(res.status).toBe(200);
	expect(await res.text()).toContain('id="checked" class="stale">updated 1h ago');
});

test("a failed KV write still serves the page", async () => {
	world.env.KV.put = async () => { throw new Error("429"); };
	expect((await get("/")).status).toBe(200);
});

test("an online host whose services all fail is not responding", async () => {
	codes.garage = codes.spindle = 502;
	await tick();
	const html = await (await get("/")).text();
	expect(html).toContain('<span class="down">prattle</span>is not responding');
	expect(html).toContain("Some systems degraded");
});

test("on fire once 40% of services are down", async () => {
	codes.garage = codes.knot = 502;
	await tick();
	expect((await json("/api/status")).status).toBe("degraded");
	codes.pear = 502;
	await tick();
	expect((await json("/api/status")).status).toBe("down");
});

test("an offline host with no services is grey, not an outage", async () => {
	offline.add("beef");
	await tick();
	const html = await (await get("/")).text();
	expect(html).toContain('<span class="dot unknown" title="offline"></span>beef');
	expect(html).toContain("All systems operational");
});

test("day grades and rounding", () => {
	expect([[100, 0], [100, 1], [100, 2], [100, 10], [100, 11], [0, 0]].map((d) => dayGrade(d as [number, number]))).toEqual(["up", "up", "degraded", "degraded", "down", "none"]);
	expect(uptime([[100, 31]])).toBe(69);
	expect(uptime([[100_000, 1]])).toBe(99.99);
});

test("nothing can be written from outside", async () => {
	await tick();
	for (const method of ["POST", "PATCH", "DELETE"]) {
		expect((await get("/api/incidents", { method, body: "{}" })).status).toBe(405);
	}
	expect((await get("/api/incidents")).status).toBe(404);
});

test("badge colours cannot inject markup", async () => {
	await tick();
	const evil = encodeURIComponent('"/><script>alert(1)</script>');
	const svg = await (await get(`/badge?colorA=${evil}&colorB=${evil}&label=${evil}`)).text();
	expect(svg).not.toContain("<script");
	expect(await (await get("/badge?style=for-the-badge&colorA=363a4f&colorB=b7bdf8")).text()).toContain('fill="#363a4f"');
	expect(await (await get("/badge/knot")).text()).toContain("operational 100%");
	expect(await (await get("/badge/machine/atalanta")).text()).toContain("online");
});

test("uptime API grades hours, prunes old ones and rejects bad windows", async () => {
	const hour = Math.floor(START / 3600_000);
	const add = world.sqlite.query("INSERT INTO ping_hourly VALUES ('knot', ?, ?, 1)");
	add.run(hour - 2, "timeout");
	add.run(hour - 1, "misconfigured");
	add.run(hour - 90 * 24 - 1, "up");
	await tick();
	expect((await json("/api/uptime/knot?window=1")).buckets.map((b: any) => b.status)).toEqual(["down", "degraded", "up"]);
	expect(world.sqlite.query("SELECT MIN(hour_bucket) AS h FROM ping_hourly").get()).toEqual({ h: hour - 2 });
	expect((await get("/api/uptime/knot?window=abc")).status).toBe(400);
});

const subjects = () => world.emails.map((e) => e.subject);
const report = (host: string, problems: unknown, token = "secret") =>
	get("/api/report", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ host, problems }) });
/** What each server reports before every tick; a missing one stays silent. */
let reporters: Partial<Record<"prattle" | "terebithia", unknown[]>>;
beforeEach(() => { reporters = {}; });
const ticks = async (minutes: number) => {
	for (let i = 0; i < minutes / 5; i++) {
		for (const [host, problems] of Object.entries(reporters)) expect((await report(host, problems)).status).toBe(200);
		await tick();
	}
};
const healthy = async () => { await tick(); reporters = { prattle: [], terebithia: [] }; await ticks(10); };

test("a site is emailed once after an hour down, with no recovery", async () => {
	await healthy();
	codes.knot = 502;
	await ticks(60);
	expect(subjects()).toEqual([]);
	await ticks(5);
	expect(world.emails).toEqual([expect.objectContaining({ to: "me@example.com", subject: "knot is down", text: "knot is down\nhttps://knot.test\n\nhttps://infra.dunkirk.sh\n" })]);
	await ticks(180);
	delete codes.knot;
	await ticks(60);
	expect(subjects()).toHaveLength(1);
});

test("a site that is mostly down is emailed once", async () => {
	await healthy();
	for (let i = 0; i < 24; i++) { codes.knot = 502; await ticks(55); delete codes.knot; await ticks(5); }
	expect(subjects()).toEqual(["knot is down"]);
});

test("short outages, and errors or slowness of any length, stay quiet", async () => {
	await healthy();
	for (let i = 0; i < 6; i++) { codes.knot = 502; await ticks(45); delete codes.knot; await ticks(15); }
	codes.knot = 500;
	await ticks(120);
	codes.knot = 403;
	await ticks(120);
	codes.knot = 599;
	await ticks(120);
	expect(subjects()).toEqual([]);
});

test("Cloudflare failing to reach a site counts as down", async () => {
	await healthy();
	codes.knot = 521;
	await ticks(65);
	expect(subjects()).toEqual(["knot is down"]);
});

test("a problem that returns within a day is not news, but a later one is", async () => {
	await healthy();
	codes.knot = 502;
	await ticks(65);
	delete codes.knot;
	await ticks(23 * 60);
	codes.knot = 502;
	await ticks(120);
	expect(subjects()).toEqual(["knot is down"]);
	delete codes.knot;
	await ticks(25 * 60);
	codes.knot = 502;
	await ticks(65);
	expect(subjects()).toEqual(["knot is down", "knot is down"]);
});

test("a dead server is one email, whatever else was wrong with it", async () => {
	await healthy();
	reporters.prattle = [{ unit: "a.service", what: "failed" }];
	await ticks(5);
	delete reporters.prattle;
	kill("prattle");
	await ticks(15);
	expect(subjects()).toEqual([]);
	await ticks(5);
	expect(world.emails.map((e) => e.text)).toEqual(["prattle is offline\ngarage, spindle\n\nhttps://infra.dunkirk.sh\n"]);
	await ticks(180);
	offline.clear();
	codes = {};
	await ticks(5);
	reporters.prattle = [];
	await ticks(120);
	expect(subjects()).toHaveLength(1);
});

test("rebooting one server and then the other stays quiet", async () => {
	await healthy();
	kill("prattle");
	await ticks(5);
	const back = async () => { offline.clear(); codes = {}; await ticks(10); };
	await back();
	kill("prattle");
	await ticks(10);
	await back();
	expect(subjects()).toEqual([]);
});

test("Tailscale alone cannot declare a server dead", async () => {
	await healthy();
	offline.add("prattle");
	await ticks(60);
	expect((await json("/api/status")).status).toBe("up");
	codes.garage = codes.spindle = 403;
	await ticks(60);
	expect(subjects()).toEqual([]);
});

test("problems that come due together share an email", async () => {
	await healthy();
	codes.knot = codes.garage = 502;
	await ticks(65);
	expect(subjects()).toEqual(["garage is down, and 1 more"]);
	expect(world.emails[0].text).toContain("https://garage.test\n\nknot is down\n");
});

test("a failed send is retried", async () => {
	await healthy();
	kill("prattle");
	await ticks(15);
	const send = world.env.EMAIL.send;
	world.env.EMAIL.send = async () => { throw new Error("rejected"); };
	await expect(tick()).rejects.toThrow("rejected");
	world.env.EMAIL.send = send;
	setSystemTime(Date.now() + 5 * 60_000);
	await ticks(5);
	expect(subjects()).toEqual(["prattle is offline"]);
});

test("a failed unit is one email per server, whatever the reason becomes", async () => {
	await healthy();
	reporters.prattle = reporters.terebithia = [{ unit: "restic-prune.service", what: "failed" }];
	await ticks(15);
	expect(subjects()).toEqual([]);
	await ticks(5);
	expect(subjects()).toEqual(["restic-prune.service on prattle failed, and 1 more"]);
	expect(world.emails[0].text).toContain("ssh terebithia sudo journalctl -u restic-prune.service");
	reporters.prattle = reporters.terebithia = [{ unit: "restic-prune.service", what: "is overdue" }];
	await ticks(60);
	reporters.prattle = reporters.terebithia = [];
	await ticks(60);
	expect(subjects()).toHaveLength(1);
});

test("the same unit failing later on another server is its own email", async () => {
	await healthy();
	const failed = [{ unit: "restic-prune.service", what: "failed" }];
	reporters.prattle = failed;
	await ticks(60);
	reporters.terebithia = failed;
	await ticks(60);
	expect(subjects()).toEqual(["restic-prune.service on prattle failed", "restic-prune.service on terebithia failed"]);
});

test("a server that goes quiet for an hour is one email, and its last report is not repeated", async () => {
	await healthy();
	reporters.prattle = [{ unit: "a.service", what: "failed" }];
	await ticks(5);
	delete reporters.prattle;
	await ticks(55);
	expect(subjects()).toEqual([]);
	await ticks(180);
	expect(subjects()).toEqual(["prattle stopped reporting"]);
});

test("a server that never reports is noticed, but not one that hosts nothing", async () => {
	await ticks(45);
	expect(subjects()).toEqual([]);
	await ticks(60);
	expect(subjects()).toEqual(["prattle stopped reporting, and 1 more"]);
	expect(world.emails[0].text).not.toContain("beef");
});

test("a server dropped from the manifest is forgotten", async () => {
	await healthy();
	const { prattle } = manifest;
	delete (manifest as Partial<typeof manifest>).prattle;
	delete reporters.prattle;
	await ticks(180);
	manifest.prattle = prattle;
	expect(subjects()).toEqual([]);
});

test("only a server with the token can report, and only well-formed problems", async () => {
	await ticks(5);
	expect((await report("prattle", [], "wrong")).status).toBe(401);
	expect((await get("/api/report", { method: "POST", body: "{}" })).status).toBe(401);
	world.env.REPORT_TOKEN = undefined;
	expect((await report("prattle", [], "undefined")).status).toBe(401);
	world.env.REPORT_TOKEN = "secret";
	const ok = { unit: "a", what: "failed" };
	for (const [host, problems] of [["nope", []], ["atalanta", []], ["prattle", {}], ["prattle", [{ unit: "a" }]], ["prattle", [{ ...ok, unit: "a\r\nBcc: x" }]], ["prattle", [{ ...ok, unit: "a".repeat(201) }]], ["prattle", Array(101).fill(ok)]] as const) {
		expect((await report(host, problems)).status).toBe(400);
	}
	expect(world.sqlite.query("SELECT COUNT(*) AS n FROM reports").get()).toEqual({ n: 0 });
});

test("a wrong token is turned away before anything is loaded", async () => {
	brokenHosts.add("dots.dunkirk.sh");
	expect((await report("prattle", [], "wrong")).status).toBe(401);
});
