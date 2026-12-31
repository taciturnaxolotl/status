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
	offline.add("prattle");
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
