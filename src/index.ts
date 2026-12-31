import type { Env } from "./types";
import { getManifest } from "./manifest";
import { checkHealth } from "./health";
import { recordPing, pruneOldHourly } from "./db/pings";
import { refreshDevices } from "./tailscale";
import { handleStatusRoute } from "./routes/status";
import { handleFavicon } from "./routes/favicon";
import { handleUptime } from "./routes/uptime";
import { handleBadgeRoute } from "./routes/badge";
import { handleIndex } from "./routes/index";
import { refreshSnapshot } from "./snapshot";
import { schemas } from "./schemas";

async function handleRequest(request: Request, env: Env): Promise<Response> {
	const url = new URL(request.url);
	const path = url.pathname;

	if (path === "/" || path === "") {
		return handleIndex(env);
	}

	if (path === "/favicon.svg") {
		return handleFavicon(env);
	}

	if (path === "/health") {
		return Response.json({ ok: true, timestamp: new Date().toISOString() });
	}

	if (path === "/api/schemas") {
		return Response.json(schemas);
	}

	const schemaMatch = path.match(/^\/api\/schemas\/(.+)$/);
	if (schemaMatch) {
		const schema = schemas[schemaMatch[1]];
		if (schema) {
			return Response.json(schema);
		}
		return Response.json({ error: "schema not found" }, { status: 404 });
	}

	if (path.startsWith("/api/status")) {
		const res = await handleStatusRoute(env, path);
		if (res) return res;
	}

	const uptimeMatch = path.match(/^\/api\/uptime\/(.+)$/);
	if (uptimeMatch) {
		return handleUptime(env, uptimeMatch[1], url);
	}

	if (path.startsWith("/badge")) {
		const badge = await handleBadgeRoute(env, path, url);
		if (badge) return badge;
	}

	return new Response("Not Found", { status: 404 });
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		if (request.method === "OPTIONS") {
			return new Response(null, {
				headers: {
					"Access-Control-Allow-Origin": "*",
					"Access-Control-Allow-Methods": "GET, OPTIONS",
					"Access-Control-Allow-Headers": "Content-Type, Authorization",
				},
			});
		}

		const response = await handleRequest(request, env);
		const corsResponse = new Response(response.body, response);
		corsResponse.headers.set("Access-Control-Allow-Origin", "*");
		return corsResponse;
	},

	async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
		const [manifest] = await Promise.all([
			getManifest(env),
			refreshDevices(env),
		]);

		const checks = Object.values(manifest).flatMap((machine) => {
			return machine.services
				.filter((svc) => svc.health_url)
				.map(async (svc) => {
					const result = await checkHealth(svc);
					await recordPing(env.DB, svc.name, result.status, result.latency_ms);
				});
		});

		await Promise.all(checks);
		await pruneOldHourly(env.DB, 90);

		// Rebuild the read model every request path serves from. This is the only
		// place the rollups get aggregated: ~1.5k rows once per tick, instead of
		// millions of rows on every page view.
		try {
			await refreshSnapshot(env, manifest);
		} catch (err) {
			// A failed rebuild leaves the previous snapshot in place; getSnapshot()
			// rebuilds inline once it goes stale.
			console.error("snapshot rebuild failed", err);
		}

	},
} satisfies ExportedHandler<Env>;
