export type Status = "up" | "degraded" | "misconfigured" | "timeout" | "down" | "unknown";

export interface Service {
	name: string;
	description: string;
	domain: string;
	health_url: string | null;
}

export interface Machine {
	hostname: string;
	tailscale_host: string;
	type: "server" | "client";
	services: Service[];
}

export type ServicesManifest = Record<string, Machine>;

export interface Check {
	service_id: string;
	status: Status;
	latency_ms: number;
}

export interface LatestCheck {
	status: Status;
	latency_ms: number | null;
	changed_at: number | null;
}

/** Checks made and checks failed on one day. */
export type DayCount = [checks: number, failed: number];

/** Everything the site serves, rebuilt by the cron and kept in KV. */
export interface Snapshot {
	generated_at: number;
	last_check: number | null;
	manifest: ServicesManifest;
	online: Record<string, boolean>;
	latest: Record<string, LatestCheck>;
	/** Day bucket of the last entry in each `days` list. */
	today: number;
	days: Record<string, DayCount[]>;
}

export interface Env {
	DB: D1Database;
	KV: KVNamespace;
	TAILSCALE_API_KEY?: string;
}
