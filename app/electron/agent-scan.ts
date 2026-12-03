// Varredura dos transcripts. Lê linha a linha: são 1,7 GB no disco deste Mac e
// carregar isso na memória derrubaria o app.
// Nada sai da máquina. Nenhuma conexão de rede é aberta aqui.
import { createReadStream, existsSync, readdirSync, readFileSync, statSync, type Stats } from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import {
  extraiDetalhe, extraiSubagentes, raizDoProjeto, TIPO_PADRAO,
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
  /** Workflow de onde ele saiu, se saiu. É o que o põe sob a subsessão. */
  subsessao: string | null;
  /** Raiz do projeto no disco. Sem ela não dá para abrir o projeto em outro
   *  espaço: o nome curto não diz onde ele mora. */
  projeto_caminho: string;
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
  /** Raiz do projeto daquela sessão. Vai no cache junto com os subagentes,
   *  senão a segunda varredura devolveria caminho vazio. */
  projetoCaminho?: string;
  detalhe?: DetalheDoSubagente | null;
  /** `agent-<id>.meta.json`: quem é o agente, segundo quem o criou. */
  meta?: { agentType?: string; description?: string } | null;
}

export type CacheDeVarredura = Map<string, Entrada>;

export interface OpcoesDeVarredura {
  /** Janela em dias, pela data do arquivo. O padrão cobre um mês de trabalho. */
  dias?: number;
  cache?: CacheDeVarredura;
  agora?: () => number;
}

export const DIAS_PADRAO = 30;

/** `agent-<id>.meta.json` fica ao lado do transcript. É pequeno e tem o papel
 *  e a tarefa do agente — a única fonte quando ninguém o chamou. */
function leMeta(jsonl: string): { agentType?: string; description?: string } | null {
  try {
    return JSON.parse(readFileSync(jsonl.replace(/\.jsonl$/, ".meta.json"), "utf8")) as {
      agentType?: string; description?: string;
    };
  } catch {
    return null;
  }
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
  /** Pasta de workflow no caminho, quando existe. */
  subsessao?: string | null;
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

function desce(dir: string, sessao: string, out: Achado[], wf: string | null = null): void {
  for (const nome of listaOuVazio(dir)) {
    const caminho = join(dir, nome);
    const st = statOuNulo(caminho);
    if (!st) continue;
    // `workflows/wf_<id>/` é a subsessão. O nome dela vale para tudo lá dentro.
    if (st.isDirectory()) desce(caminho, sessao, out, nome.startsWith("wf_") ? nome : wf);
    else if (nome.endsWith(".jsonl")) out.push({ arquivo: caminho, stat: st, tipo: "subagente", sessao, subsessao: wf });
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
  /** Raiz do projeto de cada sessão, para a ação de abrir em outro espaço. */
  const caminhoDoProjeto = new Map<string, string>();
  const detalhes = new Map<string, DetalheDoSubagente & {
    subsessao?: string | null; meta?: { agentType?: string; description?: string } | null;
    espaco?: string; projetoDir?: string;
  }>();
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
          let meta = fresco ? anterior!.meta : undefined;
          if (d === undefined) {
            lidos += 1;
            const linhas: string[] = [];
            await porLinha(a.arquivo, (l) => linhas.push(l));
            d = extraiDetalhe(linhas.join("\n"));
            meta = leMeta(a.arquivo);
            cache.set(a.arquivo, { mtimeMs: a.stat.mtimeMs, size: a.stat.size, detalhe: d, meta });
          }
          if (d) detalhes.set(d.agente_id, {
            ...d, subsessao: a.subsessao ?? null, meta: meta ?? null,
            espaco: raiz.espaco, projetoDir,
          });
          continue;
        }

        if (fresco && anterior!.subs) {
          caminhoDoProjeto.set(a.sessao, anterior!.projetoCaminho ?? "");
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
        caminhoDoProjeto.set(a.sessao, raizProj);
        const achadosDoArquivo = extraiSubagentes(linhas.join("\n"), {
          espaco: raiz.espaco,
          sessao: a.sessao,
          projeto: raizProj ? basename(raizProj) : projetoDir,
        });
        cache.set(a.arquivo, { mtimeMs: a.stat.mtimeMs, size: a.stat.size,
          subs: achadosDoArquivo, projetoCaminho: raizProj });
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
      subsessao: (d as { subsessao?: string | null } | undefined)?.subsessao ?? null,
      projeto_caminho: caminhoDoProjeto.get(s.sessao) ?? "",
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

  // Agente de workflow não é chamado pelo `Agent` do pai: o runtime do Workflow
  // o cria direto, e o id dele não aparece no transcript da sessão. Sem isto a
  // subsessão inteira some do mapa.
  const reivindicados = new Set(completos.map((s) => s.agente_id).filter(Boolean));
  for (const [id, d] of detalhes) {
    if (reivindicados.has(id)) continue;
    const temGitDoOrfao = d.cwd ? raizDoProjeto(d.cwd, temGit) : "";
    completos.push({
      id,
      agente_id: id,
      espaco: d.espaco ?? "",
      projeto: temGitDoOrfao ? basename(temGitDoOrfao) : (d.projetoDir ?? ""),
      sessao: d.sessao ?? "",
      tipo: d.meta?.agentType || TIPO_PADRAO,
      tarefa: d.meta?.description ?? "",
      branch: d.branch,
      inicio: d.inicio ?? "",
      fim: d.terminou ? d.fim : null,
      status: d.terminou ? "concluido" : "rodando",
      duracao_ms: d.terminou && d.inicio && d.fim ? Date.parse(d.fim) - Date.parse(d.inicio) : null,
      chamadas: d.chamadas,
      ultimo_sinal: d.ultimo_sinal,
      ferramentas: d.ferramentas,
      subsessao: d.subsessao ?? null,
      projeto_caminho: temGitDoOrfao,
    });
  }

  return { subagentes: completos, geradoEm: new Date(agora).toISOString(), arquivos, lidos };
}
