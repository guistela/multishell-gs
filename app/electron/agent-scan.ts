// Varredura dos transcripts. Lê linha a linha: são 1,7 GB no disco deste Mac e
// carregar isso na memória derrubaria o app.
// Nada sai da máquina. Nenhuma conexão de rede é aberta aqui.
import { createReadStream, existsSync, readdirSync, statSync, type Stats } from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import {
  extraiDetalhe, extraiSubagentes, raizDoProjeto,
  type DetalheDoSubagente, type Subagente, type UsoDeFerramenta,
} from "./agent-activity.js";

/** Onde ficam os transcripts de um espaço. */
export interface RaizDeEspaco {
  espaco: string;
  /** `<perfil>/providers/claude-code/projects`. */
  projectsDir: string;
}

/** Subagente com o que o transcript dele próprio contou. */
export interface SubagenteCompleto extends Subagente {
  /** Quantas ferramentas ele chamou. `null` = sem transcript próprio. */
  chamadas: number | null;
  /** Última linha gravada por ele. É o sinal de vida mais recente. */
  ultimo_sinal: string | null;
  ferramentas: UsoDeFerramenta[];
}

export interface Varredura {
  subagentes: SubagenteCompleto[];
  geradoEm: string;
  /** Transcripts dentro da janela de dias. */
  arquivos: number;
  /** Quantos precisaram ser lidos. O resto veio do cache. */
  lidos: number;
}

/** O que o cache guarda de cada arquivo. Muda o tamanho ou a data, relê. */
interface Entrada {
  mtimeMs: number;
  size: number;
  subs?: Subagente[];
  detalhe?: DetalheDoSubagente | null;
}

export type CacheDeVarredura = Map<string, Entrada>;

export interface OpcoesDeVarredura {
  /** Janela em dias, pela data do arquivo. O padrão cobre um mês de trabalho. */
  dias?: number;
  cache?: CacheDeVarredura;
  agora?: () => number;
}

export const DIAS_PADRAO = 30;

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

/** Lê o arquivo linha a linha e entrega cada uma. Memória constante. */
async function porLinha(arquivo: string, aoLer: (linha: string) => void): Promise<void> {
  const rl = createInterface({ input: createReadStream(arquivo, { encoding: "utf8" }), crlfDelay: Infinity });
  for await (const linha of rl) aoLer(linha);
}

/** Os dois tipos de arquivo que interessam dentro de um projeto. */
interface Achado {
  arquivo: string;
  stat: Stats;
  /** Transcript da sessão principal, ou de um subagente. */
  tipo: "sessao" | "subagente";
  sessao: string;
}

/** Desce no projeto atrás de transcripts. `subagents/` pode ter pasta de
 *  workflow no meio, então a busca é recursiva a partir da sessão. */
function achados(projetoDir: string): Achado[] {
  const out: Achado[] = [];
  for (const nome of listaOuVazio(projetoDir)) {
    const caminho = join(projetoDir, nome);
    const st = statOuNulo(caminho);
    if (!st) continue;
    if (st.isFile() && nome.endsWith(".jsonl")) {
      out.push({ arquivo: caminho, stat: st, tipo: "sessao", sessao: nome.slice(0, -6) });
      continue;
    }
    if (!st.isDirectory()) continue;
    const subagents = join(caminho, "subagents");
    if (existsSync(subagents)) desce(subagents, nome, out);
  }
  return out;
}

function desce(dir: string, sessao: string, out: Achado[]): void {
  for (const nome of listaOuVazio(dir)) {
    const caminho = join(dir, nome);
    const st = statOuNulo(caminho);
    if (!st) continue;
    if (st.isDirectory()) desce(caminho, sessao, out);
    else if (nome.endsWith(".jsonl")) out.push({ arquivo: caminho, stat: st, tipo: "subagente", sessao });
  }
}

/** Memória de quem tem `.git`, por varredura. Evita stat repetido no mesmo dir. */
function criaTemGit(): (dir: string) => boolean {
  const visto = new Map<string, boolean>();
  return (dir) => {
    const v = visto.get(dir);
    if (v !== undefined) return v;
    const tem = existsSync(join(dir, ".git"));
    visto.set(dir, tem);
    return tem;
  };
}

export async function varre(raizes: RaizDeEspaco[], opts: OpcoesDeVarredura = {}): Promise<Varredura> {
  const agora = (opts.agora ?? Date.now)();
  const corte = agora - (opts.dias ?? DIAS_PADRAO) * 86_400_000;
  const cache = opts.cache ?? new Map<string, Entrada>();
  const temGit = criaTemGit();

  const subs: Subagente[] = [];
  const detalhes = new Map<string, DetalheDoSubagente>();
  let arquivos = 0;
  let lidos = 0;

  for (const raiz of raizes) {
    for (const projetoDir of listaOuVazio(raiz.projectsDir)) {
      const dir = join(raiz.projectsDir, projetoDir);
      if (!statOuNulo(dir)?.isDirectory()) continue;

      // A janela vale pela sessão inteira. Cortar arquivo a arquivo separaria o
      // pai do subagente, e sem o relatório final dele o status fica errado.
      const todos = achados(dir);
      const maisNovo = new Map<string, number>();
      for (const a of todos) maisNovo.set(a.sessao, Math.max(maisNovo.get(a.sessao) ?? 0, a.stat.mtimeMs));

      for (const a of todos) {
        if ((maisNovo.get(a.sessao) ?? 0) < corte) continue;
        arquivos += 1;

        const anterior = cache.get(a.arquivo);
        const fresco = anterior && anterior.mtimeMs === a.stat.mtimeMs && anterior.size === a.stat.size;

        if (a.tipo === "subagente") {
          let d = fresco ? anterior!.detalhe : undefined;
          if (d === undefined) {
            lidos += 1;
            const linhas: string[] = [];
            await porLinha(a.arquivo, (l) => linhas.push(l));
            d = extraiDetalhe(linhas.join("\n"));
            cache.set(a.arquivo, { mtimeMs: a.stat.mtimeMs, size: a.stat.size, detalhe: d });
          }
          if (d) detalhes.set(d.agente_id, d);
          continue;
        }

        if (fresco && anterior!.subs) {
          subs.push(...anterior!.subs);
          continue;
        }
        lidos += 1;
        // O projeto sai do primeiro `cwd` do arquivo: é onde a sessão nasceu.
        let cwd = "";
        const linhas: string[] = [];
        await porLinha(a.arquivo, (l) => {
          if (!cwd && l.includes('"cwd"')) {
            try {
              const c = (JSON.parse(l) as { cwd?: unknown }).cwd;
              if (typeof c === "string") cwd = c;
            } catch {
              // Linha pela metade. A próxima resolve.
            }
          }
          if (l.includes('"tool_use"') || l.includes('"tool_result"')) linhas.push(l);
        });
        const raizProj = raizDoProjeto(cwd, temGit);
        const achadosDoArquivo = extraiSubagentes(linhas.join("\n"), {
          espaco: raiz.espaco,
          sessao: a.sessao,
          projeto: raizProj ? basename(raizProj) : projetoDir,
        });
        cache.set(a.arquivo, { mtimeMs: a.stat.mtimeMs, size: a.stat.size, subs: achadosDoArquivo });
        subs.push(...achadosDoArquivo);
      }
    }
  }

  const completos: SubagenteCompleto[] = subs.map((s) => {
    const d = s.agente_id ? detalhes.get(s.agente_id) : undefined;
    const completo: SubagenteCompleto = {
      ...s,
      chamadas: d ? d.chamadas : null,
      ultimo_sinal: d ? d.ultimo_sinal : null,
      ferramentas: d ? d.ferramentas : [],
    };
    // O pai do agente assíncrono nunca diz que ele acabou. Quem diz é o
    // relatório final no transcript dele. Sem isso tudo ficaria "rodando".
    if (d?.terminou && completo.status === "rodando") {
      completo.status = "concluido";
      completo.fim = d.fim;
      const ini = Date.parse(completo.inicio);
      const fim = d.fim ? Date.parse(d.fim) : NaN;
      completo.duracao_ms = Number.isFinite(ini) && Number.isFinite(fim) ? fim - ini : null;
    }
    return completo;
  });

  return { subagentes: completos, geradoEm: new Date(agora).toISOString(), arquivos, lidos };
}
