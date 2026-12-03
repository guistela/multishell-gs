// Transforma as linhas dos transcripts em eventos do grafo do time.
// Nós: `dono`, `sessao:<id>`, `ag:<id>`, `arq:<caminho>`.
// Só leitura. O comando do Bash nunca entra: ele carrega segredo. Entra a
// descrição, ou no máximo o nome do programa, e nenhum argumento.
export type TipoEvento =
  | "pediu" | "delegou" | "editou" | "leu" | "buscou" | "rodou" | "commitou" | "usou" | "entregou";

export interface Evento {
  /** Quando, em ms. */
  t: number;
  k: TipoEvento;
  de: string;
  para: string | null;
  /** Texto curto para a legenda. Nunca o comando cru. */
  x: string;
  sessao: string;
  projeto: string;
  /** Tipo do agente (Explore, dev-senior…). Só nos eventos de subagente. */
  grupo?: string;
}

/** De onde o evento veio. O transcript não guarda nada disso. */
export interface ContextoDoGrafo {
  sessao: string;
  projeto: string;
  /** Raiz do projeto, para encurtar os caminhos de arquivo. */
  raiz: string;
}

const MAX_TEXTO = 140;

function curto(s: unknown, n = MAX_TEXTO): string {
  return String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
}

/** Caminho curto e estável. Worktree de agente aponta para o mesmo arquivo do
 *  projeto: sem cortar, cada agente criaria um nó só dele. */
export function relativo(caminho: string, raiz: string): string {
  const c = String(caminho || "");
  const base = raiz.endsWith("/") ? raiz : `${raiz}/`;
  if (c.startsWith(base)) return c.slice(base.length).replace(/^\.claude\/worktrees\/[^/]+\//, "");
  return `fora/${c.split("/").filter(Boolean).slice(-2).join("/")}`;
}

/** Programas conhecidos. Nome sozinho não vaza nada; argumento vazaria. */
const PROGRAMAS = new Set(
  "git node npm npx pnpm az gcloud firebase gitleaks ls grep rg find sed awk cat head tail wc jq mkdir rm mv cp ln diff sort python3 ffmpeg lsof ps make".split(" "),
);

function programa(cmd: unknown): string {
  for (const parte of String(cmd || "").split(/&&|\|\||;|\|/)) {
    const w = parte.trim().replace(/^\(+/, "").split(/\s+/).find((x) => !/^\w+=/.test(x)) || "";
    if (w === "cd") continue;
    return PROGRAMAS.has(w) ? w : "";
  }
  return "";
}

/** O que se sabe de um subagente enquanto o transcript dele é lido. */
export interface Run {
  id: string;
  ag: string;
  desc: string;
  t0: number | null;
  t1: number | null;
  /** Já entregou o relatório final? Volta a `false` se ele usar ferramenta de novo. */
  fim: boolean;
  n: number;
}

export function novoRun(id: string, meta: { agentType?: string; description?: string } = {}): Run {
  return { id, ag: meta.agentType || "agente", desc: curto(meta.description, 90), t0: null, t1: null, fim: false, n: 0 };
}

type Linha = {
  type?: unknown; timestamp?: unknown; isSidechain?: unknown; isMeta?: unknown; isCompactSummary?: unknown;
  message?: { content?: unknown; stop_reason?: unknown };
};

function textoDe(c: unknown): string {
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return "";
  return c.filter((b) => b && typeof b === "object" && (b as { type?: unknown }).type === "text")
    .map((b) => String((b as { text?: unknown }).text ?? "")).join(" ");
}

/** Eventos do transcript de um subagente. */
export function doAgente(o: Linha, run: Run, ctx: ContextoDoGrafo): Evento[] {
  const t = Date.parse(String(o?.timestamp ?? ""));
  if (!t) return [];
  const eu = `ag:${run.id}`;
  const ev: Evento[] = [];
  const poe = (k: TipoEvento, para: string | null, x: unknown) =>
    ev.push({ t, k, de: eu, para, x: curto(x), sessao: ctx.sessao, projeto: ctx.projeto, grupo: run.ag });

  const c = o.message?.content;

  // O primeiro turno dele é a sessão entregando a tarefa.
  if (o.type === "user" && run.t0 === null) {
    run.t0 = t;
    ev.push({ t, k: "delegou", de: `sessao:${ctx.sessao}`, para: eu, x: run.desc, sessao: ctx.sessao, projeto: ctx.projeto, grupo: run.ag });
  }

  if (o.type === "assistant" && Array.isArray(c)) {
    for (const bruto of c) {
      if (!bruto || typeof bruto !== "object") continue;
      const b = bruto as { type?: unknown; name?: unknown; input?: Record<string, unknown> };
      if (b.type !== "tool_use") continue;
      const i = b.input ?? {};
      if (b.name === "Edit" || b.name === "Write" || b.name === "NotebookEdit") {
        const r = relativo(String(i.file_path ?? i.notebook_path ?? ""), ctx.raiz);
        poe("editou", `arq:${r}`, r);
      } else if (b.name === "Read") {
        const r = relativo(String(i.file_path ?? ""), ctx.raiz);
        poe("leu", `arq:${r}`, r);
      } else if (b.name === "Grep" || b.name === "Glob") {
        poe("buscou", null, i.pattern);
      } else if (b.name === "Bash") {
        if (/\bgit\b[^|;&]*\bcommit\b/.test(String(i.command ?? ""))) poe("commitou", null, i.description || "Grava o commit");
        else poe("rodou", null, i.description || programa(i.command));
      } else {
        poe("usou", null, b.name);
      }
    }
    const usou = c.some((b) => !!b && typeof b === "object" && (b as { type?: unknown }).type === "tool_use");
    if (usou) run.fim = false;
    else if (o.message?.stop_reason === "end_turn") {
      const txt = textoDe(c).trim();
      if (txt) {
        ev.push({ t, k: "entregou", de: eu, para: `sessao:${ctx.sessao}`, x: curto(txt.split("\n")[0]), sessao: ctx.sessao, projeto: ctx.projeto });
        run.fim = true;
      }
    }
  }

  if (ev.length) { run.t1 = t; run.n += ev.length; }
  return ev;
}

export interface EstadoDaSessao { nos: Record<string, string> }
export const novaSessao = (): EstadoDaSessao => ({ nos: {} });

/** Texto que o Claude Code injeta sozinho. Não é pedido do dono. */
const NAO_E_PEDIDO = /^\s*<(task-notification|system-reminder|local-command|command-|bash-|user-prompt-submit)/;

/** Eventos do transcript da sessão principal. */
export function daSessao(o: Linha, _ses: EstadoDaSessao, ctx: ContextoDoGrafo): Evento[] {
  const t = Date.parse(String(o?.timestamp ?? ""));
  if (!t || o.isSidechain) return [];
  const eu = `sessao:${ctx.sessao}`;
  const c = o.message?.content;
  const ev: Evento[] = [];

  if (o.type === "user") {
    // Resultado de ferramenta chega como linha de usuário. Não é o dono falando.
    if (Array.isArray(c) && c.some((b) => !!b && typeof b === "object" && (b as { type?: unknown }).type === "tool_result")) return ev;
    if (o.isMeta || o.isCompactSummary) return ev;
    const txt = textoDe(c);
    if (!txt.trim() || NAO_E_PEDIDO.test(txt)) return ev;
    ev.push({ t, k: "pediu", de: "dono", para: eu, x: curto(txt.replace(/\[Image #\d+\]/g, ""), 160), sessao: ctx.sessao, projeto: ctx.projeto });
    return ev;
  }

  if (o.type !== "assistant" || !Array.isArray(c)) return ev;
  for (const bruto of c) {
    if (!bruto || typeof bruto !== "object") continue;
    const b = bruto as { type?: unknown; name?: unknown; input?: Record<string, unknown> };
    if (b.type !== "tool_use") continue;
    const i = b.input ?? {};
    if (b.name === "Edit" || b.name === "Write") {
      const r = relativo(String(i.file_path ?? ""), ctx.raiz);
      ev.push({ t, k: "editou", de: eu, para: `arq:${r}`, x: r, sessao: ctx.sessao, projeto: ctx.projeto });
    } else if (b.name === "Bash" && i.description) {
      ev.push({ t, k: "rodou", de: eu, para: null, x: curto(i.description), sessao: ctx.sessao, projeto: ctx.projeto });
    }
  }
  return ev;
}
