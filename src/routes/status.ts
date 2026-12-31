import type { Fleet, MachineView, ServiceView } from "../fleet";
import type { Snapshot } from "../types";

const json = (body: unknown) => Response.json(body, { headers: { "Cache-Control": "public, max-age=60" } });
const notFound = (what: string) => Response.json({ error: `${what} not found` }, { status: 404 });

const service = (s: ServiceView) => ({
	id: s.name,
	status: s.status,
	latency_ms: s.latency_ms,
	uptime_90d: s.uptime,
});

const machine = (m: MachineView) => ({
	name: m.name,
	hostname: m.hostname,
	type: m.type,
	online: m.online,
	status: m.status,
	services: m.services.map(service),
});

export function handleStatus(fleet: Fleet, snapshot: Snapshot, path: string): Response {
	const services = fleet.machines.flatMap((m) => m.services);
	const [, kind, name] = path.match(/^\/api\/status(?:\/(overall|service|machine)(?:\/(.+))?)?$/) ?? [];

	if (path === "/api/status") {
		return json({
			ok: fleet.grade === "up",
			status: fleet.grade,
			last_check: snapshot.last_check,
			machines: fleet.machines.map(machine),
		});
	}
	if (kind === "overall" && !name) {
		return json({
			ok: fleet.grade === "up",
			status: fleet.grade,
			uptime_90d: fleet.uptime,
			services_total: services.length,
			services_monitored: services.filter((s) => s.monitored).length,
			machines_total: fleet.machines.length,
		});
	}
	if (kind === "service") {
		const found = services.find((s) => s.name === name);
		return found ? json(service(found)) : notFound("service");
	}
	if (kind === "machine") {
		const found = fleet.machines.find((m) => m.name === name);
		return found ? json(machine(found)) : notFound("machine");
	}
	return new Response("Not Found", { status: 404 });
}
