import type { Fleet, Grade } from "../fleet";

export const COLORS: Record<Grade, string> = { up: "#2ecc71", degraded: "#f39c12", down: "#e74c3c" };

export const faviconSvg = (grade: Grade) =>
	`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="${COLORS[grade]}"/></svg>`;

export function handleFavicon(fleet: Fleet): Response {
	return new Response(faviconSvg(fleet.grade), {
		headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=300" },
	});
}
