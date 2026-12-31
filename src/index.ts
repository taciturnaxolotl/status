import { sendAlerts } from "./alerts";
import { pruneHourly, recordChecks } from "./db";
import { getFleet, type Fleet } from "./fleet";
import { checkHealth } from "./health";
import { getManifest } from "./manifest";
import { handleReport } from "./reports";
import { handleBadge } from "./routes/badge";
import { handleFavicon } from "./routes/favicon";
import { handleIndex } from "./routes/index";
import { handleStatus } from "./routes/status";
import { handleUptime } from "./routes/uptime";
import { schemas } from "./schemas";
import { getSnapshot, nowSeconds, readSnapshot, refreshSnapshot } from "./snapshot";
import type { Env, Snapshot } from "./types";

async function handleRequest(url: URL, env: Env): Promise<Response> {
	const path = url.pathname;

	if (path === "/health") return Response.json({ ok: true, timestamp: new Date().toISOString() });
	if (path === "/api/schemas") return Response.json(schemas);
	if (path.startsWith("/api/schemas/")) {
		const schema = schemas[path.slice("/api/schemas/".length)];
		return schema ? Response.json(schema) : Response.json({ error: "schema not found" }, { status: 404 });
	}
	if (path.startsWith("/api/uptime/")) return handleUptime(env, path.slice("/api/uptime/".length), url);

	const serve = async (render: (fleet: Fleet, snapshot: Snapshot) => Response) => {
		const snapshot = await getSnapshot(env);
		return render(getFleet(snapshot), snapshot);
	};
	if (path === "/") return serve((fleet, snapshot) => handleIndex(fleet, snapshot, nowSeconds()));
	if (path === "/favicon.svg") return serve(handleFavicon);
	if (path === "/badge" || path.startsWith("/badge/")) return serve((fleet) => handleBadge(fleet, url));
	if (path === "/api/status" || path.startsWith("/api/status/")) {
		return serve((fleet, snapshot) => handleStatus(fleet, snapshot, path));
	}
	return new Response("Not Found", { status: 404 });
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);
		if (request.method === "POST" && url.pathname === "/api/report") return handleReport(request, env);
		if (request.method !== "GET" && request.method !== "HEAD") {
			return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
		}
		const response = await handleRequest(url, env);
		response.headers.set("Access-Control-Allow-Origin", "*");
		return response;
	},

	async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
		const previous = await readSnapshot(env);
		const manifest = await getManifest(previous?.manifest);
		const checks = await Promise.all(
			Object.values(manifest)
				.flatMap((machine) => machine.services)
				.flatMap((svc) => (svc.health_url ? [checkHealth(svc.name, svc.health_url)] : [])),
		);
		const now = nowSeconds();
		await recordChecks(env.DB, checks, now);
		await pruneHourly(env.DB, now);
		const snapshot = await refreshSnapshot(env, manifest, previous);
		await sendAlerts(env, snapshot, now);
	},
} satisfies ExportedHandler<Env>;
