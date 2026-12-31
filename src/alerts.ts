import { getFleet, problems } from "./fleet";
import { getReports } from "./reports";
import type { Env, Snapshot } from "./types";

const MINUTE = 60;
const HOUR = 60 * MINUTE;

/** How long a problem must last before it is worth an email. */
const WAIT = { host: 15 * MINUTE, service: HOUR, unit: 15 * MINUTE, silent: 45 * MINUTE };
/** Servers report every 5 minutes; past this their last report says nothing about now. */
const STALE = 15 * MINUTE;
/** A lone good check, or a late one, does not restart the wait. */
const GAP = 12 * MINUTE;
/** An emailed problem has to stay away this long before it counts as new. */
const FORGET = 24 * HOUR;

interface Alert {
	key: string;
	title: string;
	detail: string;
	wait: number;
}

/** Everything wrong right now that could deserve an email. */
async function findAlerts(env: Env, snapshot: Snapshot, now: number): Promise<Alert[]> {
	const { machines } = getFleet(snapshot);
	const alerts = problems(machines)
		.filter((p) => p.grade === "down")
		.map((p): Alert => ({ key: `${p.kind}:${p.name}`, title: `${p.name} ${p.what}`, detail: p.detail, wait: WAIT[p.kind] }));

	const reports = new Map((await getReports(env.DB)).map((r) => [r.host, r]));
	for (const { name: host, status, services } of machines) {
		if (status === "down" || !services.some((s) => s.monitored)) continue;
		const logs = (unit: string) => `ssh ${host} sudo journalctl -u ${unit}`;
		const report = reports.get(host);
		if (!report || now - report.reported_at >= STALE) {
			alerts.push({ key: `silent:${host}`, title: `${host} stopped reporting`, detail: logs("infra-report"), wait: WAIT.silent });
			continue;
		}
		for (const { unit, what } of report.problems) {
			alerts.push({ key: `unit:${host}:${unit}`, title: `${unit} on ${host} ${what}`, detail: logs(unit), wait: WAIT.unit });
		}
	}
	return alerts;
}

/** Email each lasting problem once. */
export async function sendAlerts(env: Env, snapshot: Snapshot, now: number): Promise<void> {
	const alerts = await findAlerts(env, snapshot, now);
	const forget = env.DB.prepare(
		"DELETE FROM alerts WHERE seen_at < ?1 - CASE WHEN emailed_at IS NULL THEN ?2 ELSE ?3 END",
	);
	const see = env.DB.prepare(
		`INSERT INTO alerts (key, started_at, seen_at) VALUES (?1, ?2, ?2)
		ON CONFLICT(key) DO UPDATE SET seen_at = ?2 RETURNING started_at, emailed_at`,
	);
	// Forgetting comes first, or seeing a problem again would revive its old row.
	const [, ...seen] = await env.DB.batch<{ started_at: number; emailed_at: number | null }>([
		forget.bind(now, GAP, FORGET),
		...alerts.map((a) => see.bind(a.key, now)),
	]);
	const due = alerts.filter((a, i) => {
		const { started_at, emailed_at } = seen[i].results[0];
		return emailed_at === null && now - started_at >= a.wait;
	});
	if (due.length === 0) return;

	// Sent before it is recorded, so a failed send is retried next tick.
	await env.EMAIL.send({
		from: { name: "infra", email: "infra@dunkirk.sh" },
		to: env.ALERT_EMAIL,
		subject: due.length === 1 ? due[0].title : `${due[0].title}, and ${due.length - 1} more`,
		text: `${due.map((a) => `${a.title}\n${a.detail}`).join("\n\n")}\n\nhttps://infra.dunkirk.sh\n`,
	});
	const emailed = env.DB.prepare("UPDATE alerts SET emailed_at = ? WHERE key = ?");
	await env.DB.batch(due.map((a) => emailed.bind(now, a.key)));
}
