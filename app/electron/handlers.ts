// Handlers dos commands do contrato. `createHandlers` é puro (testável sem electron);
// `registerHandlers` liga cada um em `ipcMain.handle`.
import { app, ipcMain, net, screen, shell, dialog, clipboard, BrowserWindow, type WebContents } from "electron";
import { dirname, isAbsolute, join } from "node:path";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { COMMANDS, EVENTS, type Command, type StoreChangedEvent, type WindowRole } from "./ipc";
import { Store } from "./store";
import { findGitBash } from "./shell";
import { LATEST_RELEASE_API, isReleaseUrl, latestUpdate } from "./updates";
import { buildExport, mergeImport, parseExport, type TransferData } from "./settings-transfer";
import { PtyManager, defaultShell, type PtySender, type SpawnRequest } from "./pty";
import { commandLine, normalizeProvider, presets, resumeLine, type Provider } from "./provider";
import { dedupePathList, defaultSpaces, makeDirectoryName, realHome, secretEnvKeys, spaceRoot, spawnPlanFor, type Space } from "./space";
import { varre, type CacheDeVarredura } from "./agent-scan";
import { AoVivo } from "./agent-live";
import { montaDepsDoMapa } from "./espaco-mapa";
import { janelaDoTempo, mencoesNaoLigadas, montaMapa } from "./espaco-grafo";
import { montaFila, type EntradaDeSessao } from "./inbox";
import { criaLeitorDeProcessos } from "./process-cache";
import { resumo } from "./agent-activity";
import { secretDelete, secretGetValue, secretSet } from "./secrets";
import { migrateFromSwift } from "./migration";
import type { WindowManager } from "./windows";
import { SpaceSnapshotManager, assertWorkDir, collectGitChangedFiles } from "./snapshot";
import { WriteGuard } from "./write-guard";
import { openInEditor } from "./editor";
import { saveClipboardImage } from "./clipboard-image";
import { listAuthSessions } from "./auth-sessions";
import { isValidMcpName, syncSpaceMcpConfig, type McpServerConfig } from "./mcp";
import type { NotificationCenter } from "./notifications";
import type { NotifyServer } from "./notify-server";

/** PATH dos subprocessos do espaço (gh, git, az). Mesmas pastas do terminal, sem duplicata. */
function spaceSubprocessPath(): string {
  return dedupePathList([
    "/opt/homebrew/bin",
    "/usr/local/bin",
    join(realHome(), ".local", "bin"),
    ...(process.env.PATH || "").split(":"),
  ]).join(":");
}

export const SPACES_STORE = "spaces";
/** Versão de aviso ignorada pelo usuário. */
export const UPDATES_STORE = "updates";
export const MCP_STORE = "mcp-servers";
export const PROVIDERS_STORE = "providers";
export const LAYOUTS_STORE = "workspace-layouts";
export const SETTINGS_STORE = "settings";
/** Cache da varredura dos transcripts. Sem ele a primeira leitura volta a
 *  custar meio minuto a cada abertura do painel. */
export const AGENT_CACHE_STORE = "agent-activity-cache";
/** Apelidos de agente, escolhidos por você. O transcript fica intacto: ele é o
 *  registro do que o agente fez, e reescrever isso seria falsificar história. */
export const AGENT_NAMES_STORE = "agent-names";
/** Notificações dos agentes. Sobrevive ao fechar o app: o que perdi continua lá. */
export const NOTIFICATIONS_STORE = "notifications";

export interface HandlerDeps {
  store: Store;
  pty: PtyManager;
  /** app.getPath("userData") */
  userDataDir: string;
  /** Consulta das CLIs autenticadas. Injetável para teste. */
  listAuth?: typeof listAuthSessions;
  /** Memória e CPU das árvores de processo. Injetável para teste. */
  readMemory?: (roots: number[]) => Promise<{ memory: Record<number, number>; cpu: Record<number, number> }>;
  /** shell.openPath. Injetável para teste. */
  openPath: (path: string) => Promise<string>;
  /** Abre a pasta no VS Code. Mesmo contrato do openPath. Padrão: `openInEditor`. */
  openEditor?: (dir: string) => Promise<string>;
  /** PNG da imagem no clipboard, ou null sem imagem. Padrão: `clipboard.readImage`. Injetável para teste. */
  readClipboardImage?: () => Promise<Uint8Array | null>;
  /** Janelas (fase 8). Sem ele, `session_detach`/`session_reattach` falham e `window_role` é sempre main. */
  pickDirectory?: (defaultPath: string | undefined, sender: PtySender) => Promise<string | null>;
  windows?: Pick<WindowManager, "openDetached" | "reattach" | "roleOf" | "dropTarget">;
  /** Armazenamento dos snapshots. Padrão: `<userData>/time-machine`. Injetável para teste. */
  snapshots?: Pick<SpaceSnapshotManager, "createSnapshot" | "listSnapshots" | "restoreSnapshot" | "deleteSnapshot">;
  /** Leitura do git para o snapshot. Injetável para teste. */
  collectGitFiles?: typeof collectGitChangedFiles;
  /** Evento para todas as janelas menos `except`. Padrão: `windows.broadcast`. Injetável para teste. */
  broadcast?: (channel: string, payload: unknown, except?: PtySender) => void;
  /** JSON do último release no GitHub. Sem ele, `update_check` devolve sempre null. */
  fetchRelease?: () => Promise<unknown>;
  /** app.getVersion() */
  appVersion?: string;
  /** shell.openExternal. Só recebe URL do repositório (`isReleaseUrl`). */
  openExternal?: (url: string) => Promise<void>;
  platform?: NodeJS.Platform;
  arch?: string;
  /** Diálogo "Salvar como" do export. null = cancelado. */
  pickSaveFile?: (defaultName: string, sender: PtySender) => Promise<string | null>;
  /** Diálogo "Abrir" do import. null = cancelado. */
  pickOpenFile?: (sender: PtySender) => Promise<string | null>;
  /** Central de notificações dos agentes. Sem ela, os commands devolvem vazio. */
  notifications?: NotificationCenter;
  /** Servidor local do CLI `multishell`. Dá o token de cada sessão. */
  notifyServer?: Pick<NotifyServer, "register" | "unregister" | "deliverAnswers">;
  /** Endereço do socket local. Vai para o ambiente da sessão. */
  notifySocket?: string;
  /** Avisado a cada mudança na contagem. O main usa para abrir e fechar a
   *  janela flutuante das perguntas. */
  onCounts?: (counts: ReturnType<NotificationCenter["counts"]>) => void;
}

export interface HandlerContext {
  sender: PtySender;
}

type Args = Record<string, any>;
export type Handler = (args: Args, ctx: HandlerContext) => unknown;
export type Handlers = Record<Command, Handler>;

function str(v: unknown, what: string): string {
  if (typeof v !== "string" || !v) throw new Error(`${what} inválido`);
  return v;
}

export function createHandlers(deps: HandlerDeps): Handlers {
  const { store, pty } = deps;
  const broadcast = deps.broadcast ?? (() => {});
  let previewExpiry: ReturnType<typeof setTimeout> | undefined;
  const windows = (): NonNullable<HandlerDeps["windows"]> => {
    if (!deps.windows) throw new Error("gerenciador de janelas indisponível");
    return deps.windows;
  };

  const notifications = deps.notifications;
  /** Vive enquanto o app vive. Hidratado do disco na primeira chamada. */
  let cacheDeAgentes: CacheDeVarredura | null = null;
  /** Leitor ao vivo dos transcripts. Nasce na primeira chamada e só avança
   *  quando o painel pede: fechado, ele não gasta CPU nenhuma. */
  let aoVivo: AoVivo | null = null;
  /** Uma varredura de `ps` serve todas as janelas por um tempo. Sem isto,
   *  cada janela pagava 250ms de tabela de processos a cada 2 segundos. */
  const leitorDeProcessos = criaLeitorDeProcessos();

  /** Grava o painel em disco e avisa todas as janelas. Uma coisa só, um lugar só. */
  const notifyChanged = (): void => {
    if (!notifications) return;
    store.set(NOTIFICATIONS_STORE, notifications.toJSON());
    const counts = notifications.counts();
    broadcast(EVENTS.notificationsChanged, counts);
    deps.onCounts?.(counts);
  };

  const writeGuard = new WriteGuard();
  const snapshots = deps.snapshots ?? new SpaceSnapshotManager(join(deps.userDataDir, "time-machine"));
  const collectGitFiles = deps.collectGitFiles ?? collectGitChangedFiles;

  /** pty_write roda a cada tecla: a decisão do guardrail fica em cache até algo mudar. */
  const guardCache = new Map<string, boolean>();
  const invalidateGuardCache = () => guardCache.clear();

  /** O guardrail é por espaço: descobre o espaço da sessão pelo ui-state. */
  const guardEnabledFor = (sessionId: string): boolean => {
    const cached = guardCache.get(sessionId);
    if (cached !== undefined) return cached;
    const value = readGuardEnabled(sessionId);
    guardCache.set(sessionId, value);
    return value;
  };

  const readGuardEnabled = (sessionId: string): boolean => {
    const ui = store.get<{ sessions?: Array<{ id: string; space_id?: string }> }>("ui-state");
    const spaceId = ui?.sessions?.find((x) => x.id === sessionId)?.space_id;
    if (!spaceId) return false;
    const space = loadSpaces().find((x) => x.id === spaceId);
    return space?.security?.block_destructive_commands === true;
  };

  /**
   * Ambiente dos subprocessos do espaço (gh, git). Espaço isolado não vê o ambiente do
   * host: senão GH_TOKEN/GITHUB_TOKEN da máquina agiriam no lugar da conta do espaço.
   */
  const spaceEnv = (space: Space): Record<string, string> => {
    const base: Record<string, string> = space.security.inherit_process_env
      ? (Object.fromEntries(Object.entries(process.env).filter(([, v]) => typeof v === "string")) as Record<string, string>)
      : { LANG: process.env.LANG ?? "en_US.UTF-8", TERM: "xterm-256color" };
    return {
      ...base,
      HOME: spaceRoot(space),
      // Mesmo PATH do terminal do espaço: gh/git/az precisam achar o que o usuário instalou.
      PATH: spaceSubprocessPath(),
    };
  };

  const loadSpaces = (): Space[] => {
    const list = store.get<Space[]>(SPACES_STORE);
    if (Array.isArray(list) && list.length > 0) return list;
    const defaults = defaultSpaces();
    store.set(SPACES_STORE, defaults);
    return defaults;
  };
  const findSpace = (id: string): Space => {
    const s = loadSpaces().find((x) => x.id === id);
    if (!s) throw new Error(`espaço não existe: ${id}`);
    return s;
  };
  /** Valores das chaves que o espaço (e seu provider) declararam como segredo. */
  const resolveSpawnSecrets = (spaceId?: string | null, providerId?: string | null): Record<string, string> => {
    if (!spaceId) return {};
    const space = loadSpaces().find((x) => x.id === spaceId);
    if (!space) return {};
    const provider = providerId ? loadProviders().find((p) => p.id === providerId) ?? null : null;
    const env: Record<string, string> = {};
    for (const key of secretEnvKeys(space, provider)) {
      const value = secretGetValue(space.id, key);
      if (value !== null) env[key] = value; // segredo ausente: omite, não falha
    }
    return env;
  };

  const loadProviders = (): Provider[] => {
    const list = store.get<Provider[]>(PROVIDERS_STORE);
    if (Array.isArray(list) && list.length > 0) {
      let updated = false;
      const normalized = list.map((p) => {
        const norm = normalizeProvider(p);
        if (JSON.stringify(norm) !== JSON.stringify(p)) updated = true;
        return norm;
      });
      if (updated) store.set(PROVIDERS_STORE, normalized);
      return normalized;
    }
    const defaults = presets();
    store.set(PROVIDERS_STORE, defaults);
    return defaults;
  };

  const readTransfer = (): TransferData => ({
    spaces: loadSpaces(),
    providers: loadProviders(),
    layouts: store.get<Record<string, unknown>>(LAYOUTS_STORE) ?? {},
    mcp: store.get<Record<string, McpServerConfig[]>>(MCP_STORE) ?? {},
    settings: store.get<Record<string, unknown>>(SETTINGS_STORE),
  });

  return {
    store_get: ({ name }) => store.get(str(name, "name")),
    store_set: ({ name, value }, ctx) => {
      const n = str(name, "name");
      store.set(n, value ?? null);
      if (n === "ui-state" || n === SPACES_STORE) invalidateGuardCache();
      const payload: StoreChangedEvent = { name: n };
      broadcast(EVENTS.storeChanged, payload, ctx.sender);
    },

    directory_pick: ({ defaultPath }, ctx) => {
      if (!deps.pickDirectory) throw new Error("seletor de pasta indisponível");
      return deps.pickDirectory(typeof defaultPath === "string" && defaultPath ? defaultPath : undefined, ctx.sender);
    },
    spaces_list: () => loadSpaces(),
    space_save: ({ space }) => {
      invalidateGuardCache();
      const s: Space = { ...(space as Space) };
      if (!s.name?.trim()) throw new Error("nome do espaço vazio");
      if (s.base_path != null) {
        if (typeof s.base_path !== "string") throw new Error("pasta base inválida");
        s.base_path = s.base_path.trim() || null;
        if (s.base_path) {
          let valid = false;
          try { valid = isAbsolute(s.base_path) && statSync(s.base_path).isDirectory(); } catch { /* missing directory */ }
          if (!valid) throw new Error("A pasta base precisa ser uma pasta existente com caminho absoluto.");
        }
      }
      // Segredos nunca ficam no JSON.
      s.custom_env = (s.custom_env ?? []).map((v) => (v.is_secret ? { ...v, value: "" } : v));
      const spaces = loadSpaces();
      const pos = spaces.findIndex((x) => x.id === s.id);
      if (pos >= 0) {
        // directory_name é estável: não muda ao renomear.
        if (!s.directory_name) s.directory_name = spaces[pos].directory_name;
        spaces[pos] = s;
      } else {
        if (!s.directory_name) {
          s.directory_name = makeDirectoryName(s.name, spaces.map((x) => x.directory_name));
        }
        spaces.push(s);
      }
      store.set(SPACES_STORE, spaces);
      return s;
    },
    space_delete: ({ spaceId }) => {
      invalidateGuardCache();
      const id = str(spaceId, "space_id");
      store.set(SPACES_STORE, loadSpaces().filter((s) => s.id !== id));
    },
    spaces_reorder: ({ ids }) => {
      if (!Array.isArray(ids)) throw new Error("ids inválidos");
      const spaces = loadSpaces();
      const rank = new Map(ids.filter((x): x is string => typeof x === "string").map((id, i) => [id, i]));
      // Sort estável: quem não está em ids mantém a ordem relativa, no fim.
      const next = [...spaces].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
      store.set(SPACES_STORE, next);
      return next;
    },
    space_open_folder: async ({ spaceId }) => {
      const root = spaceRoot(findSpace(str(spaceId, "space_id")));
      mkdirSync(root, { recursive: true });
      const err = await deps.openPath(root);
      if (err) throw new Error(err);
    },
    /**
     * Abre no Finder/Explorer. Só pasta: o `cwd` da sessão vem do OSC 7, que qualquer
     * saída de terminal pode forjar. Sem esta checagem, um `.command` forjado viraria
     * execução pelo LaunchServices.
     */
    path_open: async ({ path: targetPath }) => {
      if (typeof targetPath !== "string" || !targetPath) return;
      const dir = await assertWorkDir(targetPath);
      const err = await deps.openPath(dir);
      if (err) throw new Error(err);
    },
    /** Mesma checagem do `path_open`: só pasta real. O VS Code recebe o caminho como argumento. */
    path_open_editor: async ({ path: targetPath }) => {
      if (typeof targetPath !== "string" || !targetPath) return;
      const dir = await assertWorkDir(targetPath);
      const open = deps.openEditor ?? ((d: string) => openInEditor(d, { env: { ...process.env, PATH: spaceSubprocessPath() } }));
      const err = await open(dir);
      if (err) throw new Error(err);
    },
    /** Print de tela do clipboard → `<userData>/clipboard/*.png`. Devolve o caminho, ou null sem imagem. */
    clipboard_image_save: async () => {
      if (!deps.readClipboardImage) throw new Error("clipboard indisponível");
      return saveClipboardImage(await deps.readClipboardImage(), deps.userDataDir);
    },
    /** Imagem arrastada sem caminho no disco (ex.: do navegador). Mesmo destino do clipboard. */
    image_save: ({ data, mime }) => {
      if (!(data instanceof Uint8Array)) throw new Error("imagem inválida");
      return saveClipboardImage(data, deps.userDataDir, new Date(), typeof mime === "string" ? mime : "");
    },
    space_spawn_plan: ({ spaceId, providerId, cwd }) => {
      const space = findSpace(str(spaceId, "space_id"));
      let provider: Provider | null = null;
      if (providerId) {
        provider = loadProviders().find((p) => p.id === providerId) ?? null;
        if (!provider) throw new Error(`provider não existe: ${providerId}`);
      }
      // A pasta padrão das configurações vale quando o espaço não define pasta base.
      const settings = store.get<{ default_cwd?: string | null; shell?: string | null }>("settings");
      return spawnPlanFor(space, provider, cwd ?? null, settings?.default_cwd?.trim() || null, settings?.shell?.trim() || null);
    },

    providers_list: () => loadProviders(),
    provider_save: ({ provider }) => {
      const p: Provider = normalizeProvider(provider);
      if (!p.name) throw new Error("nome do provider vazio");
      if (!p.executable) throw new Error("executável do provider vazio");
      p.extra_env = (p.extra_env ?? []).map((v) => (v.is_secret ? { ...v, value: "" } : v));
      const list = loadProviders();
      const pos = list.findIndex((x) => x.id === p.id);
      if (pos >= 0) list[pos] = p;
      else list.push(p);
      store.set(PROVIDERS_STORE, list);
      return p;
    },
    provider_delete: ({ providerId }) => {
      const id = str(providerId, "provider_id");
      store.set(PROVIDERS_STORE, loadProviders().filter((p) => p.id !== id));
    },
    provider_presets: () => presets(),
    provider_command_line: ({ provider, bypass }) => commandLine(provider as Provider, Boolean(bypass)),
    provider_resume_line: ({ provider, bypass }) => resumeLine(provider as Provider, Boolean(bypass)),

    secret_set: ({ spaceId, key, value }) => {
      secretSet(str(spaceId, "space_id"), str(key, "key"), String(value ?? ""));
    },
    secret_get: ({ spaceId, key }) => secretGetValue(str(spaceId, "space_id"), str(key, "key")),
    secret_delete: ({ spaceId, key }) => {
      secretDelete(str(spaceId, "space_id"), str(key, "key"));
    },

    migrate_from_swift: () => migrateFromSwift(deps.userDataDir),

    /** Os valores de segredo entram aqui, no main. O plano que o renderer carrega não os tem. */
    pty_spawn: ({ req }, ctx) => {
      const request = { ...(req as SpawnRequest) };
      request.env = { ...(request.env ?? {}), ...resolveSpawnSecrets(request.space_id, request.provider_id) };
      // O CLI `multishell` acha o servidor por estas três variáveis. O token é
      // por sessão: um espaço não fala pela sessão de outro.
      if (deps.notifyServer && deps.notifySocket) {
        request.env.MULTISHELL_NOTIFY_SOCK = deps.notifySocket;
        request.env.MULTISHELL_NOTIFY_TOKEN = deps.notifyServer.register(request.session_id, request.space_id ?? null);
        request.env.MULTISHELL_SESSION_ID = request.session_id;
      }
      return pty.spawn({ webContents: ctx.sender }, request);
    },
    pty_attach: ({ sessionId }, ctx) => pty.attach(str(sessionId, "session_id"), ctx.sender),

    notifications_list: () => notifications?.list() ?? [],
    notifications_counts: () =>
      notifications?.counts() ?? { total: 0, unread: 0, pending: 0, bySession: {}, bySpace: {} },
    notification_answer: ({ id, answer }) => {
      notifications?.answer(str(id, "id"), answer == null ? null : String(answer));
      // Solta o CLI do agente, que está bloqueado esperando esta resposta.
      deps.notifyServer?.deliverAnswers();
      notifyChanged();
    },
    notification_dismiss: ({ id }) => {
      notifications?.dismiss(str(id, "id"));
      deps.notifyServer?.deliverAnswers();
      notifyChanged();
    },
    notifications_dismiss_all: ({ sessionId }) => {
      notifications?.dismissAll(sessionId ? String(sessionId) : undefined);
      deps.notifyServer?.deliverAnswers();
      notifyChanged();
    },
    notifications_mark_read: ({ sessionId }) => {
      notifications?.markRead(sessionId ? String(sessionId) : undefined);
      notifyChanged();
    },
    pty_write: ({ sessionId, data }) => {
      const id = str(sessionId, "session_id");
      if (!guardEnabledFor(id)) {
        pty.write(id, data ?? "");
        return;
      }
      const text = typeof data === "string" ? data : Buffer.from(data ?? []).toString("utf8");
      const decision = writeGuard.inspect(id, text);
      if (decision.blocked) {
        pty.notify(id, `\r\n\x1b[1;31m⛔ Multishell bloqueou: ${decision.blocked.reason}\x1b[0m\r\n`);
      }
      if (decision.allow) pty.write(id, decision.allow);
    },
    pty_resize: ({ sessionId, cols, rows }) => {
      pty.resize(str(sessionId, "session_id"), Number(cols), Number(rows));
    },
    pty_kill: ({ sessionId }) => {
      const id = str(sessionId, "session_id");
      writeGuard.reset(id);
      deps.notifyServer?.unregister(id);
      pty.kill(id);
    },
    pty_cwd: ({ sessionId }) => pty.cwd(str(sessionId, "session_id")),

    /** Uso real por sessão viva. Sem sessionId, devolve todas. */
    session_metrics: async ({ sessionId }) => {
      const base = sessionId == null || sessionId === ""
        ? pty.allStats()
        : ((s) => (s ? [s] : []))(pty.stats(str(sessionId, "session_id")));
      // Uma leitura de `ps` cobre todas as sessões de uma vez.
      const stats = await (deps.readMemory ?? leitorDeProcessos)(base.map((s) => s.pid));
      return base.map((s) => ({
        ...s,
        memory_bytes: stats.memory[s.pid] ?? null,
        cpu_percent: stats.cpu[s.pid] ?? null,
      }));
    },

    session_drag_preview: ({ sessionId }, ctx) => {
      clearTimeout(previewExpiry);
      if (sessionId === null) { broadcast(EVENTS.sessionDrag, null); return; }
      const id = str(sessionId, "session_id");
      const { action } = windows().dropTarget(id, ctx.sender);
      broadcast(EVENTS.sessionDrag, { session_id: id, action, detached: windows().roleOf(ctx.sender).role === "detached" });
      previewExpiry = setTimeout(() => broadcast(EVENTS.sessionDrag, null), 500);
      previewExpiry.unref?.();
    },
    session_drop: ({ sessionId }, ctx) => {
      const id = str(sessionId, "session_id");
      const ui = store.get<{ sessions: Array<{ id: string; detached?: boolean }>; selectedSessionId: string | null }>("ui-state");
      if (!ui?.sessions?.some((s) => s.id === id)) throw new Error("sessão não existe");
      const { action, point } = windows().dropTarget(id, ctx.sender);
      if (action === "none") return action;
      const next = { ...ui, sessions: ui.sessions.map((s) => s.id === id ? { ...s, detached: action === "detach" } : s),
        selectedSessionId: action === "reattach" ? id : ui.selectedSessionId };
      store.set("ui-state", next);
      try {
        if (action === "detach") windows().openDetached(id, point);
        else windows().reattach(id);
      } catch (error) {
        store.set("ui-state", ui);
        throw error;
      }
      broadcast(EVENTS.storeChanged, { name: "ui-state" });
      return action;
    },
    session_detach: ({ sessionId }) => {
      windows().openDetached(str(sessionId, "session_id"));
    },
    session_reattach: ({ sessionId }) => {
      windows().reattach(str(sessionId, "session_id"));
    },
    window_role: (_args, ctx): WindowRole => deps.windows?.roleOf(ctx.sender) ?? { role: "main" },
    default_shell: () => defaultShell(),
    /** Grava as configurações num JSON portátil. Segredos ficam de fora. */
    settings_export: async (_args, ctx) => {
      if (!deps.pickSaveFile) throw new Error("diálogo de salvar indisponível");
      const day = new Date().toISOString().slice(0, 10);
      const path = await deps.pickSaveFile(`multishell-config-${day}.json`, ctx.sender);
      if (!path) return null;
      const file = buildExport(readTransfer(), { appVersion: deps.appVersion ?? "", now: new Date() });
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify(file, null, 2));
      return path;
    },
    /** Mescla um export por id. Antes, guarda o estado atual em <userData>/backups. */
    settings_import: async (_args, ctx) => {
      if (!deps.pickOpenFile) throw new Error("diálogo de abrir indisponível");
      const path = await deps.pickOpenFile(ctx.sender);
      if (!path) return null;
      // Valida antes de tocar em qualquer arquivo.
      const file = parseExport(readFileSync(path, "utf8"));
      const current = readTransfer();
      const backupDir = join(deps.userDataDir, "backups");
      mkdirSync(backupDir, { recursive: true });
      const backup = join(backupDir, `settings-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
      writeFileSync(backup, JSON.stringify(current, null, 2));

      const isDir = (p: string) => {
        try { return isAbsolute(p) && statSync(p).isDirectory(); } catch { return false; }
      };
      const next = mergeImport(current, file, { isDir });
      store.set(SPACES_STORE, next.spaces);
      store.set(PROVIDERS_STORE, next.providers);
      store.set(LAYOUTS_STORE, next.layouts);
      store.set(MCP_STORE, next.mcp);
      store.set(SETTINGS_STORE, next.settings);
      invalidateGuardCache();
      // Manifesto MCP que os harnesses leem dentro de cada espaço importado.
      for (const spaceId of Object.keys(file.mcp_servers)) {
        const space = next.spaces.find((s) => s.id === spaceId);
        if (space) await syncSpaceMcpConfig(spaceRoot(space), next.mcp[spaceId] ?? [], space.base_path ?? null);
      }
      for (const name of [SPACES_STORE, PROVIDERS_STORE, LAYOUTS_STORE, MCP_STORE, SETTINGS_STORE]) {
        const payload: StoreChangedEvent = { name };
        broadcast(EVENTS.storeChanged, payload, ctx.sender);
      }
      return {
        spaces: file.spaces.length,
        providers: file.providers.length,
        mcp: Object.values(file.mcp_servers).reduce((n, l) => n + l.length, 0),
        backup,
      };
    },
    update_check: async () => {
      if (!deps.fetchRelease || !deps.appVersion) return null;
      try {
        const ignored = store.get<{ ignored_version?: string | null }>(UPDATES_STORE)?.ignored_version ?? null;
        return latestUpdate({
          release: await deps.fetchRelease(),
          current: deps.appVersion,
          platform: deps.platform ?? process.platform,
          arch: deps.arch ?? process.arch,
          ignored,
        });
      } catch {
        // Offline ou rate limit do GitHub: tenta de novo no próximo ciclo.
        return null;
      }
    },
    update_ignore: ({ version }) => {
      store.set(UPDATES_STORE, { ignored_version: str(version, "version") });
    },
    update_open: async ({ url }) => {
      const u = str(url, "url");
      if (!isReleaseUrl(u)) throw new Error(`URL fora do repositório: ${u}`);
      if (!deps.openExternal) throw new Error("openExternal indisponível");
      await deps.openExternal(u);
    },
    /** Opções do seletor de shell nas configurações. `git_bash` só existe no Windows. */
    shell_options: () => ({
      default: defaultShell(),
      git_bash: process.platform === "win32" ? findGitBash(process.env) : null,
    }),

    /** Painel dos subagentes: quem trabalha em qual projeto e como está.
     *  Lê os transcripts que o Claude Code já grava. Nada sai da máquina.
     *  A primeira varredura é cara (são GB no disco); o cache em disco faz as
     *  seguintes lerem só o que mudou. */
    agent_activity: async ({ dias }) => {
      const raizes = loadSpaces().flatMap((space) => {
        if (!space.directory_name) return [];
        return [{
          espaco: space.name,
          projectsDir: join(spaceRoot(space), "providers", "claude-code", "projects"),
        }];
      });
      const cache = cacheDeAgentes ?? (cacheDeAgentes = new Map(
        Object.entries(store.get<Record<string, never>>(AGENT_CACHE_STORE) ?? {}),
      ) as CacheDeVarredura);
      const r = await varre(raizes, { dias: typeof dias === "number" ? dias : undefined, cache });
      if (r.lidos > 0) store.set(AGENT_CACHE_STORE, Object.fromEntries(cache));
      return { ...r, resumo: resumo(r.subagentes) };
    },

    /** Eventos do grafo, ao vivo. `desde` é o relógio do último que o painel
     *  já tem; a resposta traz só o que veio depois. Uma volta por chamada. */
    agent_live_events: ({ desde }) => {
      if (!aoVivo) {
        aoVivo = new AoVivo({
          raizes: () => loadSpaces().flatMap((space) => space.directory_name
            ? [{ espaco: space.name, projectsDir: join(spaceRoot(space), "providers", "claude-code", "projects") }]
            : []),
        });
      }
      const volta = aoVivo.tick();
      const corte = typeof desde === "number" ? desde : 0;
      const todos = aoVivo.eventos();
      return { eventos: todos.filter((e) => e.t > corte), fontes: volta.fontes, total: todos.length };
    },

    /** O mapa tipado dos espaços: entidades, ligações, hierarquia e tempo.
     *  Sai do mesmo material que o painel de agentes já lê. */
    espaco_mapa: async ({ dias }) => {
      const espacos = loadSpaces();
      const raizes = espacos.flatMap((space) => space.directory_name
        ? [{ espaco: space.name, projectsDir: join(spaceRoot(space), "providers", "claude-code", "projects") }]
        : []);
      const cache = cacheDeAgentes ?? (cacheDeAgentes = new Map(
        Object.entries(store.get<Record<string, never>>(AGENT_CACHE_STORE) ?? {}),
      ) as CacheDeVarredura);
      const varredura = await varre(raizes, { dias: typeof dias === "number" ? dias : undefined, cache });
      if (varredura.lidos > 0) store.set(AGENT_CACHE_STORE, Object.fromEntries(cache));

      const eventos = aoVivo ? aoVivo.eventos() : [];
      const mapa = montaMapa({
        ...montaDepsDoMapa({
          espacos: espacos.map((e) => e.name),
          subagentes: varredura.subagentes,
          eventos,
        }),
        apelidos: store.get<Record<string, string>>(AGENT_NAMES_STORE) ?? {},
      });
      // `porId` é um Map e não atravessa o IPC: vai como lista.
      const { porId, ...resto } = mapa;
      return {
        ...resto,
        janela: janelaDoTempo(mapa),
        mencoes: mencoesNaoLigadas(mapa),
        total: porId.size,
      };
    },

    /** Apelido do agente. Nome vazio apaga o apelido e devolve a tarefa. */
    agente_renomear: ({ id, nome }) => {
      const chave = str(id, "id");
      const atuais = store.get<Record<string, string>>(AGENT_NAMES_STORE) ?? {};
      const limpo = typeof nome === "string" ? nome.trim().slice(0, 120) : "";
      if (limpo) atuais[chave] = limpo;
      else delete atuais[chave];
      store.set(AGENT_NAMES_STORE, atuais);
      return { id: chave, nome: limpo || null };
    },

    /** Passa a tarefa para outro shell: o texto entra no terminal dele.
     *  Quem decide o que fazer com ele continua sendo o agente de lá. */
    shell_passar_tarefa: ({ sessionId, texto }) => {
      const destino = str(sessionId, "session_id");
      const corpo = String(texto ?? "").trim();
      if (!corpo) throw new Error("texto vazio");
      pty.write(destino, `${corpo}\n`);
      return { entregue: destino };
    },

    /** A fila única: pergunta travando agente, aviso novo e shell calado. */
    inbox_fila: () => {
      const espacos = loadSpaces();
      const nomes = Object.fromEntries(espacos.map((e) => [e.id, e.name]));
      const ui = store.get<{ sessions?: Array<{ id: string; title?: string; space_id?: string; harness_running?: boolean }> }>("ui-state");
      const porSessao = new Map(pty.allStats().map((s) => [s.session_id, s.last_output_at ?? null]));
      const sessoes: EntradaDeSessao[] = (ui?.sessions ?? []).map((s) => ({
        id: s.id,
        titulo: s.title ?? s.id,
        espaco_id: s.space_id ?? null,
        harness_running: s.harness_running === true,
        ultimo_output: porSessao.get(s.id) ?? null,
      }));
      return montaFila({ notificacoes: notifications?.list() ?? [], sessoes, espacos: nomes });
    },

    /** Tokens e custo, somados do que o leitor ao vivo já contou. */
    agent_custos: () => {
      if (!aoVivo) return { total: null, porAgente: {}, porSessao: {} };
      aoVivo.tick();
      return aoVivo.custos();
    },

    /** Monitores do seletor de "onde aparece a pergunta". O rótulo traz o
     *  tamanho porque o id sozinho não diz nada a quem olha. */
    display_options: () => {
      const principal = screen.getPrimaryDisplay().id;
      return screen.getAllDisplays().map((d) => ({
        id: d.id,
        primary: d.id === principal,
        width: d.size.width,
        height: d.size.height,
      }));
    },

    /** Erros do renderer chegam aqui e saem no terminal do `electron-vite dev`. */
    log_front: ({ level, message }) => {
      console.error(`[front:${level ?? "error"}] ${message ?? ""}`);
    },

    snapshot_create: async ({ spaceId, label, cwd }) => {
      const space = findSpace(str(spaceId, "space_id"));
      const workDir = await assertWorkDir(cwd);
      const capture = await collectGitFiles({ cwd: workDir, env: spaceEnv(space) });
      const meta = await snapshots.createSnapshot(space.id, String(label ?? "").trim(), capture.files);
      return { ...meta, skipped: capture.skipped, truncated: capture.truncated };
    },
    snapshot_list: async ({ spaceId }) => snapshots.listSnapshots(findSpace(str(spaceId, "space_id")).id),
    /** Sobrescreve arquivos do usuário: o cwd é obrigatório e validado aqui. */
    snapshot_restore: async ({ spaceId, snapshotId, cwd }) => {
      const space = findSpace(str(spaceId, "space_id"));
      const id = str(snapshotId, "snapshot_id");
      const workDir = await assertWorkDir(cwd);
      return snapshots.restoreSnapshot(space.id, id, workDir);
    },
    /** Sessões de login das CLIs, sempre no HOME do próprio espaço. */
    auth_sessions: async ({ spaceId }) => {
      const space = findSpace(str(spaceId, "space_id"));
      return (deps.listAuth ?? listAuthSessions)({
        env: spaceEnv(space),
        cwd: space.base_path || spaceRoot(space),
      });
    },
    mcp_list: ({ spaceId }) => {
      const space = findSpace(str(spaceId, "space_id"));
      const all = store.get<Record<string, McpServerConfig[]>>(MCP_STORE) ?? {};
      return all[space.id] ?? [];
    },
    /** Salva a lista do espaço e regrava o manifesto que os harnesses leem. */
    mcp_save: async ({ spaceId, servers }) => {
      const space = findSpace(str(spaceId, "space_id"));
      const list = Array.isArray(servers) ? (servers as McpServerConfig[]) : [];
      const seen = new Set<string>();
      for (const server of list) {
        const name = String(server?.name ?? "").trim();
        if (!name) throw new Error("Cada servidor MCP precisa de um nome.");
        if (!isValidMcpName(name)) throw new Error(`Nome de servidor MCP reservado: "${name}".`);
        if (!String(server?.command ?? "").trim()) throw new Error(`O servidor "${name}" precisa de um comando.`);
        if (seen.has(name)) throw new Error(`Nome repetido no MCP: "${name}". Cada servidor precisa de nome único.`);
        seen.add(name);
      }
      const all = store.get<Record<string, McpServerConfig[]>>(MCP_STORE) ?? {};
      all[space.id] = list;
      store.set(MCP_STORE, all);
      const path = await syncSpaceMcpConfig(spaceRoot(space), list, space.base_path ?? null);
      return { path, enabled: list.filter((s) => s.enabled).length };
    },
    snapshot_delete: async ({ spaceId, snapshotId }) => {
      const space = findSpace(str(spaceId, "space_id"));
      await snapshots.deleteSnapshot(space.id, str(snapshotId, "snapshot_id"));
    },
  };
}

/** Liga todos os commands do contrato. Erros viram rejeição no renderer. */
export function registerHandlers(deps: Omit<HandlerDeps, "openPath"> & Partial<Pick<HandlerDeps, "openPath">>): Handlers {
  const windows = deps.windows as WindowManager | undefined;
  const handlers = createHandlers({
    openPath: (p) => shell.openPath(p),
    readClipboardImage: async () => {
      // Electron 44: clipboard assíncrono no modelo W3C. O sistema converte o print para image/png.
      for (const item of await clipboard.read()) {
        if (!item.types.includes("image/png")) continue;
        const blob = (await item.getType("image/png")) as Blob;
        return new Uint8Array(await blob.arrayBuffer());
      }
      return null;
    },
    pickDirectory: async (defaultPath, sender) => {
      const owner = BrowserWindow.fromWebContents(sender as WebContents);
      const options = { defaultPath, properties: ["openDirectory", "createDirectory"] as Array<"openDirectory" | "createDirectory"> };
      const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
      return result.canceled ? null : result.filePaths[0] ?? null;
    },
    broadcast: windows?.broadcast ? (ch, payload, except) => windows.broadcast(ch, payload, except) : undefined,
    openExternal: (url) => shell.openExternal(url),
    appVersion: app.getVersion(),
    pickSaveFile: async (defaultName, sender) => {
      const owner = BrowserWindow.fromWebContents(sender as WebContents);
      const options = { defaultPath: defaultName, filters: [{ name: "JSON", extensions: ["json"] }] };
      const result = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options);
      return result.canceled ? null : result.filePath ?? null;
    },
    pickOpenFile: async (sender) => {
      const owner = BrowserWindow.fromWebContents(sender as WebContents);
      const options = { filters: [{ name: "JSON", extensions: ["json"] }], properties: ["openFile"] as Array<"openFile"> };
      const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
      return result.canceled ? null : result.filePaths[0] ?? null;
    },
    fetchRelease: async () => {
      const res = await net.fetch(LATEST_RELEASE_API, { headers: { Accept: "application/vnd.github+json", "User-Agent": "Multishell" } });
      if (!res.ok) throw new Error(`GitHub ${res.status}`);
      return res.json();
    },
    ...deps,
  });
  for (const name of COMMANDS) {
    const fn = handlers[name];
    ipcMain.handle(name, (e, args) => fn(args ?? {}, { sender: e.sender }));
  }
  return handlers;
}
