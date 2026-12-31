import type { DayCount, Snapshot, Status } from "./types";

export type Grade = "up" | "degraded" | "down";
export type MachineStatus = Grade | "partial" | "unknown";

export interface ServiceView {
	name: string;
	description: string;
	url: string;
	monitored: boolean;
	status: Status;
	latency_ms: number | null;
	changed_at: number | null;
	uptime: number | null;
	days: DayCount[];
}

export interface MachineView {
	name: string;
	hostname: string;
	type: "server" | "client";
	online: boolean;
	status: MachineStatus;
	uptime: number | null;
	services: ServiceView[];
}

export interface Fleet {
	grade: Grade;
	uptime: number | null;
	days: DayCount[];
	machines: MachineView[];
}

export const LABELS: Record<Grade, string> = {
	up: "All systems operational",
	degraded: "Some systems degraded",
	down: "On fire",
};

export const isDown = (status: Status) => status === "down" || status === "timeout";

/** Percent of checks that got an answer, rounded down so a failure never shows as 100. */
export function uptime(days: DayCount[]): number | null {
	const checks = days.reduce((n, d) => n + d[0], 0);
	const failed = days.reduce((n, d) => n + d[1], 0);
	return checks === 0 ? null : Math.floor(((checks - failed) * 10000) / checks) / 100;
}

export function dayGrade(day: DayCount): Grade | "none" {
	const pct = uptime([day]);
	if (pct === null) return "none";
	return pct >= 99 ? "up" : pct >= 90 ? "degraded" : "down";
}

function sumDays(services: ServiceView[]): DayCount[] {
	const length = Math.max(0, ...services.map((s) => s.days.length));
	return Array.from({ length }, (_, i) =>
		services.reduce<DayCount>((sum, s) => [sum[0] + (s.days[i]?.[0] ?? 0), sum[1] + (s.days[i]?.[1] ?? 0)], [0, 0]),
	);
}

function machineStatus(online: boolean, monitored: ServiceView[]): MachineStatus {
	if (!online) return "down";
	if (monitored.length === 0) return "up";
	if (monitored.every((s) => isDown(s.status))) return "down";
	if (monitored.some((s) => isDown(s.status))) return "partial";
	if (monitored.some((s) => s.status === "degraded" || s.status === "misconfigured")) return "degraded";
	return monitored.some((s) => s.status === "unknown") ? "unknown" : "up";
}

/** The snapshot as every route presents it. */
export function getFleet(snapshot: Snapshot): Fleet {
	const machines = Object.entries(snapshot.manifest).map(([name, machine]): MachineView => {
		const services = machine.services.map((svc): ServiceView => {
			const latest = snapshot.latest[svc.name];
			const days = snapshot.days[svc.name] ?? [];
			return {
				name: svc.name,
				description: svc.description,
				url: `https://${svc.domain}`,
				monitored: svc.health_url !== null,
				status: latest?.status ?? "unknown",
				latency_ms: latest?.latency_ms ?? null,
				changed_at: latest?.changed_at ?? null,
				uptime: uptime(days),
				days,
			};
		});
		const monitored = services.filter((s) => s.monitored);
		// Tailscale can call a server offline while its sites still answer.
		const online = (snapshot.online[name] ?? true) || monitored.some((s) => !isDown(s.status) && s.status !== "unknown");
		return {
			name,
			hostname: machine.hostname,
			type: machine.type,
			online,
			status: machineStatus(online, monitored),
			uptime: uptime(sumDays(monitored)),
			services,
		};
	});

	const hosts = machines.filter((m) => m.type === "server" && m.services.some((s) => s.monitored));
	const monitored = hosts.flatMap((m) => m.services.filter((s) => s.monitored));
	const down = monitored.filter((s) => isDown(s.status)).length;
	const days = sumDays(monitored);

	let grade: Grade = "up";
	if (hosts.some((m) => !m.online) || (down > 0 && down / monitored.length >= 0.4)) grade = "down";
	else if (hosts.some((m) => m.status !== "up" && m.status !== "unknown")) grade = "degraded";

	return { grade, uptime: uptime(days), days, machines };
}

export interface Problem {
	kind: "host" | "service";
	name: string;
	what: string;
	detail: string;
	grade: "degraded" | "down";
	since: number | null;
}

const TROUBLE: Record<Exclude<Status, "up" | "unknown">, string> = {
	down: "is down",
	timeout: "is timing out",
	degraded: "is slow or erroring",
	misconfigured: "is refusing its health check",
};

/** Everything broken, where a whole host counts once instead of once per service. */
export function problems(machines: MachineView[]): Problem[] {
	return machines.flatMap((m): Problem[] => {
		const monitored = m.services.filter((s) => s.monitored);
		if (monitored.length === 0) return [];
		if (m.status === "down") {
			const what = m.online ? "is not responding" : "is offline";
			const detail = monitored.map((s) => s.name).join(", ");
			return [{ kind: "host", name: m.name, what, detail, grade: "down", since: null }];
		}
		return monitored.flatMap((s): Problem[] => {
			if (s.status === "up" || s.status === "unknown") return [];
			const down = isDown(s.status);
			return [{
				kind: "service",
				name: s.name,
				what: TROUBLE[s.status],
				detail: s.url,
				grade: down ? "down" : "degraded",
				since: down ? s.changed_at : null,
			}];
		});
	});
}
