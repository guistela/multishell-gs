// Leitura ao vivo dos transcripts. Cada arquivo é lido do ponto em que parou:
// eles só crescem, e reler do zero a cada volta queimaria o CPU à toa.
// Só leitura. Nada sai da máquina.
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync, type Stats } from "node:fs";
import { basename, join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import {
  daSessao, doAgente, novaSessao, novoRun,
  type ContextoDoGrafo, type EstadoDaSessao, type Evento, type Run,
} from "./agent-events.js";
import type { RaizDeEspaco } from "./agent-scan.js";
import { extraiUso, somaCustos, type TotalDeCusto, type Uso } from "./agent-custos.js";

/** Teto de eventos guardados. O painel mostra uma janela, não a história toda. */
export const TETO_PADRAO = 4000;

/** Pedaço máximo lido de uma vez. */
const BLOCO = 4 << 20;

/** Janela do "ao vivo". Transcript parado há mais que isso não é trabalho de
 *  agora: segui-lo custaria uma volta de 18s neste Mac, por nada. */
export const JANELA_PADRAO = 6 * 3600_000;

/** História lida de um arquivo que entra agora. Transcript de 60 MB não pode
 *  ser lido inteiro só para mostrar o que aconteceu nos últimos minutos. */
export const MAX_HISTORICO = 2 << 20;

interface Fonte {
  caminho: string;
  tipo: "ses" | "ag";
  /** Byte onde a próxima leitura começa. */
  off: number;
  /** Sobra da última linha, que ainda não terminou. */
  resto: string;
  dec: StringDecoder;
  ctx: ContextoDoGrafo;
  /** Entrou pelo meio do arquivo: a primeira linha lida está quebrada. */
  cortado: boolean;
  run?: Run;
  ses?: EstadoDaSessao;
}

export interface OpcoesAoVivo {
  raizes: () => RaizDeEspaco[];
  teto?: number;
  /** Idade máxima do transcript para ele ser seguido. */
  janelaMs?: number;
  maxHistoricoBytes?: number;
  agora?: () => number;
  /** Injetável para teste: conta quantas vezes cada pasta é listada. */
  lista?: (dir: string) => string[];
}

export interface ResultadoDaVolta {
  novos: number;
  fontes: number;
}

function statOuNulo(p: string): Stats | null {
  try {
    return statSync(p);
  } catch {
    return null;
  }
}

function listaOuVazio(p: string): string[] {
  try {
    return readdirSync(p);
  } catch {
    return [];
  }
}

function jsonOuPadrao<T>(arquivo: string, padrao: T): T {
  try {
    return JSON.parse(readFileSync(arquivo, "utf8")) as T;
  } catch {
    return padrao;
  }
}

export class AoVivo {
  private readonly fontes = new Map<string, Fonte>();
  private readonly lista: Evento[] = [];
  /** Tokens por agente e por sessão. Contados no mesmo passo da leitura: uma
   *  segunda passada pelos mesmos GB sairia caro por nada. */
  private readonly usoPorAgente = new Map<string, Uso[]>();
  private readonly usoPorSessao = new Map<string, Uso[]>();
  private readonly teto: number;
  private readonly janelaMs: number;
  private readonly maxHistorico: number;
  private readonly agora: () => number;
  private readonly listar: (dir: string) => string[];
  /** mtime da última listagem de cada pasta. Pasta só muda de mtime quando
   *  ganha ou perde entrada, então listar de novo sem isso é desperdício. */
  private readonly dirs = new Map<string, number>();
  /** Transcripts já vistos mas ainda fora da janela. A pasta não muda quando
   *  um deles volta a crescer, então o mtime de cada um é conferido por volta.
   *  Custa um stat por arquivo, não um readdir por pasta. */
  /** Pastas de projeto de cada raiz, da última listagem. */
  private readonly projetos = new Map<string, string[]>();
  private readonly candidatos = new Map<string, { tipo: "ses" | "ag"; sessao: string; projetoDir: string; id?: string }>();
  private voltas = 0;

  constructor(private readonly opts: OpcoesAoVivo) {
    this.teto = opts.teto ?? TETO_PADRAO;
    this.janelaMs = opts.janelaMs ?? JANELA_PADRAO;
    this.maxHistorico = opts.maxHistoricoBytes ?? MAX_HISTORICO;
    this.agora = opts.agora ?? Date.now;
    this.listar = opts.lista ?? listaOuVazio;
  }

  /** Eventos em ordem de tempo. */
  eventos(): Evento[] {
    return this.lista;
  }

  /** Custo somado: total, por agente e por sessão. */
  custos(): { total: TotalDeCusto; porAgente: Record<string, TotalDeCusto>; porSessao: Record<string, TotalDeCusto> } {
    const todos: Uso[] = [];
    const porAgente: Record<string, TotalDeCusto> = {};
    const porSessao: Record<string, TotalDeCusto> = {};
    for (const [id, usos] of this.usoPorAgente) { porAgente[id] = somaCustos(usos); todos.push(...usos); }
    for (const [id, usos] of this.usoPorSessao) { porSessao[id] = somaCustos(usos); todos.push(...usos); }
    return { total: somaCustos(todos), porAgente, porSessao };
  }

  /** Uma volta: procura arquivos novos e lê o que cresceu. */
  tick(): ResultadoDaVolta {
    // Procura em toda volta. Subagente nasce no meio do trabalho, e atrasar a
    // descoberta faria o grafo mostrar um agente que já está no fim.
    this.descobre();
    this.acordaCandidatos();
    this.voltas += 1;

    let novos = 0;
    for (const f of this.fontes.values()) novos += this.le(f);
    if (novos > 0) {
      this.lista.sort((a, b) => a.t - b.t);
      if (this.lista.length > this.teto) this.lista.splice(0, this.lista.length - this.teto);
    }
    return { novos, fontes: this.fontes.size };
  }

  private registra(caminho: string, tipo: "ses" | "ag", ctx: ContextoDoGrafo, st: Stats, id?: string): void {
    if (this.fontes.has(caminho)) return;
    // Entra pelo fim quando o arquivo é grande. O primeiro pedaço lido começa
    // no meio de uma linha, então `resto` nasce sujo e a primeira é descartada.
    const recuo = Math.max(0, st.size - this.maxHistorico);
    const f: Fonte = { caminho, tipo, off: recuo, resto: "", dec: new StringDecoder("utf8"), ctx, cortado: recuo > 0 };
    if (tipo === "ag") {
      const meta = jsonOuPadrao<{ agentType?: string; description?: string }>(caminho.replace(/\.jsonl$/, ".meta.json"), {});
      f.run = novoRun(id ?? "?", meta);
    } else {
      f.ses = novaSessao();
    }
    this.fontes.set(caminho, f);
  }

  /** Candidato que voltou a crescer entra agora. */
  private acordaCandidatos(): void {
    const corte = this.agora() - this.janelaMs;
    for (const [caminho, c] of [...this.candidatos]) {
      const st = statOuNulo(caminho);
      if (!st) { this.candidatos.delete(caminho); continue; }
      if (st.mtimeMs < corte) continue;
      this.candidatos.delete(caminho);
      this.registra(caminho, c.tipo, this.contexto(caminho, c.sessao, c.projetoDir), st, c.id);
    }
  }

  /** Entradas da pasta, ou `null` se ela não mudou desde a última volta. */
  private listaSeMudou(dir: string): string[] | null {
    const st = statOuNulo(dir);
    if (!st) return null;
    if (this.dirs.get(dir) === st.mtimeMs) return null;
    this.dirs.set(dir, st.mtimeMs);
    return this.listar(dir);
  }

  private descobre(): void {
    const corte = this.agora() - this.janelaMs;
    for (const raiz of this.opts.raizes()) {
      // Pasta de projetos parada: vale a lista da última vez. Projeto novo só
      // aparece quando ela muda de mtime, e aí a listagem acontece de novo.
      const achadas = this.listaSeMudou(raiz.projectsDir);
      if (achadas !== null) this.projetos.set(raiz.projectsDir, achadas);
      for (const projetoDir of this.projetos.get(raiz.projectsDir) ?? []) {
        const dir = join(raiz.projectsDir, projetoDir);
        if (!statOuNulo(dir)?.isDirectory()) continue;

        // A pasta do projeto só muda quando nasce sessão. O `subagents` de cada
        // sessão é visitado sempre: é lá que o agente novo aparece.
        const entradas = this.listaSeMudou(dir) ?? this.sessoesConhecidas(dir);
        for (const nome of entradas) {
          const caminho = join(dir, nome);
          const st = statOuNulo(caminho);
          if (!st) continue;

          if (st.isFile() && nome.endsWith(".jsonl")) {
            const sessao = nome.slice(0, -6);
            if (st.mtimeMs < corte) { this.candidatos.set(caminho, { tipo: "ses", sessao, projetoDir }); continue; }
            this.registra(caminho, "ses", this.contexto(caminho, sessao, projetoDir), st);
            continue;
          }
          if (!st.isDirectory()) continue;

          // Os subagentes da sessão. Workflow põe mais uma pasta no meio.
          const subagents = join(caminho, "subagents");
          if (statOuNulo(subagents)) this.desceSub(subagents, nome, projetoDir, corte);
        }
      }
    }
  }

  /** Pastas de sessão já vistas neste projeto. Usadas quando a pasta do projeto
   *  não mudou: o `subagents` dentro delas ainda precisa ser olhado. */
  private sessoesConhecidas(dir: string): string[] {
    const out: string[] = [];
    for (const d of this.dirs.keys()) {
      if (!d.startsWith(`${dir}/`)) continue;
      const resto = d.slice(dir.length + 1);
      const barra = resto.indexOf("/");
      const sessao = barra === -1 ? resto : resto.slice(0, barra);
      if (sessao && !out.includes(sessao)) out.push(sessao);
    }
    return out;
  }

  private desceSub(dir: string, sessao: string, projetoDir: string, corte: number): void {
    const entradas = this.listaSeMudou(dir);
    if (entradas === null) return;
    for (const nome of entradas) {
      const caminho = join(dir, nome);
      const st = statOuNulo(caminho);
      if (!st) continue;
      if (st.isDirectory()) { this.desceSub(caminho, sessao, projetoDir, corte); continue; }
      const m = /^agent-(.+)\.jsonl$/.exec(nome);
      if (!m) continue;
      if (st.mtimeMs < corte) { this.candidatos.set(caminho, { tipo: "ag", sessao, projetoDir, id: m[1] }); continue; }
      this.registra(caminho, "ag", this.contexto(caminho, sessao, projetoDir), st, m[1]);
    }
  }

  /** Projeto e raiz saem do primeiro `cwd` do arquivo. Sem ele, vale a pasta. */
  private contexto(caminho: string, sessao: string, projetoDir: string): ContextoDoGrafo {
    let cwd = "";
    try {
      const inicio = readFileSync(caminho, "utf8").slice(0, 64 * 1024);
      for (const l of inicio.split("\n")) {
        if (!l.includes('"cwd"')) continue;
        try {
          const c = (JSON.parse(l) as { cwd?: unknown }).cwd;
          if (typeof c === "string") { cwd = c; break; }
        } catch {
          // Linha cortada no fim do pedaço lido. A próxima resolve.
        }
      }
    } catch {
      // Arquivo sumiu entre o readdir e o read.
    }
    const raiz = cwd.replace(/\/\.claude\/worktrees\/[^/]+.*$/, "");
    return { sessao, projeto: raiz ? basename(raiz) : projetoDir, raiz };
  }

  /** Lê o que cresceu desde a última volta. Devolve quantos eventos saíram. */
  private le(f: Fonte): number {
    const st = statOuNulo(f.caminho);
    if (!st) return 0;
    // Arquivo que encolheu foi trocado. Começa de novo.
    if (st.size < f.off) { f.off = 0; f.resto = ""; f.dec = new StringDecoder("utf8"); }
    if (st.size === f.off) return 0;

    let novos = 0;
    let fd: number;
    try {
      fd = openSync(f.caminho, "r");
    } catch {
      return 0;
    }
    const buf = Buffer.alloc(Math.min(st.size - f.off, BLOCO));
    try {
      while (f.off < st.size) {
        const n = readSync(fd, buf, 0, Math.min(buf.length, st.size - f.off), f.off);
        if (!n) break;
        f.off += n;
        const linhas = (f.resto + f.dec.write(buf.subarray(0, n))).split("\n");
        // A última pode estar pela metade: ela espera a próxima volta.
        f.resto = linhas.pop() ?? "";
        for (const l of linhas) {
          if (f.cortado) { f.cortado = false; continue; }
          if (!l) continue;
          const uso = extraiUso(l);
          if (uso) {
            const mapa = f.tipo === "ag" ? this.usoPorAgente : this.usoPorSessao;
            const chave = f.tipo === "ag" ? (f.run?.id ?? "?") : f.ctx.sessao;
            const lista = mapa.get(chave) ?? [];
            lista.push(uso);
            mapa.set(chave, lista);
          }
          if (f.tipo === "ses" && !l.includes('"type":"user"') && !l.includes('"tool_use"')) continue;
          let o: Record<string, unknown>;
          try {
            o = JSON.parse(l) as Record<string, unknown>;
          } catch {
            continue;
          }
          const saiu = f.tipo === "ag" ? doAgente(o, f.run!, f.ctx) : daSessao(o, f.ses!, f.ctx);
          for (const e of saiu) { this.lista.push(e); novos += 1; }
        }
      }
    } finally {
      closeSync(fd);
    }
    return novos;
  }
}
