import { getSnapshot, nowSeconds } from "./snapshot";
import type { Env } from "./types";

export interface UnitProblem {
	unit: string;
	what: string;
}

export interface Report {
	host: string;
	reported_at: number;
	problems: UnitProblem[];
}

export async function getReports(db: D1Database): Promise<Report[]> {
	const { results } = await db
		.prepare("SELECT host, reported_at, problems FROM reports")
		.all<{ host: string; reported_at: number; problems: string }>();
	return results.map((r) => ({ ...r, problems: JSON.parse(r.problems) }));
}

/** POST /api/report: a server's list of its own failed and overdue units. */
export async function handleReport(request: Request, env: Env): Promise<Response> {
	if (!(await authorized(request, env))) return Response.json({ error: "unauthorized" }, { status: 401 });

	const { manifest } = await getSnapshot(env);
	const body = await request.json<Partial<Report> | null>().catch(() => null);
	if (!body || typeof body.host !== "string" || manifest[body.host]?.type !== "server" || !isProblems(body.problems)) {
		return Response.json({ error: "want { host, problems: [{ unit, what }] } from a known server" }, { status: 400 });
	}
	const problems = body.problems.map(({ unit, what }) => ({ unit, what }));
	await env.DB
		.prepare(
			`INSERT INTO reports (host, reported_at, problems) VALUES (?, ?, ?)
			ON CONFLICT(host) DO UPDATE SET reported_at = excluded.reported_at, problems = excluded.problems`,
		)
		.bind(body.host, nowSeconds(), JSON.stringify(problems))
		.run();
	return Response.json({ ok: true });
}

function isProblems(value: unknown): value is UnitProblem[] {
	const text = (s: unknown) => typeof s === "string" && /^[^\r\n]{1,200}$/.test(s);
	return Array.isArray(value) && value.length <= 100 && value.every((p) => text(p?.unit) && text(p?.what));
}

async function authorized(request: Request, env: Env): Promise<boolean> {
	if (!env.REPORT_TOKEN) return false;
	// Comparing digests keeps the timing independent of how much of a guess is right.
	const digest = async (s: string) =>
		new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))).join();
	const given = request.headers.get("Authorization") ?? "";
	return (await digest(given)) === (await digest(`Bearer ${env.REPORT_TOKEN}`));
}
