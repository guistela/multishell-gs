// Uma varredura de `ps` serve todo mundo por um tempo.
// Motivo: `ps -A` percorre a tabela inteira de processos. Nesta máquina, com
// ~1000 processos, isso custa 250ms. O painel pedia de 2 em 2 segundos, por
// janela aberta: 12% de um núcleo queimados para sempre, só em medir.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { cpuByRoot, memoryByRoot, parsePsOutput, type ProcRow } from "./process-memory.js";

const execFileAsync = promisify(execFile);

/** Idade máxima da varredura. Métrica de memória não muda em 1,5s a ponto de
 *  valer outra passada na tabela de processos. */
export const IDADE_MAXIMA_MS = 1500;

export interface Estatisticas {
  memory: Record<number, number>;
  cpu: Record<number, number>;
}

export interface OpcoesDoLeitor {
  /** Injetável para teste. O padrão chama o `ps` do sistema. */
  ps?: () => Promise<string>;
  agora?: () => number;
  idadeMaximaMs?: number;
}

async function psDoSistema(): Promise<string> {
  const { stdout } = await execFileAsync("ps", ["-Ao", "pid=,ppid=,rss=,%cpu="], {
    timeout: 4000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout;
}

/**
 * Leitor com cache. Chamadas próximas no tempo dividem uma varredura só, e as
 * simultâneas esperam a mesma promessa em vez de abrir outro processo.
 */
export function criaLeitorDeProcessos(opts: OpcoesDoLeitor = {}): (roots: number[]) => Promise<Estatisticas> {
  const ps = opts.ps ?? psDoSistema;
  const agora = opts.agora ?? Date.now;
  const idadeMaxima = opts.idadeMaximaMs ?? IDADE_MAXIMA_MS;

  let linhas: ProcRow[] | null = null;
  let lidoEm = -Infinity;
  let andando: Promise<ProcRow[] | null> | null = null;

  const varre = async (): Promise<ProcRow[] | null> => {
    try {
      return parsePsOutput(await ps());
    } catch {
      // Métrica é acessório: sem ela o painel mostra traço, e nada quebra.
      return null;
    }
  };

  return async (roots: number[]): Promise<Estatisticas> => {
    if (roots.length === 0) return { memory: {}, cpu: {} };

    if (linhas === null || agora() - lidoEm > idadeMaxima) {
      // Quem chegar enquanto a varredura corre espera esta mesma promessa.
      andando ??= varre().finally(() => { andando = null; });
      const novas = await andando;
      if (novas) {
        linhas = novas;
        lidoEm = agora();
      }
    }

    if (!linhas) return { memory: {}, cpu: {} };
    return { memory: memoryByRoot(linhas, roots), cpu: cpuByRoot(linhas, roots) };
  };
}
