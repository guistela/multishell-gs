import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { ipcHandles, claude, spaceA, spacesRoot, spawnPlanFor, secrets } = vi.hoisted(() => {
  const claude = {
    id: "pv-claude", name: "Claude Code", executable: "claude", args: [] as string[], bypass_args: ["--dangerously-skip-permissions"],
    config_env_key: "CLAUDE_CONFIG_DIR", extra_env: [] as any[], icon: "sparkles", resume_args: ["--continue"],
  };
  const security = { load_user_shell_profile: false, share_keychain: false, share_ssh: false, share_git_config: false, inherit_process_env: false };
  const spaceA = { id: "sp-a", name: "Pessoal", color_hex: "#ff0000", directory_name: "personal", custom_env: [] as any[], security, created_at: "2026-01-01T00:00:00Z" };
  return {
    ipcHandles: new Map<string, (e: unknown, args: unknown) => unknown>(),
    claude,
    spaceA,
    spacesRoot: `${process.env.TMPDIR ?? "/tmp"}/multishell-handlers-root`,
    spawnPlanFor: vi.fn(async (space: any, provider: any, cwd: string | null): Promise<any> => ({
      shell: "/bin/zsh", shell_args: [], cwd, inherit_env: false, secret_keys: [],
      env: { HOME: `/root/${space.directory_name}`, ...(provider ? { PROVIDER: provider.id } : {}) } as Record<string, string>,
    })),
    secrets: new Map<string, string>(),
  };
});

vi.mock("electron", () => ({
  ipcMain: { handle: (name: string, fn: (e: unknown, args: unknown) => unknown) => ipcHandles.set(name, fn) },
  shell: { openPath: vi.fn(async () => "") },
  app: { getPath: () => "/tmp/unused", getVersion: () => "0.0.0" },
}));

vi.mock("../provider", () => ({
  presets: () => [claude],
  commandLine: (p: any, bypass: boolean) => [p.executable, ...p.args, ...(bypass ? p.bypass_args : [])].join(" "),
  resumeLine: (p: any, bypass: boolean) => [p.executable, ...p.args, ...p.resume_args, ...(bypass ? p.bypass_args : [])].join(" "),
  normalizeProvider: (p: any) => ({ ...p, name: String(p.name ?? "").trim(), executable: String(p.executable ?? "").trim(), resume_args: p.resume_args ?? [] }),
  slug: (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
}));

vi.mock("../space", () => ({
  defaultSpaces: () => [spaceA],
  makeDirectoryName: (name: string, existing: string[]) => {
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    let out = base;
    for (let i = 2; existing.includes(out); i++) out = `${base}-${i}`;
    return out;
  },
  spaceRoot: (s: any) => `${spacesRoot}/${s.directory_name}`,
  normalizeSpace: (s: any) => ({ ...s, custom_env: s.custom_env ?? [], base_path: s.base_path ?? null }),
  realHome: () => "/Users/fulano",
  dedupePathList: (entries: string[]) => [...new Set(entries.map((e) => e.trim()).filter(Boolean))],
  secretEnvKeys: (space: any, provider: any) => [
    ...(space.custom_env ?? []), ...(provider?.extra_env ?? []),
  ].filter((v: any) => v.is_secret).map((v: any) => v.key),
  spawnPlanFor,
}));

vi.mock("../secrets", () => ({
  secretGetValue: (sid: string, key: string) => secrets.get(`${sid}:${key}`) ?? null,
  secretSet: (sid: string, key: string, v: string) => void secrets.set(`${sid}:${key}`, v),
  secretDelete: (sid: string, key: string) => void secrets.delete(`${sid}:${key}`),
}));
vi.mock("../migration", () => ({
  migrateFromSwift: vi.fn(async (dir: string) => ({ spaces: 0, providers: 0, sessions: 0, notes: [dir] })),
}));

import { COMMANDS } from "../ipc";
import { Store } from "../store";
import { createHandlers, registerHandlers, type Handlers } from "../handlers";
import { assertWorkDir } from "../snapshot";
import { NotificationCenter } from "../notifications";

let dir: string;
let h: Handlers;
const ctx = { sender: { send: vi.fn() } };
const openPath = vi.fn(async () => "");
const call = (name: keyof Handlers, args: Record<string, unknown> = {}) => h[name](args, ctx);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "multishell-handlers-"));
  secrets.clear();
  h = createHandlers({ store: new Store(dir), pty: { spawn: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn(), cwd: vi.fn(async () => "/x") } as any, userDataDir: dir, openPath });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("registerHandlers", () => {
  it("registra todos os commands do contrato em ipcMain.handle", () => {
    ipcHandles.clear();
    registerHandlers({ store: new Store(dir), pty: {} as any, userDataDir: dir });
    for (const c of COMMANDS) expect(ipcHandles.has(c), c).toBe(true);
    expect(ipcHandles.size).toBe(COMMANDS.length);
  });
});

describe("store_*", () => {
  it("round-trip", async () => {
    expect(await call("store_get", { name: "ui-state" })).toBeNull();
    await call("store_set", { name: "ui-state", value: { a: 1 } });
    expect(await call("store_get", { name: "ui-state" })).toEqual({ a: 1 });
  });
});

describe("providers", () => {
  it("providers_list devolve presets quando vazio e persiste", async () => {
    expect(await call("providers_list")).toEqual([claude]);
    expect(new Store(dir).get("providers")).toEqual([claude]);
  });

  it("provider_save adiciona, atualiza e limpa segredos", async () => {
    const p = { ...claude, id: "pv-2", name: "Codex", executable: "codex", extra_env: [{ key: "T", value: "x", is_secret: true }] };
    const saved: any = await call("provider_save", { provider: p });
    expect(saved.extra_env[0].value).toBe("");
    expect((await call("providers_list")) as any[]).toHaveLength(2);
    await call("provider_save", { provider: { ...p, name: "Codex 2" } });
    const list = (await call("providers_list")) as any[];
    expect(list).toHaveLength(2);
    expect(list[1].name).toBe("Codex 2");
    await call("provider_delete", { providerId: "pv-2" });
    expect((await call("providers_list")) as any[]).toHaveLength(1);
  });

  it("provider_save rejeita nome e executável vazios", async () => {
    await expect(async () => call("provider_save", { provider: { ...claude, name: " " } })).rejects.toThrow(/nome/);
    await expect(async () => call("provider_save", { provider: { ...claude, executable: "" } })).rejects.toThrow(/execut/);
  });

  it("provider_command_line e provider_resume_line", async () => {
    expect(await call("provider_command_line", { provider: claude, bypass: true })).toBe("claude --dangerously-skip-permissions");
    expect(await call("provider_resume_line", { provider: claude, bypass: false })).toBe("claude --continue");
    expect(await call("provider_presets")).toEqual([claude]);
  });
});

describe("spaces", () => {
  it("spaces_list devolve defaultSpaces quando vazio", async () => {
    expect(await call("spaces_list")).toEqual([spaceA]);
  });

  it("space_save gera directory_name (slug) quando vazio e evita colisão", async () => {
    const saved: any = await call("space_save", { space: { ...spaceA, id: "sp-b", name: "Pessoal", directory_name: "" } });
    expect(saved.directory_name).toBe("pessoal");
    const again: any = await call("space_save", { space: { ...spaceA, id: "sp-c", name: "Pessoal", directory_name: "" } });
    expect(again.directory_name).toBe("pessoal-2");
    expect((await call("spaces_list")) as any[]).toHaveLength(3);
  });

  it("space_save mantém directory_name ao renomear e limpa segredos", async () => {
    await call("spaces_list");
    const saved: any = await call("space_save", {
      space: { ...spaceA, name: "Novo nome", directory_name: "", custom_env: [{ key: "TOKEN", value: "abc", is_secret: true }, { key: "A", value: "1", is_secret: false }] },
    });
    expect(saved.directory_name).toBe("personal");
    expect(saved.custom_env).toEqual([{ key: "TOKEN", value: "", is_secret: true }, { key: "A", value: "1", is_secret: false }]);
    expect((await call("spaces_list")) as any[]).toHaveLength(1);
  });

  it("space_save rejeita nome vazio", async () => {
    await expect(async () => call("space_save", { space: { ...spaceA, name: "" } })).rejects.toThrow(/nome/);
  });

  it("space_delete remove sem apagar pasta", async () => {
    await call("space_delete", { spaceId: "sp-a" });
    // Lista vazia volta aos padrões (mesmo comportamento do Rust).
    expect(new Store(dir).get("spaces")).toEqual([]);
  });

  it("spaces_reorder grava a ordem pedida e mantém os ids que faltam no fim", async () => {
    const store = new Store(dir);
    store.set("spaces", [{ ...spaceA, id: "a" }, { ...spaceA, id: "b" }, { ...spaceA, id: "c" }]);
    h = createHandlers({ store, pty: {} as any, userDataDir: dir, openPath });
    const out = (await call("spaces_reorder", { ids: ["c", "a", "x"] })) as any[];
    expect(out.map((s) => s.id)).toEqual(["c", "a", "b"]);
    expect((store.get("spaces") as any[]).map((s) => s.id)).toEqual(["c", "a", "b"]);
  });

  it("spaces_reorder rejeita ids que não são lista", async () => {
    await expect(async () => call("spaces_reorder", { ids: "a" })).rejects.toThrow(/ids/);
  });

  it("space_open_folder abre spaceRoot", async () => {
    await call("space_open_folder", { spaceId: "sp-a" });
    expect(openPath).toHaveBeenCalledWith(`${spacesRoot}/personal`);
    rmSync(spacesRoot, { recursive: true, force: true });
  });

  it("path_open abre a pasta pedida", async () => {
    await call("path_open", { path: dir });
    // `realpath` assíncrono: no Windows ele expande o nome curto 8.3, o síncrono não.
    expect(openPath).toHaveBeenCalledWith(await realpath(dir));
  });

  // O cwd da sessão vem do OSC 7, que qualquer saída de terminal pode emitir.
  it("path_open recusa arquivo: OSC 7 forjado não vira execução via LaunchServices", async () => {
    const arquivo = join(dir, "pwn.command");
    writeFileSync(arquivo, "#!/bin/sh\necho pwn\n");
    await expect(async () => call("path_open", { path: arquivo })).rejects.toThrow(/pasta/i);
    expect(openPath).not.toHaveBeenCalled();
  });

  it("path_open recusa caminho relativo e pasta inexistente", async () => {
    await expect(async () => call("path_open", { path: "relativo/x" })).rejects.toThrow();
    await expect(async () => call("path_open", { path: join(dir, "nao-existe") })).rejects.toThrow();
    expect(openPath).not.toHaveBeenCalled();
  });

  it("path_open_editor abre a pasta no VS Code pelo dep injetado", async () => {
    const openEditor = vi.fn(async () => "");
    h = createHandlers({ store: new Store(dir), pty: {} as any, userDataDir: dir, openPath, openEditor });
    await call("path_open_editor", { path: dir });
    expect(openEditor).toHaveBeenCalledWith(await realpath(dir));
    expect(openPath).not.toHaveBeenCalled();
  });

  it("path_open_editor recusa arquivo e pasta inexistente, e repassa erro do editor", async () => {
    const openEditor = vi.fn(async () => "VS Code não encontrado");
    h = createHandlers({ store: new Store(dir), pty: {} as any, userDataDir: dir, openPath, openEditor });
    const arquivo = join(dir, "pwn.command");
    writeFileSync(arquivo, "#!/bin/sh\necho pwn\n");
    await expect(async () => call("path_open_editor", { path: arquivo })).rejects.toThrow(/pasta/i);
    await expect(async () => call("path_open_editor", { path: join(dir, "nao-existe") })).rejects.toThrow();
    expect(openEditor).not.toHaveBeenCalled();
    await expect(async () => call("path_open_editor", { path: dir })).rejects.toThrow(/VS Code/);
  });

  it("clipboard_image_save grava o PNG do clipboard em <userData>/clipboard e devolve o caminho", async () => {
    const readClipboardImage = vi.fn(async () => Buffer.from("png"));
    h = createHandlers({ store: new Store(dir), pty: {} as any, userDataDir: dir, openPath, readClipboardImage });
    const path = (await call("clipboard_image_save")) as string;
    expect(path.startsWith(join(dir, "clipboard"))).toBe(true);
    expect(path.endsWith(".png")).toBe(true);
    expect(readFileSync(path)).toEqual(Buffer.from("png"));
  });

  it("clipboard_image_save devolve null sem imagem no clipboard", async () => {
    h = createHandlers({ store: new Store(dir), pty: {} as any, userDataDir: dir, openPath, readClipboardImage: async () => null });
    expect(await call("clipboard_image_save")).toBeNull();
  });

  it("image_save grava a imagem arrastada sem caminho e devolve o caminho", async () => {
    const path = (await call("image_save", { data: new Uint8Array([1, 2, 3]), mime: "image/webp" })) as string;
    expect(path.startsWith(join(dir, "clipboard"))).toBe(true);
    expect(path.endsWith(".webp")).toBe(true);
    expect([...readFileSync(path)]).toEqual([1, 2, 3]);
  });

  it("image_save recusa dado inválido e tipo que não é imagem", async () => {
    await expect(async () => call("image_save", { data: "abc", mime: "image/png" })).rejects.toThrow();
    await expect(async () => call("image_save", { data: new Uint8Array([1]), mime: "text/html" })).rejects.toThrow(/suportado/);
  });

  it("space_spawn_plan resolve espaço e provider e repassa cwd", async () => {
    const plan: any = await call("space_spawn_plan", { spaceId: "sp-a", providerId: "pv-claude", cwd: "/tmp" });
    expect(plan.cwd).toBe("/tmp");
    expect(plan.env.PROVIDER).toBe("pv-claude");
    expect(spawnPlanFor).toHaveBeenCalledWith(spaceA, claude, "/tmp", null, null);
    await expect(async () => call("space_spawn_plan", { spaceId: "nope", providerId: null, cwd: null })).rejects.toThrow(/espaço/);
    await expect(async () => call("space_spawn_plan", { spaceId: "sp-a", providerId: "nope", cwd: null })).rejects.toThrow(/provider/);
  });

  it("space_spawn_plan repassa o default_cwd das configurações do terminal", async () => {
    const store = new Store(dir);
    store.set("settings", { shell: null, default_cwd: "/Users/gs/dev", font_family: "Menlo", font_size: 13, theme: "dark", language: "pt-BR" });
    h = createHandlers({ store, pty: {} as any, userDataDir: dir, openPath });
    await call("space_spawn_plan", { spaceId: "sp-a", providerId: null, cwd: null });
    expect(spawnPlanFor).toHaveBeenLastCalledWith(spaceA, null, null, "/Users/gs/dev", null);
  });

  it("space_spawn_plan repassa o shell das configurações", async () => {
    const store = new Store(dir);
    store.set("settings", { shell: "git-bash", default_cwd: null, font_family: "Menlo", font_size: 13, theme: "dark", language: "pt-BR" });
    h = createHandlers({ store, pty: {} as any, userDataDir: dir, openPath });
    await call("space_spawn_plan", { spaceId: "sp-a", providerId: null, cwd: null });
    expect(spawnPlanFor).toHaveBeenLastCalledWith(spaceA, null, null, null, "git-bash");
  });
});

describe("secrets e migração", () => {
  it("secret_set/get/delete", async () => {
    expect(await call("secret_get", { spaceId: "sp-a", key: "T" })).toBeNull();
    await call("secret_set", { spaceId: "sp-a", key: "T", value: "v" });
    expect(await call("secret_get", { spaceId: "sp-a", key: "T" })).toBe("v");
    await call("secret_delete", { spaceId: "sp-a", key: "T" });
    expect(await call("secret_get", { spaceId: "sp-a", key: "T" })).toBeNull();
  });

  it("migrate_from_swift usa userDataDir", async () => {
    const r: any = await call("migrate_from_swift");
    expect(r.notes).toEqual([dir]);
  });
});

describe("guardrail de comandos destrutivos", () => {
  const space = {
    id: "sp-guard", name: "Guardado", color_hex: "#fff", directory_name: "guardado", custom_env: [], created_at: "2026-01-01T00:00:00Z",
    security: { load_user_shell_profile: false, share_keychain: false, share_ssh: false, share_git_config: false, inherit_process_env: false, block_destructive_commands: true },
  };
  const makeHandlers = (pty: Record<string, unknown>) => {
    const store = new Store(dir);
    store.set("spaces", [space]);
    store.set("ui-state", { sessions: [{ id: "s1", space_id: space.id }], selectedSessionId: "s1" });
    return createHandlers({ store, pty: pty as any, userDataDir: dir, openPath });
  };

  it("barra o Enter do comando destrutivo e avisa no terminal", async () => {
    const pty = { spawn: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn(), notify: vi.fn(), cwd: vi.fn(async () => "/x") };
    h = makeHandlers(pty);
    await call("pty_write", { sessionId: "s1", data: "rm -rf /" });
    await call("pty_write", { sessionId: "s1", data: "\r" });
    expect(pty.write).toHaveBeenLastCalledWith("s1", "\x15");
    expect(pty.notify).toHaveBeenCalledWith("s1", expect.stringContaining("Remoção recursiva"));
  });

  it("passa a bloquear assim que o espaço liga o guardrail, sem reiniciar", async () => {
    const pty = { spawn: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn(), notify: vi.fn(), cwd: vi.fn(async () => "/x") };
    const store = new Store(dir);
    const off = { ...space, security: { ...space.security, block_destructive_commands: false } };
    store.set("spaces", [off]);
    store.set("ui-state", { sessions: [{ id: "s1", space_id: space.id }], selectedSessionId: "s1" });
    h = createHandlers({ store, pty: pty as any, userDataDir: dir, openPath });

    await call("pty_write", { sessionId: "s1", data: "rm -rf /\r" });
    expect(pty.notify).not.toHaveBeenCalled();

    await call("space_save", { space: { ...off, security: { ...off.security, block_destructive_commands: true } } });
    await call("pty_write", { sessionId: "s1", data: "rm -rf /" });
    await call("pty_write", { sessionId: "s1", data: "\r" });
    expect(pty.notify).toHaveBeenCalled();
  });

  it("deixa passar comando comum com o guardrail ligado", async () => {
    const pty = { spawn: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn(), notify: vi.fn(), cwd: vi.fn(async () => "/x") };
    h = makeHandlers(pty);
    await call("pty_write", { sessionId: "s1", data: "git status\r" });
    expect(pty.write).toHaveBeenCalledWith("s1", "git status\r");
    expect(pty.notify).not.toHaveBeenCalled();
  });

  it("não filtra nada quando o espaço não liga o guardrail", async () => {
    const pty = { spawn: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn(), notify: vi.fn(), cwd: vi.fn(async () => "/x") };
    const store = new Store(dir);
    store.set("spaces", [{ ...space, security: { ...space.security, block_destructive_commands: false } }]);
    store.set("ui-state", { sessions: [{ id: "s1", space_id: space.id }], selectedSessionId: "s1" });
    h = createHandlers({ store, pty: pty as any, userDataDir: dir, openPath });
    await call("pty_write", { sessionId: "s1", data: "rm -rf /\r" });
    expect(pty.write).toHaveBeenCalledWith("s1", "rm -rf /\r");
    expect(pty.notify).not.toHaveBeenCalled();
  });
});

describe("auth_sessions", () => {
  it("consulta as CLIs no ambiente isolado do espaço", async () => {
    process.env.GH_TOKEN = "token-do-host";
    try {
      const listAuth = vi.fn(async (_opts: any) => [
        { id: "gh", name: "GitHub CLI", installed: true, logged_in: true, account: "guistela", detail: null, login_command: "gh auth login", logout_command: "gh auth logout" },
      ]);
      h = createHandlers({ store: new Store(dir), pty: {} as any, userDataDir: dir, openPath, listAuth });

      const res: any = await call("auth_sessions", { spaceId: spaceA.id });
      expect(res[0].account).toBe("guistela");

      const passed = listAuth.mock.calls[0][0] as any;
      expect(passed.env.GH_TOKEN).toBeUndefined();
      expect(passed.env.HOME).toContain("personal");
    } finally {
      delete process.env.GH_TOKEN;
    }
  });

  it("espaço inexistente falha com mensagem clara", async () => {
    h = createHandlers({ store: new Store(dir), pty: {} as any, userDataDir: dir, openPath });
    await expect(call("auth_sessions", { spaceId: "sumiu" })).rejects.toThrow(/espaço não existe/i);
  });
});

describe("mcp_*", () => {
  const servers = [
    { id: "1", name: "sqlite", command: "uvx", args: ["mcp-server-sqlite"], enabled: true },
    { id: "2", name: "off", command: "npx", args: [], enabled: false },
  ];

  it("mcp_list devolve lista vazia quando o espaço nunca salvou", async () => {
    expect(await call("mcp_list", { spaceId: spaceA.id })).toEqual([]);
  });

  it("mcp_save persiste a lista e grava o manifesto, devolvendo o caminho", async () => {
    const res: any = await call("mcp_save", { spaceId: spaceA.id, servers });
    expect(res.path.endsWith(".mcp.json")).toBe(true);
    expect(await call("mcp_list", { spaceId: spaceA.id })).toEqual(servers);

    const manifest = JSON.parse(readFileSync(res.path, "utf8"));
    expect(Object.keys(manifest.mcpServers)).toEqual(["sqlite"]);
  });

  it("mcp_save recusa servidor sem nome ou sem comando", async () => {
    await expect(call("mcp_save", { spaceId: spaceA.id, servers: [{ id: "x", name: "", command: "uvx", args: [], enabled: true }] }))
      .rejects.toThrow(/nome/i);
    await expect(call("mcp_save", { spaceId: spaceA.id, servers: [{ id: "x", name: "s", command: "  ", args: [], enabled: true }] }))
      .rejects.toThrow(/comando/i);
  });

  it("mcp_save recusa nomes repetidos: o manifesto perderia um servidor", async () => {
    const dup = [
      { id: "1", name: "same", command: "a", args: [], enabled: true },
      { id: "2", name: "same", command: "b", args: [], enabled: true },
    ];
    await expect(call("mcp_save", { spaceId: spaceA.id, servers: dup })).rejects.toThrow(/repetido|duplicad/i);
  });
});

describe("pty e util", () => {
  it("pty_* repassa args no formato do api.ts", async () => {
    const pty = { spawn: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn(), cwd: vi.fn(async () => "/x") };
    h = createHandlers({ store: new Store(dir), pty: pty as any, userDataDir: dir, openPath });
    const req = { session_id: "s1", shell: "/bin/sh" };
    await call("pty_spawn", { req });
    // O main normaliza o env para injetar os segredos do espaço.
    expect(pty.spawn).toHaveBeenCalledWith({ webContents: ctx.sender }, { ...req, env: {} });
    await call("pty_write", { sessionId: "s1", data: [104, 105] });
    expect(pty.write).toHaveBeenCalledWith("s1", [104, 105]);
    await call("pty_resize", { sessionId: "s1", cols: 80, rows: 24 });
    expect(pty.resize).toHaveBeenCalledWith("s1", 80, 24);
    await call("pty_kill", { sessionId: "s1" });
    expect(pty.kill).toHaveBeenCalledWith("s1");
    expect(await call("pty_cwd", { sessionId: "s1" })).toBe("/x");
  });

  it("shell_options devolve o shell padrão e o Git Bash detectado", async () => {
    const opts: any = await call("shell_options");
    expect(typeof opts.default).toBe("string");
    expect(opts.git_bash === null || typeof opts.git_bash === "string").toBe(true);
  });

  it("default_shell devolve string e log_front escreve em console.error", async () => {
    expect(typeof (await call("default_shell"))).toBe("string");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await call("log_front", { level: "error", message: "boom" });
    expect(spy).toHaveBeenCalledWith("[front:error] boom");
    spy.mockRestore();
  });
});

describe("fase 8 — janelas destacadas", () => {
  const windows = {
    dropTarget: vi.fn(() => ({ action: "none", point: { x: 1500, y: 200 } })),
    openDetached: vi.fn(),
    reattach: vi.fn(),
    roleOf: vi.fn((wc: any) => (wc.id === 7 ? { role: "detached", session_id: "s7" } : { role: "main" })),
  };
  const broadcast = vi.fn();
  const pty = { spawn: vi.fn(() => ({ attached: false })), attach: vi.fn(() => new Uint8Array([1, 2])), write: vi.fn(), resize: vi.fn(), kill: vi.fn(), cwd: vi.fn(async () => "/x") };

  beforeEach(() => {
    vi.clearAllMocks();
    h = createHandlers({ store: new Store(dir), pty: pty as any, userDataDir: dir, openPath, windows: windows as any, broadcast });
  });

  it("pty_spawn devolve o objeto do contrato", async () => {
    const req = { session_id: "s1", shell: "/bin/sh" };
    expect(await call("pty_spawn", { req })).toEqual({ attached: false });
    pty.spawn.mockReturnValueOnce({ attached: true, replay: new Uint8Array([9]) } as any);
    expect(await call("pty_spawn", { req })).toEqual({ attached: true, replay: new Uint8Array([9]) });
  });

  it("pty_attach registra o sender e devolve o replay", async () => {
    expect(await call("pty_attach", { sessionId: "s1" })).toEqual(new Uint8Array([1, 2]));
    expect(pty.attach).toHaveBeenCalledWith("s1", ctx.sender);
    await expect(async () => call("pty_attach", { sessionId: "" })).rejects.toThrow(/session_id/);
  });

  it("session_detach e session_reattach delegam ao WindowManager", async () => {
    await call("session_detach", { sessionId: "s1" });
    expect(windows.openDetached).toHaveBeenCalledWith("s1");
    await call("session_reattach", { sessionId: "s1" });
    expect(windows.reattach).toHaveBeenCalledWith("s1");
  });

  it("window_role devolve o papel da janela chamadora", async () => {
    expect(await call("window_role")).toEqual({ role: "main" });
    expect(await h.window_role({}, { sender: { id: 7, send: vi.fn() } })).toEqual({ role: "detached", session_id: "s7" });
  });

  it("store_set emite store-changed para as outras janelas", async () => {
    await call("store_set", { name: "ui-state", value: { a: 1 } });
    expect(broadcast).toHaveBeenCalledWith("store-changed", { name: "ui-state" }, ctx.sender);
  });

  it("sem WindowManager, detach falha com erro claro", async () => {
    h = createHandlers({ store: new Store(dir), pty: pty as any, userDataDir: dir, openPath });
    await expect(async () => call("session_detach", { sessionId: "s1" })).rejects.toThrow(/janela/);
    expect(await call("window_role")).toEqual({ role: "main" });
  });
});


describe("session_drop persistence", () => {
  const ui = { sessions: [{ id: "s1", space_id: "sp-a", detached: false }, { id: "s2", space_id: "sp-b", detached: false }], selectedSessionId: "s2" };
  function setup(action: "detach" | "reattach" | "none") {
    const store = new Store(dir);
    store.set("ui-state", ui);
    const windows = { dropTarget: vi.fn(() => ({ action, point: { x: 1500, y: 200 } })), openDetached: vi.fn(), reattach: vi.fn(), roleOf: vi.fn() };
    const broadcast = vi.fn();
    const pty = { kill: vi.fn() };
    h = createHandlers({ store, windows: windows as any, pty: pty as any, broadcast, userDataDir: dir, openPath });
    return { store, windows, broadcast, pty };
  }
  it("persists detached before the new renderer loads and broadcasts to both windows", () => {
    const { store, windows, broadcast, pty } = setup("detach");
    windows.openDetached.mockImplementation(() => {
      expect(store.get<any>("ui-state").sessions[0].detached).toBe(true);
    });
    expect(call("session_drop", { sessionId: "s1" })).toBe("detach");
    expect(windows.openDetached).toHaveBeenCalledWith("s1", { x: 1500, y: 200 });
    expect(broadcast).toHaveBeenCalledWith("store-changed", { name: "ui-state" });
    expect(pty.kill).not.toHaveBeenCalled();
  });
  it("returns to the original space, selects it, and leaves other sessions intact", () => {
    const { store, windows } = setup("reattach");
    expect(call("session_drop", { sessionId: "s1" })).toBe("reattach");
    expect(store.get("ui-state")).toEqual({ ...ui, selectedSessionId: "s1" });
    expect(windows.reattach).toHaveBeenCalledWith("s1");
  });
  it("no-op drops leave windows and storage unchanged", () => {
    const { store, windows, broadcast } = setup("none");
    expect(call("session_drop", { sessionId: "s1" })).toBe("none");
    expect(store.get("ui-state")).toEqual(ui);
    expect(windows.openDetached).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
  });
  it("rolls back if window creation fails and rejects missing sessions", () => {
    const { store, windows } = setup("detach");
    windows.openDetached.mockImplementation(() => { throw new Error("failed"); });
    expect(() => call("session_drop", { sessionId: "s1" })).toThrow("failed");
    expect(store.get("ui-state")).toEqual(ui);
    expect(() => call("session_drop", { sessionId: "missing" })).toThrow("sessão não existe");
  });
});


describe("base folder handlers", () => {
  it("validates and persists the chosen base folder", () => {
    const saved = call("space_save", { space: { ...spaceA, base_path: dir } });
    expect(saved).toMatchObject({ base_path: dir });
    expect(() => call("space_save", { space: { ...spaceA, base_path: "relative/path" } })).toThrow(/pasta base/);
    expect(() => call("space_save", { space: { ...spaceA, base_path: join(dir, "missing") } })).toThrow(/pasta base/);
  });
  it("returns native dialog selection or cancellation", async () => {
    const pickDirectory = vi.fn(async () => dir as string | null);
    h = createHandlers({ store: new Store(dir), pty: {} as any, userDataDir: dir, openPath, pickDirectory });
    expect(await call("directory_pick", { defaultPath: dir })).toBe(dir);
    expect(pickDirectory).toHaveBeenCalledWith(dir, ctx.sender);
    pickDirectory.mockResolvedValue(null);
    expect(await call("directory_pick")).toBeNull();
  });
});

describe("session_metrics: memória por sessão", () => {
  const stats = [
    { session_id: "s1", pid: 100, bytes_in: 1, bytes_out: 2, started_at: "2026-01-01T00:00:00.000Z" },
    { session_id: "s2", pid: 200, bytes_in: 3, bytes_out: 4, started_at: "2026-01-01T00:00:00.000Z" },
  ];

  it("anexa a memória da árvore de processos de cada sessão", async () => {
    const readMemory = vi.fn(async () => ({ memory: { 100: 50 * 1024 * 1024, 200: 8 * 1024 * 1024 }, cpu: { 100: 42, 200: 0 } }));
    const pty = { allStats: vi.fn(() => stats), stats: vi.fn() };
    h = createHandlers({ store: new Store(dir), pty: pty as any, userDataDir: dir, openPath, readMemory });

    const res: any = await call("session_metrics");
    expect(readMemory).toHaveBeenCalledWith([100, 200]);
    expect(res[0].memory_bytes).toBe(50 * 1024 * 1024);
    expect(res[1].memory_bytes).toBe(8 * 1024 * 1024);
    expect(res[0].cpu_percent).toBe(42);
  });

  it("sessão sem leitura de memória vem com o campo nulo, sem quebrar", async () => {
    const readMemory = vi.fn(async () => ({ memory: {}, cpu: {} }));
    const pty = { allStats: vi.fn(() => stats), stats: vi.fn() };
    h = createHandlers({ store: new Store(dir), pty: pty as any, userDataDir: dir, openPath, readMemory });

    const res: any = await call("session_metrics");
    expect(res[0].memory_bytes).toBeNull();
    expect(res[0].cpu_percent).toBeNull();
  });
});

describe("session_metrics", () => {
  const stats = [
    { session_id: "s1", pid: 11, bytes_in: 10, bytes_out: 200, started_at: "2026-01-01T00:00:00.000Z" },
    { session_id: "s2", pid: 12, bytes_in: 3, bytes_out: 7, started_at: "2026-01-01T00:01:00.000Z" },
  ];
  const ptyMock = () => ({
    allStats: vi.fn(() => stats),
    stats: vi.fn((id: string) => stats.find((s) => s.session_id === id) ?? null),
  });

  it("sem sessionId devolve as métricas de todas as sessões vivas", async () => {
    const pty = ptyMock();
    h = createHandlers({ store: new Store(dir), pty: pty as any, userDataDir: dir, openPath });
    expect(await call("session_metrics")).toEqual(stats.map((s) => ({ ...s, memory_bytes: null, cpu_percent: null })));
  });

  it("com sessionId devolve só a sessão pedida", async () => {
    const pty = ptyMock();
    h = createHandlers({ store: new Store(dir), pty: pty as any, userDataDir: dir, openPath });
    expect(await call("session_metrics", { sessionId: "s2" })).toEqual([{ ...stats[1], memory_bytes: null, cpu_percent: null }]);
  });

  it("sessão inexistente devolve lista vazia", async () => {
    const pty = ptyMock();
    h = createHandlers({ store: new Store(dir), pty: pty as any, userDataDir: dir, openPath });
    expect(await call("session_metrics", { sessionId: "sumiu" })).toEqual([]);
  });
});

describe("snapshots", () => {
  const meta = { id: "snap-1", spaceId: "sp-a", timestamp: "2026-01-01T00:00:00.000Z", label: "antes", fileCount: 1 };
  let work: string;
  let snapshots: any;
  let collectGitFiles: any;

  beforeEach(() => {
    work = realpathSync(mkdtempSync(join(tmpdir(), "multishell-snapwork-")));
    snapshots = {
      createSnapshot: vi.fn(async () => meta),
      listSnapshots: vi.fn(async () => [meta]),
      restoreSnapshot: vi.fn(async () => ({ id: "snap-1", cwd: work, restored: 1, files: ["a.ts"] })),
      deleteSnapshot: vi.fn(async () => {}),
    };
    collectGitFiles = vi.fn(async () => ({
      files: [{ relativePath: "a.ts", content: "const a = 1;" }],
      skipped: ["b.png (binário)"],
      truncated: false,
    }));
    h = createHandlers({ store: new Store(dir), pty: {} as any, userDataDir: dir, openPath, snapshots, collectGitFiles });
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  it("snapshot_create captura o git do cwd e devolve o que ficou de fora", async () => {
    const out: any = await call("snapshot_create", { spaceId: "sp-a", label: "antes", cwd: work });
    expect(collectGitFiles.mock.calls[0][0].cwd).toBe(await assertWorkDir(work));
    expect(snapshots.createSnapshot).toHaveBeenCalledWith("sp-a", "antes", [{ relativePath: "a.ts", content: "const a = 1;" }]);
    expect(out.id).toBe("snap-1");
    expect(out.skipped).toEqual(["b.png (binário)"]);
    expect(out.truncated).toBe(false);
  });

  it("snapshot_create recusa cwd relativo ou inexistente sem chamar o git", async () => {
    await expect(async () => call("snapshot_create", { spaceId: "sp-a", label: "x", cwd: "relativo" })).rejects.toThrow(/caminho absoluto/i);
    await expect(async () => call("snapshot_create", { spaceId: "sp-a", label: "x", cwd: "/nao/existe/mesmo-123" })).rejects.toThrow(/não existe/i);
    await expect(async () => call("snapshot_create", { spaceId: "sp-a", label: "x" })).rejects.toThrow();
    expect(collectGitFiles).not.toHaveBeenCalled();
  });

  it("snapshot_create roda o git no ambiente isolado do espaço", async () => {
    process.env.GH_TOKEN = "token-do-host";
    try {
      await call("snapshot_create", { spaceId: "sp-a", label: "x", cwd: work });
      const env = collectGitFiles.mock.calls[0][0].env;
      expect(env.GH_TOKEN).toBeUndefined();
      expect(env.HOME).toContain("personal");
    } finally {
      delete process.env.GH_TOKEN;
    }
  });

  it("snapshot_create rejeita espaço inexistente", async () => {
    await expect(async () => call("snapshot_create", { spaceId: "sumiu", label: "x", cwd: work })).rejects.toThrow(/espaço não existe/i);
  });

  it("snapshot_list devolve os snapshots do espaço", async () => {
    expect(await call("snapshot_list", { spaceId: "sp-a" })).toEqual([meta]);
    expect(snapshots.listSnapshots).toHaveBeenCalledWith("sp-a");
  });

  it("snapshot_restore exige cwd absoluto existente e repassa ao manager", async () => {
    await expect(async () => call("snapshot_restore", { spaceId: "sp-a", snapshotId: "snap-1" })).rejects.toThrow(/pasta/i);
    await expect(async () => call("snapshot_restore", { spaceId: "sp-a", snapshotId: "snap-1", cwd: "relativo" })).rejects.toThrow(/caminho absoluto/i);
    expect(snapshots.restoreSnapshot).not.toHaveBeenCalled();

    const out: any = await call("snapshot_restore", { spaceId: "sp-a", snapshotId: "snap-1", cwd: work });
    // O handler resolve o caminho antes de repassar: no Windows o temp vem em formato curto (RUNNER~1).
    expect(snapshots.restoreSnapshot).toHaveBeenCalledWith("sp-a", "snap-1", await assertWorkDir(work));
    expect(out.restored).toBe(1);
  });

  it("snapshot_delete repassa ao manager", async () => {
    await call("snapshot_delete", { spaceId: "sp-a", snapshotId: "snap-1" });
    expect(snapshots.deleteSnapshot).toHaveBeenCalledWith("sp-a", "snap-1");
    await expect(async () => call("snapshot_delete", { spaceId: "sp-a" })).rejects.toThrow(/snapshot_id/i);
  });
});

describe("segredos não passam pelo renderer", () => {
  const ptySpy = { spawn: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn(), cwd: vi.fn(async () => "/x") };
  const comSegredo = {
    ...spaceA,
    custom_env: [{ key: "API_KEY", value: "", is_secret: true }, { key: "REGIAO", value: "br", is_secret: false }],
  };
  const planoPadrao = spawnPlanFor.getMockImplementation()!;

  beforeEach(() => {
    ptySpy.spawn.mockClear();
    secrets.set("sp-a:API_KEY", "valor-super-secreto");
    // O plano real omite o valor do segredo e só diz qual chave é segredo.
    spawnPlanFor.mockImplementation(async (space: any, _p: any, cwd: string | null) => {
      const env: Record<string, string> = { HOME: `/root/${space.directory_name}` };
      const secret_keys: string[] = [];
      for (const v of space.custom_env ?? []) {
        if (v.is_secret) secret_keys.push(v.key);
        else env[v.key] = v.value;
      }
      return { shell: "/bin/zsh", shell_args: [], cwd, env, inherit_env: false, secret_keys };
    });
    h = createHandlers({ store: new Store(dir), pty: ptySpy as any, userDataDir: dir, openPath });
    h.space_save({ space: comSegredo }, ctx);
  });
  afterEach(() => spawnPlanFor.mockImplementation(planoPadrao));

  it("space_spawn_plan devolve só o nome da chave, nunca o valor", async () => {
    const plan: any = await call("space_spawn_plan", { spaceId: "sp-a", providerId: null, cwd: null });
    expect(plan.env.API_KEY).toBeUndefined();
    expect(JSON.stringify(plan)).not.toContain("valor-super-secreto");
    expect(plan.secret_keys).toEqual(["API_KEY"]);
    expect(plan.env.REGIAO).toBe("br");
  });

  it("pty_spawn resolve o segredo no main antes de criar o shell", async () => {
    const plan: any = await call("space_spawn_plan", { spaceId: "sp-a", providerId: null, cwd: null });
    await call("pty_spawn", { req: { ...plan, session_id: "s1", space_id: "sp-a" } });
    const enviado = ptySpy.spawn.mock.calls[0][1];
    expect(enviado.env.API_KEY).toBe("valor-super-secreto");
    expect(enviado.env.REGIAO).toBe("br");
  });

  it("o main só injeta o que o espaço declarou como segredo", async () => {
    secrets.set("sp-a:NAO_DECLARADO", "outro-segredo");
    await call("pty_spawn", { req: { session_id: "s2", space_id: "sp-a", shell: "/bin/zsh", env: {} } });
    const enviado = ptySpy.spawn.mock.calls[0][1];
    expect(enviado.env.API_KEY).toBe("valor-super-secreto");
    expect(enviado.env.NAO_DECLARADO).toBeUndefined();
  });

  it("sessão sem space_id continua funcionando (shell simples)", async () => {
    await call("pty_spawn", { req: { session_id: "s3", shell: "/bin/zsh", env: { A: "1" } } });
    expect(ptySpy.spawn.mock.calls[0][1].env).toEqual({ A: "1" });
  });
});

describe("aviso de nova versão", () => {
  const release = {
    tag_name: "v0.9.0", html_url: "https://github.com/guistela/multishell-gs/releases/tag/v0.9.0", draft: false, prerelease: false,
    assets: [{ name: "Multishell-0.9.0-mac-arm64.dmg", browser_download_url: "https://github.com/guistela/multishell-gs/releases/download/v0.9.0/Multishell-0.9.0-mac-arm64.dmg" }],
  };
  const openExternal = vi.fn(async () => {});
  const make = (fetchRelease: () => Promise<unknown>) =>
    createHandlers({ store: new Store(dir), pty: {} as any, userDataDir: dir, openPath, openExternal, fetchRelease, appVersion: "0.1.11", platform: "darwin", arch: "arm64" });

  it("update_check devolve a versão nova com o instalador certo", async () => {
    h = make(async () => release);
    expect(await call("update_check")).toEqual({
      version: "0.9.0",
      download_url: release.assets[0].browser_download_url,
      release_url: release.html_url,
    });
  });

  it("update_check engole erro de rede e devolve null", async () => {
    h = make(async () => { throw new Error("offline"); });
    expect(await call("update_check")).toBeNull();
  });

  it("update_ignore persiste e o próximo check não avisa", async () => {
    h = make(async () => release);
    await call("update_ignore", { version: "0.9.0" });
    expect(await call("update_check")).toBeNull();
    h = make(async () => release);
    expect(await call("update_check")).toBeNull();
  });

  it("update_open só abre URL do repositório", async () => {
    h = make(async () => release);
    await call("update_open", { url: release.html_url });
    expect(openExternal).toHaveBeenCalledWith(release.html_url);
    await expect(async () => call("update_open", { url: "https://evil.example" })).rejects.toThrow(/URL/);
    expect(openExternal).toHaveBeenCalledTimes(1);
  });
});

describe("exportar e importar configurações", () => {
  const exportFile = () => join(dir, "out", "multishell.json");
  const make = (picks: { save?: string | null; open?: string | null } = {}) => {
    const store = new Store(dir);
    h = createHandlers({
      store, pty: {} as any, userDataDir: dir, openPath, appVersion: "0.1.12",
      pickSaveFile: async () => (picks.save === undefined ? exportFile() : picks.save),
      pickOpenFile: async () => (picks.open === undefined ? exportFile() : picks.open),
    });
    return store;
  };

  it("settings_export grava o arquivo sem segredos e devolve o caminho", async () => {
    const store = make();
    store.set("spaces", [{ ...spaceA, custom_env: [{ key: "TOKEN", value: "segredo", is_secret: true }] }]);
    store.set("mcp-servers", { "sp-a": [{ id: "m1", name: "gh", command: "npx", args: [], env: { GH: "ghp" }, enabled: true }] });
    expect(await call("settings_export")).toBe(exportFile());
    const text = readFileSync(exportFile(), "utf8");
    expect(JSON.parse(text).format).toBe("multishell-settings");
    expect(text).not.toContain("segredo");
    expect(text).not.toContain("ghp");
  });

  it("settings_export cancelado devolve null", async () => {
    make({ save: null });
    expect(await call("settings_export")).toBeNull();
  });

  it("settings_import faz backup, mescla e devolve o resumo", async () => {
    const store = make();
    store.set("spaces", [spaceA]);
    await call("settings_export");
    const file = JSON.parse(readFileSync(exportFile(), "utf8"));
    file.spaces.push({ ...spaceA, id: "sp-b", name: "Trabalho", directory_name: "trabalho" });
    file.settings = { theme: "nord" };
    writeFileSync(exportFile(), JSON.stringify(file));
    store.set("settings", { shell: "git-bash", theme: "dark" });

    const res: any = await call("settings_import");
    expect(res.spaces).toBe(2);
    expect(store.get<any[]>("spaces")!.map((s) => s.id)).toEqual(["sp-a", "sp-b"]);
    expect(store.get("settings")).toEqual({ shell: "git-bash", theme: "nord" });
    const backup = JSON.parse(readFileSync(res.backup, "utf8"));
    expect(backup.settings).toEqual({ shell: "git-bash", theme: "dark" });
  });

  it("settings_import recusa arquivo estranho sem mexer em nada", async () => {
    const store = make();
    store.set("spaces", [spaceA]);
    const bad = join(dir, "bad.json");
    writeFileSync(bad, JSON.stringify({ format: "outro" }));
    make({ open: bad });
    await expect(async () => call("settings_import")).rejects.toThrow(/Multishell/);
    expect(store.get<any[]>("spaces")!.map((s) => s.id)).toEqual(["sp-a"]);
  });
});

describe("notificações dos agentes", () => {
  let center: NotificationCenter;
  let registrados: Array<[string, string | null]>;
  let soltos: string[];
  let entregas: number;
  let eventos: Array<{ channel: string; payload: any }>;
  let hn: Handlers;

  const chamar = (name: keyof Handlers, args: Record<string, unknown> = {}) => hn[name](args, ctx);

  beforeEach(() => {
    let n = 0;
    center = new NotificationCenter({ newId: () => `n${++n}` });
    registrados = [];
    soltos = [];
    entregas = 0;
    eventos = [];
    hn = createHandlers({
      store: new Store(dir),
      pty: { spawn: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn(), cwd: vi.fn(async () => "/x") } as any,
      userDataDir: dir,
      openPath,
      notifications: center,
      notifySocket: "/tmp/ms.sock",
      notifyServer: {
        register: (s: string, e: string | null) => { registrados.push([s, e]); return `tok-${s}`; },
        unregister: (s: string) => void soltos.push(s),
        deliverAnswers: () => void (entregas += 1),
      },
      broadcast: (channel, payload) => void eventos.push({ channel, payload }),
    });
  });

  it("notifications_list devolve da mais nova para a mais velha", async () => {
    center.add({ session_id: "s1", space_id: "e1", title: "a" });
    center.add({ session_id: "s1", space_id: "e1", title: "b" });
    expect(((await chamar("notifications_list")) as any[]).map((x) => x.title)).toEqual(["b", "a"]);
  });

  it("notifications_counts é o número do badge", async () => {
    center.add({ session_id: "s1", space_id: "e1", title: "a" });
    expect(await chamar("notifications_counts")).toMatchObject({ total: 1, bySession: { s1: 1 }, bySpace: { e1: 1 } });
  });

  it("notification_answer grava a resposta e solta quem espera", async () => {
    const n = center.add({ session_id: "s1", space_id: "e1", title: "p?", ask: { options: [], placeholder: null } });
    await chamar("notification_answer", { id: n.id, answer: "sim" });
    expect(center.find(n.id)?.answer).toBe("sim");
    expect(entregas).toBe(1);
  });

  it("notification_dismiss tira do painel", async () => {
    const n = center.add({ session_id: "s1", space_id: "e1", title: "a" });
    await chamar("notification_dismiss", { id: n.id });
    expect(center.list()).toHaveLength(0);
  });

  it("notifications_dismiss_all sem sessão limpa tudo", async () => {
    center.add({ session_id: "s1", space_id: "e1", title: "a" });
    center.add({ session_id: "s2", space_id: "e1", title: "b" });
    await chamar("notifications_dismiss_all");
    expect(center.list()).toHaveLength(0);
  });

  it("notifications_mark_read zera o não lido da sessão", async () => {
    center.add({ session_id: "s1", space_id: "e1", title: "a" });
    await chamar("notifications_mark_read", { sessionId: "s1" });
    expect(center.counts().unread).toBe(0);
  });

  // Toda janela precisa saber: o badge vive na barra lateral e na principal.
  it("mudança avisa as outras janelas", async () => {
    const n = center.add({ session_id: "s1", space_id: "e1", title: "a" });
    await chamar("notification_dismiss", { id: n.id });
    expect(eventos.at(-1)).toMatchObject({ channel: "notifications-changed" });
  });

  it("o que foi dispensado não volta depois de reabrir o app", async () => {
    center.add({ session_id: "s1", space_id: "e1", title: "fica" });
    const sai = center.add({ session_id: "s1", space_id: "e1", title: "sai" });
    await chamar("notification_dismiss", { id: sai.id });
    expect((new Store(dir).get("notifications") as any[]).map((x) => x.title)).toEqual(["fica"]);
  });

  describe("ambiente da sessão", () => {
    it("o spawn dá à sessão o endereço do socket e o token dela", async () => {
      const pty = { spawn: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn(), cwd: vi.fn(async () => "/x") };
      const h2 = createHandlers({
        store: new Store(dir), pty: pty as any, userDataDir: dir, openPath,
        notifications: center, notifySocket: "/tmp/ms.sock",
        notifyServer: {
          register: (s: string) => `tok-${s}`,
          unregister: () => {},
          deliverAnswers: () => {},
        },
      });
      h2.pty_spawn({ req: { session_id: "s9", space_id: "sp-a", shell: "/bin/zsh", env: { HOME: "/h" } } }, ctx);
      const env = pty.spawn.mock.calls[0][1].env;
      expect(env).toMatchObject({
        HOME: "/h",
        MULTISHELL_NOTIFY_SOCK: "/tmp/ms.sock",
        MULTISHELL_NOTIFY_TOKEN: "tok-s9",
        MULTISHELL_SESSION_ID: "s9",
      });
    });

    it("sem servidor de notificação o spawn continua funcionando", () => {
      const pty = { spawn: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn(), cwd: vi.fn(async () => "/x") };
      const h2 = createHandlers({ store: new Store(dir), pty: pty as any, userDataDir: dir, openPath });
      h2.pty_spawn({ req: { session_id: "s9", shell: "/bin/zsh" } }, ctx);
      expect(pty.spawn.mock.calls[0][1].env.MULTISHELL_NOTIFY_SOCK).toBeUndefined();
    });

    it("pty_kill invalida o token da sessão", async () => {
      await chamar("pty_kill", { sessionId: "s9" });
      expect(soltos).toEqual(["s9"]);
    });
  });
});

describe("ações da UI de espaços", () => {
  it("renomear guarda o apelido e devolve o nome limpo", async () => {
    const r = await call("agente_renomear", { id: "agente:ag1", nome: "  Caçador de bug  " });
    expect(r).toEqual({ id: "agente:ag1", nome: "Caçador de bug" });
    expect(new Store(dir).get("agent-names")).toEqual({ "agente:ag1": "Caçador de bug" });
  });

  it("nome vazio apaga o apelido", async () => {
    await call("agente_renomear", { id: "agente:ag1", nome: "x" });
    const r = await call("agente_renomear", { id: "agente:ag1", nome: "   " });
    expect(r).toEqual({ id: "agente:ag1", nome: null });
    expect(new Store(dir).get("agent-names")).toEqual({});
  });

  it("passar tarefa escreve no terminal do destino", async () => {
    const pty = { spawn: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn(), cwd: vi.fn(async () => "/x") };
    h = createHandlers({ store: new Store(dir), pty: pty as never, userDataDir: dir, openPath });
    await call("shell_passar_tarefa", { sessionId: "s2", texto: "revisa o teste" });
    expect(pty.write).toHaveBeenCalledWith("s2", "revisa o teste\n");
  });

  it("texto vazio não vira escrita no terminal", async () => {
    const pty = { spawn: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn(), cwd: vi.fn(async () => "/x") };
    h = createHandlers({ store: new Store(dir), pty: pty as never, userDataDir: dir, openPath });
    expect(() => call("shell_passar_tarefa", { sessionId: "s2", texto: "  " })).toThrow(/vazio/);
    expect(pty.write).not.toHaveBeenCalled();
  });
});
