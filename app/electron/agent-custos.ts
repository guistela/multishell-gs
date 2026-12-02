// Custo do time, somado do que o Claude Code já grava em `message.usage`.
// Nenhuma estimativa: os quatro tipos de token vêm do transcript.
// A tabela de preço é dado, não código: quem usa outro provedor troca o JSON.

/** Tokens de uma resposta. */
export interface Uso {
  modelo: string;
  entrada: number;
  saida: number;
  /** Lido do cache. Custa bem menos que entrada nova — é onde mora a economia. */
  cache_leitura: number;
  cache_escrita: number;
  /** Subconjunto da saída. Entra no relatório, não na conta. */
  pensamento: number;
}

/** Preço por milhão de tokens, na moeda que quem usa quiser. */
export interface Preco {
  entrada: number;
  saida: number;
  cache_leitura: number;
  cache_escrita: number;
}

export type TabelaDePrecos = Record<string, Preco>;

/** Preços públicos em dólar por milhão de tokens. Quem usa pode substituir:
 *  modelo fora desta tabela custa zero, nunca um palpite. */
export const PRECOS: TabelaDePrecos = {
  "claude-opus-5-5": { entrada: 5, saida: 25, cache_leitura: 0.5, cache_escrita: 6.25 },
  "claude-sonnet-5-5": { entrada: 3, saida: 15, cache_leitura: 0.3, cache_escrita: 3.75 },
  "claude-haiku-5-5": { entrada: 1, saida: 5, cache_leitura: 0.1, cache_escrita: 1.25 },
};

const POR_MILHAO = 1_000_000;

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/** Lê uma linha do transcript. Sem `usage` não há o que contar. */
export function extraiUso(linha: string): Uso | null {
  if (!linha.includes('"usage"')) return null;
  let d: { message?: { model?: unknown; usage?: Record<string, unknown> } };
  try {
    d = JSON.parse(linha) as typeof d;
  } catch {
    return null;
  }
  const u = d.message?.usage;
  if (!u || typeof u !== "object") return null;
  const det = u.output_tokens_details as Record<string, unknown> | undefined;
  return {
    modelo: String(d.message?.model ?? "?"),
    entrada: num(u.input_tokens),
    saida: num(u.output_tokens),
    cache_leitura: num(u.cache_read_input_tokens),
    cache_escrita: num(u.cache_creation_input_tokens),
    pensamento: num(det?.thinking_tokens),
  };
}

/** Custo de um uso. Modelo que a tabela não conhece custa zero. */
export function custoDe(u: Uso, precos: TabelaDePrecos): number {
  const p = precos[u.modelo];
  if (!p) return 0;
  return (u.entrada * p.entrada + u.saida * p.saida
    + u.cache_leitura * p.cache_leitura + u.cache_escrita * p.cache_escrita) / POR_MILHAO;
}

export interface TotalDeCusto {
  entrada: number;
  saida: number;
  cache_leitura: number;
  cache_escrita: number;
  pensamento: number;
  tokens: number;
  custo: number;
  /** O que o cache poupou: a diferença entre ler do cache e mandar de novo. */
  economia_cache: number;
  por_modelo: Record<string, { tokens: number; custo: number }>;
}

export function somaCustos(usos: Uso[], precos: TabelaDePrecos = PRECOS): TotalDeCusto {
  const t: TotalDeCusto = {
    entrada: 0, saida: 0, cache_leitura: 0, cache_escrita: 0, pensamento: 0,
    tokens: 0, custo: 0, economia_cache: 0, por_modelo: {},
  };
  for (const u of usos) {
    t.entrada += u.entrada;
    t.saida += u.saida;
    t.cache_leitura += u.cache_leitura;
    t.cache_escrita += u.cache_escrita;
    t.pensamento += u.pensamento;
    const custo = custoDe(u, precos);
    t.custo += custo;
    const p = precos[u.modelo];
    if (p) t.economia_cache += u.cache_leitura * (p.entrada - p.cache_leitura) / POR_MILHAO;
    const m = t.por_modelo[u.modelo] ?? { tokens: 0, custo: 0 };
    m.tokens += u.entrada + u.saida + u.cache_leitura + u.cache_escrita;
    m.custo += custo;
    t.por_modelo[u.modelo] = m;
  }
  t.tokens = t.entrada + t.saida + t.cache_leitura + t.cache_escrita;
  return t;
}
