// Som de cada aviso novo. Só arquivo do próprio macOS: nada baixado, nada
// embutido no bundle. Fora do macOS sobra o beep do sistema.
import { execFile } from "node:child_process";

/** Que tipo de som o aviso merece. */
export type SomKind = "pergunta" | "pronto" | "atencao";

/** Onde o macOS guarda os sons do sistema. */
export const DIR_SONS = "/System/Library/Sounds";

/** Um som por tipo. Diferentes de propósito: eu reconheço sem olhar a tela. */
export const SONS: Record<SomKind, string> = {
  // Pergunta espera por mim. Som longo, impossível de ignorar.
  pergunta: `${DIR_SONS}/Submarine.aiff`,
  // Turno terminado. Som curto e leve: é notícia boa, não emergência.
  pronto: `${DIR_SONS}/Glass.aiff`,
  // O agente precisa de mim, mas não travou esperando. Meio do caminho.
  atencao: `${DIR_SONS}/Ping.aiff`,
};

/** O que o som precisa saber do aviso. Nada além disto. */
export interface AvisoSonoro {
  level: "info" | "warn" | "urgent";
  ask: unknown;
  /** `undefined` = pergunta ainda esperando. */
  answer?: string | null;
}

/** Som do aviso. Pergunta sem resposta ganha o som próprio; depois é só nível. */
export function somPara(n: AvisoSonoro): SomKind {
  if (n.ask !== null && n.ask !== undefined && n.answer === undefined) return "pergunta";
  return n.level === "info" ? "pronto" : "atencao";
}

export interface TocaDeps {
  /** Vem das configurações. Desligado, nada toca. */
  ligado: boolean;
  plataforma: NodeJS.Platform;
  /** Injetável para teste. O padrão chama o `afplay` do macOS. */
  player?: (arquivo: string) => void;
  /** Plano B fora do macOS. */
  beep?: () => void;
}

/** Toca o `afplay` e esquece. Som nenhum vale travar ou derrubar o aviso. */
function afplay(arquivo: string): void {
  execFile("/usr/bin/afplay", [arquivo], () => {});
}

/** Toca o som do tipo pedido. Nunca lança: aviso vale mais que som. */
export function toca(kind: SomKind, deps: TocaDeps): void {
  if (!deps.ligado) return;
  try {
    if (deps.plataforma !== "darwin") {
      deps.beep?.();
      return;
    }
    (deps.player ?? afplay)(SONS[kind]);
  } catch {
    // afplay ausente, sandbox, sem áudio. O painel já mostrou o aviso.
  }
}

/** Lê a chave das configurações. Ausente ou estranha = ligado: quem quer
 *  silêncio diz `false`, e só isso. */
export function somLigado(settings: unknown): boolean {
  const s = settings as { notification_sounds?: unknown } | null;
  return (s ?? {}).notification_sounds !== false;
}
