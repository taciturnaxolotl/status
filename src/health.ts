import type { Check, Status } from "./types";

const SLOW_THRESHOLD_MS = 3000;

// Workers allow 6 open connections per invocation and queue the rest, which would count queue time as latency.
const MAX_IN_FLIGHT = 5;
let inFlight = 0;
const waiting: (() => void)[] = [];

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
	if (inFlight >= MAX_IN_FLIGHT) await new Promise<void>((resolve) => waiting.push(resolve));
	inFlight++;
	try {
		return await fn();
	} finally {
		inFlight--;
		waiting.shift()?.();
	}
}

type Probe = Pick<Check, "status" | "latency_ms">;

export async function checkHealth(service_id: string, health_url: string): Promise<Check> {
	return { service_id, ...(await withSlot(() => probe(health_url))) };
}

async function probe(health_url: string): Promise<Probe> {
	const start = Date.now();
	const result = (status: Status): Probe => ({ status, latency_ms: Date.now() - start });
	try {
		const res = await fetch(health_url, { signal: AbortSignal.timeout(10_000), redirect: "follow" });
		const answered = result("up");
		// An unread body holds a connection slot, and only the status code matters.
		res.body?.cancel().catch(() => {});

		// Cloudflare answers 52x and 530 when it gets nothing from the server behind it.
		const unreachable = res.status === 502 || res.status === 504 || (res.status >= 520 && res.status <= 530);
		if (unreachable || res.status < 200 || (res.status >= 300 && res.status < 400)) {
			answered.status = "down";
		} else if (res.status >= 500) {
			answered.status = "degraded";
		} else if (res.status >= 400) {
			answered.status = "misconfigured";
		} else if (answered.latency_ms > SLOW_THRESHOLD_MS) {
			answered.status = "degraded";
		}
		return answered;
	} catch (err) {
		return result(err instanceof DOMException && err.name === "TimeoutError" ? "timeout" : "down");
	}
}
