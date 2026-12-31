import type { Check, DayCount, LatestCheck, Status } from "./types";

export const HISTORY_DAYS = 90;

export const dayBucket = (seconds: number) => Math.floor(seconds / 86400);

/** Record one round of checks in the rollups, which are the only history kept. */
export async function recordChecks(db: D1Database, checks: Check[], now: number): Promise<void> {
	if (checks.length === 0) return;
	const latest = db.prepare(
		`INSERT INTO service_latest (service_id, status, latency_ms, timestamp, changed_at)
		VALUES (?1, ?2, ?3, ?4, ?4)
		ON CONFLICT(service_id) DO UPDATE SET
			changed_at = CASE
				WHEN (service_latest.status IN ('down', 'timeout')) = (excluded.status IN ('down', 'timeout'))
				THEN service_latest.changed_at ELSE excluded.timestamp END,
			status = excluded.status,
			latency_ms = excluded.latency_ms,
			timestamp = excluded.timestamp`,
	);
	const hourly = db.prepare(
		`INSERT INTO ping_hourly (service_id, hour_bucket, status, count) VALUES (?, ?, ?, 1)
		ON CONFLICT(service_id, hour_bucket, status) DO UPDATE SET count = count + 1`,
	);
	const daily = db.prepare(
		`INSERT INTO ping_daily (service_id, day_bucket, status, count) VALUES (?, ?, ?, 1)
		ON CONFLICT(service_id, day_bucket, status) DO UPDATE SET count = count + 1`,
	);
	await db.batch(
		checks.flatMap((c) => [
			latest.bind(c.service_id, c.status, c.latency_ms, now),
			hourly.bind(c.service_id, Math.floor(now / 3600), c.status),
			daily.bind(c.service_id, dayBucket(now), c.status),
		]),
	);
}

export async function getLatest(
	db: D1Database,
): Promise<{ latest: Record<string, LatestCheck>; last_check: number | null }> {
	const { results } = await db
		.prepare("SELECT service_id, status, latency_ms, timestamp, changed_at FROM service_latest")
		.all<LatestCheck & { service_id: string; timestamp: number }>();
	return {
		latest: Object.fromEntries(
			results.map(({ service_id, status, latency_ms, changed_at }) => [service_id, { status, latency_ms, changed_at }]),
		),
		last_check: results.length > 0 ? Math.max(...results.map((r) => r.timestamp)) : null,
	};
}

/**
 * Daily counts for the 90 days ending `today`, one list per service. Past days
 * never change, so given `previous` from the same day only today is read.
 */
export async function getDays(
	db: D1Database,
	today: number,
	previous?: Record<string, DayCount[]>,
): Promise<Record<string, DayCount[]>> {
	const first = today - (HISTORY_DAYS - 1);
	const { results } = await db
		.prepare(
			`SELECT service_id, day_bucket,
				SUM(count) AS checks,
				SUM(CASE WHEN status IN ('down', 'timeout') THEN count ELSE 0 END) AS failed
			FROM ping_daily WHERE day_bucket >= ?
			GROUP BY day_bucket, service_id`,
		)
		.bind(previous ? today : first)
		.all<{ service_id: string; day_bucket: number; checks: number; failed: number }>();

	const days = { ...previous };
	for (const row of results) {
		const list = [...(days[row.service_id] ?? Array<DayCount>(HISTORY_DAYS).fill([0, 0]))];
		list[row.day_bucket - first] = [row.checks, row.failed];
		days[row.service_id] = list;
	}
	return days;
}

export async function getHourlyBuckets(
	db: D1Database,
	service_id: string,
	window_hours: number,
	now: number,
): Promise<{ timestamp: number; status: Status }[]> {
	const { results } = await db
		.prepare(
			`SELECT hour_bucket,
				SUM(CASE WHEN status IN ('down', 'timeout') THEN count ELSE 0 END) AS failed,
				SUM(CASE WHEN status IN ('degraded', 'misconfigured') THEN count ELSE 0 END) AS degraded
			FROM ping_hourly
			WHERE service_id = ? AND hour_bucket >= ?
			GROUP BY hour_bucket
			ORDER BY hour_bucket ASC`,
		)
		.bind(service_id, Math.floor(now / 3600) - window_hours)
		.all<{ hour_bucket: number; failed: number; degraded: number }>();

	return results.map((row) => ({
		timestamp: row.hour_bucket * 3600,
		status: row.failed > 0 ? "down" : row.degraded > 0 ? "degraded" : "up",
	}));
}

/** Hourly buckets back a 90-day window; daily ones are kept forever. */
export async function pruneHourly(db: D1Database, now: number): Promise<void> {
	await db
		.prepare("DELETE FROM ping_hourly WHERE hour_bucket < ?")
		.bind(Math.floor(now / 3600) - HISTORY_DAYS * 24)
		.run();
}
