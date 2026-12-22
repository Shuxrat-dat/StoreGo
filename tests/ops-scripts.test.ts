import { BACKUP_FILE_RE, binPath, dbConn, dbMode, pgTool, stamp } from "../scripts/ops/lib";

const conn = { host: "localhost", port: "5432", user: "pos", password: "secret", database: "pos" };

describe("настройки подключения к БД", () => {
  it("разбирает MIGRATION_DATABASE_URL, в том числе спецсимволы в пароле", () => {
    expect(dbConn({ MIGRATION_DATABASE_URL: "postgresql://pos:p%40ss%2Fw@db.local:5544/shop" })).toEqual({
      host: "db.local",
      port: "5544",
      user: "pos",
      password: "p@ss/w",
      database: "shop",
    });
    expect(dbConn({ MIGRATION_DATABASE_URL: "postgresql://u:p@localhost/x" }).port).toBe("5432");
    expect(() => dbConn({})).toThrow(/MIGRATION_DATABASE_URL/);
  });

  it("режим по умолчанию — docker, native включается явно", () => {
    expect(dbMode({})).toBe("docker");
    expect(dbMode({ DB_MODE: "native" })).toBe("native");
    expect(dbMode({ DB_MODE: "что-то" })).toBe("docker");
  });
});

describe("команды PostgreSQL по режимам", () => {
  it("docker: через docker compose exec, пароль не попадает в аргументы", () => {
    const spec = pgTool("pg_dump", ["-Fc", "-d", "pos"], conn, { DB_MODE: "docker" });
    expect(spec.cmd).toBe("docker");
    expect(spec.args).toEqual(["compose", "exec", "-T", "postgres", "pg_dump", "-U", "pos", "-Fc", "-d", "pos"]);
    expect(spec.args.join(" ")).not.toContain("secret");
  });

  it("native: инструмент из PATH или PG_BIN_DIR, пароль только в PGPASSWORD", () => {
    const a = pgTool("psql", ["-d", "pos"], conn, { DB_MODE: "native" });
    expect(a.cmd).toBe("psql");
    expect(a.args).toEqual(["--host", "localhost", "--port", "5432", "--username", "pos", "-d", "pos"]);
    expect(a.env.PGPASSWORD).toBe("secret");
    expect(a.args.join(" ")).not.toContain("secret");
    const b = pgTool("pg_dump", [], conn, { DB_MODE: "native", PG_BIN_DIR: "C:\\pg\\bin" });
    expect(b.cmd).toMatch(/pg_dump$/);
    expect(b.cmd).toContain("pg");
  });
});

describe("имена файлов копий", () => {
  it("stamp: ГГГГММДД-ЧЧММСС; шаблон принимает только свои файлы", () => {
    expect(stamp(new Date(2026, 9, 24, 3, 5, 9))).toBe("20261024-030509");
    expect(BACKUP_FILE_RE.test("pos-20261024-030509.dump")).toBe(true);
    expect(BACKUP_FILE_RE.test("pos-20261024-030509.dump.partial")).toBe(false);
    expect(BACKUP_FILE_RE.test("notes.dump")).toBe(false);
    expect(BACKUP_FILE_RE.test("../pos-20261024-030509.dump")).toBe(false);
  });
});

describe("пути к командам пакетов", () => {
  it("next, prisma и tsx находятся в node_modules", () => {
    for (const [pkg, bin] of [["next", "next"], ["prisma", "prisma"], ["tsx", "tsx"]] as const) {
      expect(binPath(pkg, bin)).toContain("node_modules");
    }
    expect(() => binPath("next", "нет-такой-команды")).toThrow(/нет команды/);
  });
});
