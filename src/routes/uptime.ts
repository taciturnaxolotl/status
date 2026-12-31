import { getHourlyBuckets, HISTORY_DAYS } from "../db";
import { nowSeconds } from "../snapshot";
import type { Env } from "../types";

export async function handleUptime(env: Env, service_id: string, url: URL): Promise<Response> {
	const days = Number(url.searchParams.get("window") ?? HISTORY_DAYS);
	if (!Number.isInteger(days) || days < 1 || days > HISTORY_DAYS) {
		return Response.json({ error: `window must be 1 to ${HISTORY_DAYS} days` }, { status: 400 });
	}
	const window_hours = days * 24;
	const buckets = await getHourlyBuckets(env.DB, service_id, window_hours, nowSeconds());
	return Response.json(
		{ service_id, window_hours, buckets },
		{ headers: { "Cache-Control": "public, max-age=300" } },
	);
}
