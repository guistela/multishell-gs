// A linha do tempo: cursor, reprodução e o histograma de atividade.
// Puro de propósito — a tela só desenha o que estas funções decidem.

export interface Janela { de: number; ate: number }

/** Atalhos de janela, os mesmos do painel que serviu de referência. */
export const JANELAS: Array<{ rotulo: string; ms: number | null }> = [
  { rotulo: "1 h", ms: 3_600_000 },
  { rotulo: "6 h", ms: 6 * 3_600_000 },
  { rotulo: "24 h", ms: 24 * 3_600_000 },
  { rotulo: "7 d", ms: 7 * 24 * 3_600_000 },
  { rotulo: "Tudo", ms: null },
];

export const VELOCIDADES = [1, 10, 60, 300, 1800];

/** Onde o instante cai na barra, de 0 a 1. Fora da janela, prende na borda. */
export function fracaoDe(t: number, j: Janela): number {
  const total = j.ate - j.de;
  if (total <= 0) return 0;
  return Math.min(1, Math.max(0, (t - j.de) / total));
}

export function tempoEm(fracao: number, j: Janela): number {
  return j.de + (j.ate - j.de) * Math.min(1, Math.max(0, fracao));
}

/** Avança o cursor. Para no fim: passar disso esvaziaria a tela. */
export function avanca(t: number, j: Janela, velocidade: number, dtMs: number): number {
  return Math.min(j.ate, t + velocidade * dtMs);
}

/** Atividade por fatia de tempo. É o relevo embaixo da barra. */
export function histograma(marcas: number[], j: Janela, baldes: number): number[] {
  const out = new Array(baldes).fill(0) as number[];
  const total = j.ate - j.de;
  if (total <= 0 || baldes <= 0) return out;
  for (const m of marcas) {
    if (m < j.de || m > j.ate) continue;
    const i = Math.min(baldes - 1, Math.floor(((m - j.de) / total) * baldes));
    out[i] += 1;
  }
  return out;
}
