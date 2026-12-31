import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import type { Env } from "../src/types";

/** D1 and KV stand-ins: real SQLite with the real migrations applied. */
export function fakeEnv() {
	const sqlite = new Database(":memory:");
	for (const file of readdirSync("migrations").sort()) sqlite.exec(readFileSync(`migrations/${file}`, "utf8"));

	const reads: string[] = [];
	const statement = (sql: string, args: unknown[] = []) => ({
		bind: (...next: unknown[]) => statement(sql, next),
		run: async () => ({ results: sqlite.query(sql).all(...(args as [])) }),
		all: async () => {
			reads.push(`${sql.replace(/\s+/g, " ")} ${JSON.stringify(args)}`);
			return { results: sqlite.query(sql).all(...(args as [])) };
		},
	});
	const kv = new Map<string, string>();
	const emails: { subject: string; text: string }[] = [];
	const env = {
		DB: {
			prepare: (sql: string) => statement(sql),
			batch: (all: { run(): Promise<unknown> }[]) => Promise.all(all.map((s) => s.run())),
		},
		KV: {
			get: async (key: string) => (kv.has(key) ? JSON.parse(kv.get(key)!) : null),
			put: async (key: string, value: string) => void kv.set(key, value),
		},
		EMAIL: { send: async (mail: { subject: string; text: string }) => void emails.push(mail) },
		TAILSCALE_API_KEY: "tskey",
		ALERT_EMAIL: "me@example.com",
		REPORT_TOKEN: "secret",
	} as unknown as Env;
	return { env, sqlite, kv, reads, emails };
}
