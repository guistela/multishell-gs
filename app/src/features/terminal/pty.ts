import { bridge, invoke, type PtyExit } from "../../bridge";
import type { DisplayOption } from "../../types";

export type { PtyExit };

export interface SpawnRequest {
  session_id: string;
  /** O main usa para resolver os segredos do keyring. Nenhum valor passa por aqui. */
  space_id?: string | null;
  provider_id?: string | null;
  shell: string;
  shell_args?: string[];
  cwd?: string | null;
  env?: Record<string, string>;
  inherit_env?: boolean;
  cols?: number;
  rows?: number;
}

/** `pty_spawn` é idempotente: sessão já viva → `attached: true` + replay do ring buffer. */
export interface SpawnResult {
  attached: boolean;
  replay?: Uint8Array;
}

const encoder = new TextEncoder();

export interface ShellOptions {
  default: string;
  git_bash: string | null;
}

export const pty = {
  spawn: async (req: SpawnRequest): Promise<SpawnResult> => (await invoke<SpawnResult | undefined>("pty_spawn", { req })) ?? { attached: false },
  /** O IPC do Electron serializa Uint8Array (structured clone): vai direto, sem Array.from. */
  write: (sessionId: string, data: string) => invoke<void>("pty_write", { sessionId, data: encoder.encode(data) }),
  resize: (sessionId: string, cols: number, rows: number) =>
    invoke<void>("pty_resize", { sessionId, cols, rows }),
  kill: (sessionId: string) => invoke<void>("pty_kill", { sessionId }),
  defaultShell: () => invoke<string>("default_shell"),
  /** Shell padrão do SO e bash.exe do Git (só Windows). */
  shellOptions: () => invoke<ShellOptions | undefined>("shell_options"),
  /** Monitores ligados agora, para o seletor das perguntas. */
  displayOptions: () => invoke<DisplayOption[] | undefined>("display_options"),
  /** Síncrono: devolve o unsubscribe. */
  onOutput: (sessionId: string, cb: (bytes: Uint8Array) => void): (() => void) => bridge().onPtyOutput(sessionId, cb),
  onExit: (cb: (exit: PtyExit) => void): (() => void) => bridge().onPtyExit(cb),
};
