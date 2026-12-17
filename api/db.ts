import { sql } from "./statements";
import { Pool } from "pg";
import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import schemaSql from "../db/sql/01_schema.sql";
import { functionsSql } from "../db/functions";
import seedSql from "../db/sql/03_seed.sql";

export interface QueryResult<T> { rows: T[]; rowCount?: number | null }
export interface DbAdapter {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  exec(sql: string): Promise<void>;
  transaction<T>(work: (tx: DbAdapter) => Promise<T>): Promise<T>;
  readonly mode: "postgresql" | "pglite";
}

let databasePromise: Promise<DbAdapter> | undefined;

function wrapPool(pool: Pool): DbAdapter {
  return {
    mode: "postgresql",
    query: async <T>(sql: string, params: unknown[] = []) => {
      const result = await pool.query(sql, params);
      return { rows: result.rows as T[], rowCount: result.rowCount };
    },
    exec: async (sql: string) => { await pool.query(sql); },
    transaction: async <T>(work: (tx: DbAdapter) => Promise<T>) => {
      const client = await pool.connect();
      const tx: DbAdapter = {
        mode: "postgresql",
        query: async <R>(sql: string, params: unknown[] = []) => {
          const result = await client.query(sql, params);
          return { rows: result.rows as R[], rowCount: result.rowCount };
        },
        exec: async (sql: string) => { await client.query(sql); },
        transaction: async <R>(nested: (inner: DbAdapter) => Promise<R>) => nested(tx),
      };
      try {
        await client.query(sql.begin);
        const value = await work(tx);
        await client.query(sql.commit);
        return value;
      } catch (error) {
        await client.query(sql.rollback);
        throw error;
      } finally { client.release(); }
    },
  };
}

function wrapPglite(pglite: PGlite): DbAdapter {
  const adapter: DbAdapter = {
    mode: "pglite",
    query: async <T>(sql: string, params: unknown[] = []) => {
      const result = await pglite.query<T>(sql, params);
      return { rows: result.rows, rowCount: result.affectedRows ?? null };
    },
    exec: async (sql: string) => { await pglite.exec(sql); },
    transaction: async <T>(work: (tx: DbAdapter) => Promise<T>) => {
      return pglite.transaction(async (inner) => work({
        mode: "pglite",
        query: async <R>(sql: string, params: unknown[] = []) => {
          const result = await inner.query<R>(sql, params);
          return { rows: result.rows, rowCount: result.affectedRows ?? null };
        },
        exec: async (sql: string) => { await inner.exec(sql); },
        transaction: async <R>(nested: (tx: DbAdapter) => Promise<R>) => nested(adapter),
      }));
    },
  };
  return adapter;
}

// contrib 扩展默认从包目录的上一级寻找压缩包；服务端被打包成单文件后，
// 显式改为入口同目录，保证生产 zip 不需要携带 node_modules。
const bundledContrib = (name: "btree_gist" | "pgcrypto") => ({
  name,
  setup: async () => ({
    bundlePath: new URL(
      process.env.NODE_ENV === "production" ? `./${name}.tar.gz` : `../node_modules/@electric-sql/pglite/dist/${name}.tar.gz`,
      import.meta.url,
    ),
  }),
});

async function initialize(): Promise<DbAdapter> {
  const connectionString = process.env.DATABASE_URL?.trim();
  let db: DbAdapter;
  if (connectionString) {
    db = wrapPool(new Pool({ connectionString, max: 8 }));
  } else {
    // 预览环境同样执行真正的 PostgreSQL + PostGIS SQL；正式部署请设置 DATABASE_URL。
    const pglite = new PGlite({ extensions: { postgis, btree_gist: bundledContrib("btree_gist"), pgcrypto: bundledContrib("pgcrypto") } });
    db = wrapPglite(pglite);
  }
  await db.transaction(async (tx) => {
    const { rows: [schema] } = await tx.query(sql.inspectSchema);
    if (!schema.users) {
      await tx.exec(schemaSql);
      await tx.exec(functionsSql);
      await tx.exec(seedSql);
    } else if (!schema.policy || !schema.credit) {
      // v4–v6 → v7，只替换例程与触发器，不重放种子数据。
      await tx.exec(functionsSql);
      if (!schema.policy) await tx.query(sql.reconcile);
    }
    await tx.query(sql.sweep);
  });
  scheduleSweep(db);
  return db;
}

// 每轮结束后再调度。即使数据库暂时不可用也会重试。
function scheduleSweep(db: DbAdapter) {
  const timer = setTimeout(async () => {
    try { await db.query(sql.sweep); }
    catch (error) { console.error("预约自动结算失败", error); }
    finally { scheduleSweep(db); }
  }, 15_000);
  timer.unref();
}

export function getDb(): Promise<DbAdapter> {
  if (!databasePromise) databasePromise = initialize();
  return databasePromise;
}

export function databaseLabel(mode: DbAdapter["mode"]): string {
  return mode === "postgresql" ? "PostgreSQL + PostGIS" : "PostgreSQL WASM · PostGIS 演示";
}
