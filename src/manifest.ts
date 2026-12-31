import type { ServicesManifest } from "./types";

const MANIFEST_URL = "https://dots.dunkirk.sh/services.json";

/** The published manifest, or the last one seen when dots.dunkirk.sh is unavailable. */
export async function getManifest(previous?: ServicesManifest): Promise<ServicesManifest> {
	try {
		const res = await fetch(MANIFEST_URL, { signal: AbortSignal.timeout(10_000) });
		if (!res.ok) throw new Error(`Failed to fetch manifest: ${res.status}`);
		return await res.json<ServicesManifest>();
	} catch (err) {
		if (!previous) throw err;
		console.error("manifest fetch failed, using the last one", err);
		return previous;
	}
}
