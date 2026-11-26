// Quem são os subagentes, em que projeto trabalham e como estão.
// Tudo sai dos transcripts que o Claude Code já grava: nada é instrumentado.
// O arquivo é JSON por linha. Cada chamada de subagente é um `tool_use` com
// `name: "Agent"`; a resposta dele é o `tool_result` do mesmo id.
import { dirname } from "node:path";

export type StatusAgente = "rodando" | "concluido" | "falhou";

/** Um subagente, do ponto de vista de quem olha o painel. */
export interface Subagente {
  /** O `tool_use_id`. Único dentro da sessão. */
  id: string;
  /** `agentId`. É por ele que se acha o transcript próprio do subagente. */
  agente_id: string | null;
  espaco: string;
  projeto: string;
  sessao: string;
  /** `subagent_type`. Sem ele, o Claude Code usa o general-purpose. */
  tipo: string;
  tarefa: string;
  branch: string | null;
  inicio: string;
  fim: string | null;
  status: StatusAgente;
  duracao_ms: number | null;
}

/** De onde o subagente foi chamado. O transcript não guarda nada disso. */
export interface ContextoDaSessao {
  espaco: string;
  sessao: string;
  projeto: string;
}

/** Tipo que o Claude Code assume quando a chamada não diz qual. */
export const TIPO_PADRAO = "general-purpose";

/** Marca do worktree que o próprio Claude Code cria por agente. Ele fica
 *  dentro do projeto, então o caminho tem de voltar para antes dele. */
const WORKTREES = "/.claude/worktrees/";

/** Raiz do projeto a partir do diretório de trabalho. Worktree de agente conta
 *  como o projeto que o hospeda, senão cada agente viraria um projeto novo. */
export function raizDoProjeto(cwd: string, temGit: (dir: string) => boolean): string {
  if (!cwd) return "";
  const corte = cwd.indexOf(WORKTREES);
  const base = corte === -1 ? cwd : cwd.slice(0, corte);
  let dir = base;
  while (dir && dir !== "/") {
    if (temGit(dir)) return dir;
    const pai = dirname(dir);
    if (pai === dir) break;
    dir = pai;
  }
  return base;
}

function blocos(linha: string): Array<Record<string, unknown>> {
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(linha) as Record<string, unknown>;
  } catch {
    return [];
  }
  const msg = d.message as { content?: unknown } | undefined;
  const c = msg?.content;
  if (!Array.isArray(c)) return [];
  // O timestamp e o resultado moram na linha, não no bloco. Viajam junto.
  return c.filter((b): b is Record<string, unknown> => !!b && typeof b === "object")
    .map((b) => ({ ...b, __ts: d.timestamp, __branch: d.gitBranch, __res: d.toolUseResult }));
}

/** Lê um transcript inteiro e devolve os subagentes dele.
 *  Linha quebrada é pulada: transcript aberto termina no meio de uma. */
export function extraiSubagentes(texto: string, ctx: ContextoDaSessao): Subagente[] {
  const abertos = new Map<string, Subagente>();
  const ordem: string[] = [];

  for (const linha of texto.split("\n")) {
    // Filtro barato antes do parse: a maioria das linhas não interessa.
    if (!linha || (!linha.includes('"tool_use"') && !linha.includes('"tool_result"'))) continue;

    for (const b of blocos(linha)) {
      const ts = typeof b.__ts === "string" ? b.__ts : "";

      if (b.type === "tool_use" && b.name === "Agent") {
        const id = String(b.id ?? "");
        if (!id) continue;
        const entrada = (b.input ?? {}) as Record<string, unknown>;
        abertos.set(id, {
          id,
          espaco: ctx.espaco,
          projeto: ctx.projeto,
          sessao: ctx.sessao,
          agente_id: null,
          tipo: String(entrada.subagent_type || TIPO_PADRAO),
          tarefa: String(entrada.description ?? ""),
          branch: typeof b.__branch === "string" ? b.__branch : null,
          inicio: ts,
          fim: null,
          status: "rodando",
          duracao_ms: null,
        });
        ordem.push(id);
        continue;
      }

      if (b.type === "tool_result") {
        const s = abertos.get(String(b.tool_use_id ?? ""));
        if (!s) continue;
        const res = (b.__res ?? {}) as Record<string, unknown>;
        if (typeof res.agentId === "string") s.agente_id = res.agentId;
        // Agente assíncrono responde na hora só dizendo que subiu. Quem conta
        // o fim dele é o transcript dele, não este resultado.
        if (res.status === "async_launched") continue;
        s.fim = ts || null;
        s.status = b.is_error ? "falhou" : "concluido";
        const ini = Date.parse(s.inicio);
        const fim = s.fim ? Date.parse(s.fim) : NaN;
        s.duracao_ms = Number.isFinite(ini) && Number.isFinite(fim) ? fim - ini : null;
      }
    }
  }

  return ordem.map((id) => abertos.get(id)!).filter(Boolean);
}

/** Uma linha do resumo: quantos e em que estado. */
export interface Fatia {
  chave: string;
  total: number;
  rodando: number;
  concluido: number;
  falhou: number;
}

export interface Resumo {
  totais: { total: number; rodando: number; concluido: number; falhou: number };
  porProjeto: Fatia[];
  porEspaco: Fatia[];
  porTipo: Fatia[];
}

/** Agrupa por uma chave. A ordem é a do maior total: é o que o olho procura. */
function agrupa(subs: Subagente[], chaveDe: (s: Subagente) => string): Fatia[] {
  const mapa = new Map<string, Fatia>();
  for (const s of subs) {
    const chave = chaveDe(s);
    const f = mapa.get(chave) ?? { chave, total: 0, rodando: 0, concluido: 0, falhou: 0 };
    f.total += 1;
    f[s.status] += 1;
    mapa.set(chave, f);
  }
  return [...mapa.values()].sort((a, b) => b.total - a.total || a.chave.localeCompare(b.chave));
}

export function resumo(subs: Subagente[]): Resumo {
  const totais = { total: subs.length, rodando: 0, concluido: 0, falhou: 0 };
  for (const s of subs) totais[s.status] += 1;
  return {
    totais,
    porProjeto: agrupa(subs, (s) => s.projeto),
    porEspaco: agrupa(subs, (s) => s.espaco),
    porTipo: agrupa(subs, (s) => s.tipo),
  };
}


/** Quantas vezes cada ferramenta apareceu. */
export interface UsoDeFerramenta { chave: string; total: number }

/** O que o transcript do próprio subagente conta sobre o trabalho dele. */
export interface DetalheDoSubagente {
  agente_id: string;
  sessao: string | null;
  cwd: string | null;
  branch: string | null;
  inicio: string | null;
  /** Timestamp da última linha. É o sinal de vida mais recente dele. */
  ultimo_sinal: string | null;
  /** A última linha é o relatório final dele (`stop_reason: "end_turn"`). */
  terminou: boolean;
  /** Quando terminou. `null` enquanto ainda trabalha. */
  fim: string | null;
  /** Quantas ferramentas ele chamou. Mede o tamanho do trabalho. */
  chamadas: number;
  ferramentas: UsoDeFerramenta[];
}

/** Lê `<sessao>/subagents/agent-<id>.jsonl`. Sem `agentId` não há o que ligar. */
export function extraiDetalhe(texto: string): DetalheDoSubagente | null {
  let id = "";
  let sessao: string | null = null;
  let cwd: string | null = null;
  let branch: string | null = null;
  let inicio: string | null = null;
  let ultimo: string | null = null;
  let chamadas = 0;
  let terminou = false;
  const ferramentas = new Map<string, number>();

  for (const linha of texto.split("\n")) {
    if (!linha) continue;
    let d: Record<string, unknown>;
    try {
      d = JSON.parse(linha) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (!id && typeof d.agentId === "string") id = d.agentId;
    if (sessao === null && typeof d.sessionId === "string") sessao = d.sessionId;
    if (cwd === null && typeof d.cwd === "string") cwd = d.cwd;
    if (branch === null && typeof d.gitBranch === "string") branch = d.gitBranch;
    if (typeof d.timestamp === "string") {
      if (inicio === null) inicio = d.timestamp;
      ultimo = d.timestamp;
    }
    const msg = d.message as { content?: unknown; stop_reason?: unknown } | undefined;
    // Vale sempre a última linha vista: uma ferramenta depois do relatório
    // significa que o agente voltou ao trabalho.
    if (d.type === "assistant") terminou = msg?.stop_reason === "end_turn";
    else if (d.type === "user") terminou = false;
    const c = msg?.content;
    if (!Array.isArray(c)) continue;
    for (const b of c) {
      if (b && typeof b === "object" && (b as Record<string, unknown>).type === "tool_use") {
        chamadas += 1;
        const nome = String((b as Record<string, unknown>).name ?? "?");
        ferramentas.set(nome, (ferramentas.get(nome) ?? 0) + 1);
      }
    }
  }

  if (!id) return null;
  return {
    agente_id: id, sessao, cwd, branch, inicio, ultimo_sinal: ultimo, chamadas,
    terminou, fim: terminou ? ultimo : null,
    ferramentas: [...ferramentas.entries()]
      .map(([chave, total]) => ({ chave, total }))
      .sort((a, b) => b.total - a.total || a.chave.localeCompare(b.chave)),
  };
}
