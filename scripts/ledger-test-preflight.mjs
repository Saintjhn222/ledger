import pg from "pg";
import fs from "node:fs";
import dotenv from "dotenv";
import { createHash } from "node:crypto";
const env = dotenv.parse(fs.readFileSync(".env"));
let phase = "config";
try {
	if (Object.keys(process.env).some((k) => /^PG/i.test(k))) throw Error();
	const targets = ["TEST_MIGRATION_DATABASE_URL", "TEST_DATABASE_URL"].map(
		(key, i) => {
			const role = i ? "ledger_test_user" : "ledger_migrator";
			const raw = env[key];
			if (
				!new RegExp(
					"^postgres(?:ql)?://" +
						role +
						":[^@/?#\\s]+@(localhost|127\\.0\\.0\\.1|\\[::1\\]):5432/ledger_test(?:\\?schema=public)?$",
				).test(raw)
			)
				throw Error();
			const u = new URL(raw);
			return {
				user: role,
				password: decodeURIComponent(u.password),
				host: u.hostname === "[::1]" ? "::1" : "127.0.0.1",
				database: "ledger_test",
				port: 5432,
				options: "-c default_transaction_read_only=on",
				connectionTimeoutMillis: 5000,
			};
		},
	);
	for (const cfg of targets) {
		const c = new pg.Client(cfg);
		try {
			phase = "connect " + cfg.user;
			await c.connect();
			phase = "identity";
			const r = (
				await c.query(
					"SELECT current_database() AS db,oid::text, current_user AS role,session_user AS login,host(inet_server_addr()) AS host,inet_server_port() AS port,current_setting('transaction_read_only') AS ro FROM pg_database WHERE datname=current_database()",
				)
			).rows[0];
			if (
				r.db !== "ledger_test" ||
				r.oid !== "16780" ||
				r.role !== cfg.user ||
				r.login !== cfg.user ||
				r.host !== cfg.host ||
				r.port !== 5432 ||
				r.ro !== "on"
			)
				throw Error();
			console.log(r);
			phase = "history";
			const hist = (
				await c.query(
					"SELECT migration_name,checksum,finished_at IS NOT NULL AND rolled_back_at IS NULL AS ok FROM public._prisma_migrations",
				)
			).rows;
			const initial = "20261229210000_initial_ledger";
			const expected = createHash("sha256")
				.update(
					fs.readFileSync(
						"prisma/migrations/" + initial + "/migration.sql",
					),
				)
				.digest("hex");
			console.log(
				"history rows",
				hist.length,
				"checksum matches",
				hist[0]?.checksum === expected,
			);
			if (
				hist.length !== 1 ||
				!hist[0].ok ||
				hist[0].migration_name !== initial ||
				hist[0].checksum !== expected
			)
				throw Error();
			phase = "privileges";
			console.log(
				(
					await c.query(
						"SELECT has_table_privilege('public.accounts','SELECT') AS read,has_table_privilege('public.accounts','INSERT') AS ins,has_column_privilege('public.accounts','balance','UPDATE') AS upd,has_table_privilege('public.accounts','DELETE') AS del,has_schema_privilege('public','CREATE') AS create_schema",
					)
				).rows,
			);
			if (cfg.user === "ledger_migrator") {
				phase = "preflight";
				const results = await c.query(
					fs.readFileSync(
						"prisma/operations/ledger-preflight.sql",
						"utf8",
					),
				);
				for (const result of results.slice(3))
					if (result.rows.length)
						console.log(JSON.stringify(result.rows));
				console.log(
					(
						await c.query(
							"SELECT (SELECT count(*) FROM accounts) AS accounts,(SELECT count(*) FROM ledger_transactions) AS tx,(SELECT count(*) FROM ledger_entries) AS entries,(SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend') AS others",
						)
					).rows,
				);
			}
		} finally {
			await c.end();
		}
	}
} catch (e) {
	console.log("STOP", phase, /^[A-Z0-9]{5,16}$/.test(e.code) ? e.code : "");
	process.exitCode = 1;
}
