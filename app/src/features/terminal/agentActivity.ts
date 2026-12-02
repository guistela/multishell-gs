import { useEffect, useRef, useState } from "react";

/**
 * Estado do agente deduzido do fluxo do PTY. Enquanto o harness trabalha ele
 * escreve sem parar (spinner, tokens); ao devolver o prompt, o output silencia.
 * É inferência sobre dado real, não introspecção do CLI.
 */
export type AgentState = "working" | "idle" | "off";

/**
 * Silêncio maior que isto conta como "terminou e está esperando".
 * Agente trabalhando fica calado em rajadas de segundos (resposta da API, ferramenta longa).
 * 3s marcava "parado" no meio do trabalho.
 */
export const IDLE_AFTER_MS = 12_000;

/**
 * CPU da árvore acima disso significa agente processando, mesmo calado.
 * Medido com `ps`: agente parado no prompt fica em 0,0–0,1; trabalhando passa de 2.
 */
export const BUSY_CPU_PERCENT = 2;

/** CPU por sessão, alimentada pelas métricas do processo main. */
const cpuBySession = new Map<string, number>();

export function setSessionCpu(sessionId: string, cpuPercent: number | null): void {
  if (cpuPercent == null) cpuBySession.delete(sessionId);
  else cpuBySession.set(sessionId, cpuPercent);
}

const lastOutput = new Map<string, number>();

/** Guarda a marca mais recente. Renderer e main veem a mesma sessão por caminhos diferentes. */
function mergeOutput(sessionId: string, at: number): void {
  const previous = lastOutput.get(sessionId);
  if (previous == null || at > previous) lastOutput.set(sessionId, at);
}

/** Chamado pelo Terminal a cada chunk recebido. Barato de propósito: sem estado React. */
export function markOutput(sessionId: string, at: number = Date.now()): void {
  mergeOutput(sessionId, at);
}

/**
 * Marca vinda do `session_metrics`. O main vê todo byte de toda sessão, inclusive
 * a destacada em outra janela — que nesta janela nunca recebe chunk nenhum.
 */
export function setSessionOutputAt(sessionId: string, at: number | null): void {
  if (at != null) mergeOutput(sessionId, at);
}

export function forgetSession(sessionId: string): void {
  lastOutput.delete(sessionId);
  cpuBySession.delete(sessionId);
}

export function agentState(sessionId: string, harnessRunning: boolean, now: number = Date.now()): AgentState {
  if (!harnessRunning) return "off";
  // Dois sinais: o agente escrevendo agora, ou a árvore dele queimando CPU em silêncio.
  const last = lastOutput.get(sessionId);
  if (last != null && now - last < IDLE_AFTER_MS) return "working";
  if ((cpuBySession.get(sessionId) ?? 0) >= BUSY_CPU_PERCENT) return "working";
  return "idle";
}

/** Só para teste: zera o rastreamento. */
export function resetActivity(): void {
  lastOutput.clear();
  cpuBySession.clear();
}

const TICK_MS = 500;

function calcula(sessions: Array<{ id: string; harness_running: boolean }>, now: number): Record<string, AgentState> {
  const states: Record<string, AgentState> = {};
  for (const s of sessions) states[s.id] = agentState(s.id, s.harness_running, now);
  return states;
}

const igual = (a: Record<string, AgentState>, b: Record<string, AgentState>): boolean => {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => a[k] === b[k]);
};

/**
 * Reavalia os estados em intervalo fixo: o output em si não passa pelo React.
 * Só avisa o React quando algum estado muda de verdade. Com 28 sessões
 * montadas, redesenhar duas vezes por segundo à toa engasga a digitação.
 */
export function useAgentStates(sessions: Array<{ id: string; harness_running: boolean }>): Record<string, AgentState> {
  const [estados, setEstados] = useState<Record<string, AgentState>>(() => calcula(sessions, Date.now()));
  const atual = useRef(estados);
  atual.current = estados;

  const chave = sessions.map((s) => `${s.id}:${s.harness_running ? 1 : 0}`).join(",");

  useEffect(() => {
    const confere = () => {
      const novo = calcula(sessions, Date.now());
      if (!igual(atual.current, novo)) setEstados(novo);
    };
    confere();
    const timer = setInterval(confere, TICK_MS);
    return () => clearInterval(timer);
    // `chave` resume as sessões: o array muda de identidade a cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);

  return estados;
}

/**
 * Estado de uma sessão só, para a linha da sidebar. Mesma ideia do plural:
 * o relógio corre, mas o React só é avisado quando o estado muda. Harness
 * desligado nem liga o relógio.
 */
export function useAgentState(sessionId: string, harnessRunning: boolean): AgentState {
  const [estado, setEstado] = useState<AgentState>(() => agentState(sessionId, harnessRunning));
  const atual = useRef(estado);
  atual.current = estado;

  useEffect(() => {
    const confere = () => {
      const novo = agentState(sessionId, harnessRunning);
      if (atual.current !== novo) setEstado(novo);
    };
    confere();
    if (!harnessRunning) return;
    const timer = setInterval(confere, TICK_MS);
    return () => clearInterval(timer);
  }, [sessionId, harnessRunning]);

  return estado;
}
