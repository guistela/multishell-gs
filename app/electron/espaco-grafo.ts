// O mapa tipado dos espaços. Toda ligação é um `Ref` com o tipo do alvo dentro,
// então link para entidade que não existe não compila.
// Hierarquia: espaço → sessão (shell) → subagente → subsessão (workflow).
// Toda entidade sabe quando nasceu e quando morreu: é isso que deixa a linha do
// tempo correr e mostrar os agentes nascendo e morrendo.

export type TipoEntidade = "espaco" | "projeto" | "shell" | "agente" | "subsessao" | "arquivo";

/** Referência tipada. O `tipo` viaja junto para o destino nunca ser adivinhado. */
export interface Ref<T extends TipoEntidade> {
  tipo: T;
  id: string;
}

interface Base {
  id: string;
  nome: string;
  /** Primeiro sinal, em ms. */
  nasceu: number | null;
  /** Último sinal depois de terminar. `null` = ainda vivo. */
  morreu: number | null;
}

export interface Espaco extends Base {
  tipo: "espaco";
  projetos: Ref<"projeto">[];
  shells: Ref<"shell">[];
  citadoPor: readonly Ref<TipoEntidade>[];
}

export interface Projeto extends Base {
  tipo: "projeto";
  /** Raiz no disco. Vazio quando não deu para descobrir. */
  caminho: string;
  espacos: Ref<"espaco">[];
  citadoPor: readonly Ref<TipoEntidade>[];
}

export interface Shell extends Base {
  tipo: "shell";
  espaco: Ref<"espaco">;
  projeto: Ref<"projeto">;
  /** Só os agentes diretos. Os de workflow ficam na subsessão. */
  agentes: Ref<"agente">[];
  subsessoes: Ref<"subsessao">[];
  citadoPor: readonly Ref<TipoEntidade>[];
}

export interface Agente extends Base {
  tipo: "agente";
  papel: string;
  tarefa: string;
  status: string;
  dono: Ref<"shell"> | Ref<"subsessao">;
  arquivos: Ref<"arquivo">[];
  citadoPor: readonly Ref<TipoEntidade>[];
}

export interface Subsessao extends Base {
  tipo: "subsessao";
  shell: Ref<"shell">;
  agentes: Ref<"agente">[];
  citadoPor: readonly Ref<TipoEntidade>[];
}

export interface Arquivo extends Base {
  tipo: "arquivo";
  agentes: Ref<"agente">[];
  /** Shells que tocaram o arquivo direto, sem passar por subagente. */
  shells: Ref<"shell">[];
  citadoPor: readonly Ref<TipoEntidade>[];
}

export type Entidade = Espaco | Projeto | Shell | Agente | Subsessao | Arquivo;

export interface Mapa {
  espacos: Espaco[];
  projetos: Projeto[];
  shells: Shell[];
  agentes: Agente[];
  subsessoes: Subsessao[];
  arquivos: Arquivo[];
  /** Tudo junto, por id. */
  porId: Map<string, Entidade>;
}

/** O que o mapa precisa saber de cada agente. */
export interface EntradaDeAgente {
  id: string;
  tipo: string;
  tarefa: string;
  status: string;
  nasceu?: number | null;
  morreu?: number | null;
  /** Workflow a que ele pertence. Sem isso, ele é filho direto do shell. */
  subsessao?: string | null;
  arquivos?: string[];
}

/** O que o mapa precisa saber de cada sessão. */
export interface EntradaDeShell {
  id: string;
  espaco: string;
  projeto: string;
  /** Raiz do projeto no disco. */
  projeto_caminho?: string;
  titulo: string;
  agentes: EntradaDeAgente[];
  arquivos?: string[];
  nasceu?: number | null;
  morreu?: number | null;
}

export interface DepsDoMapa {
  espacos: string[];
  shells: EntradaDeShell[];
  /** Apelido escolhido por você, por id de agente. Ele troca o nome mostrado
   *  e não encosta no transcript: o log é o que o agente fez de verdade. */
  apelidos?: Record<string, string>;
}

const ref = <T extends TipoEntidade>(tipo: T, id: string): Ref<T> => ({ tipo, id });
const idDe = (tipo: TipoEntidade, chave: string) => `${tipo}:${chave}`;

/** Menor de dois instantes, ignorando nulo. */
function antes(a: number | null, b: number | null | undefined): number | null {
  if (a == null) return b ?? null;
  if (b == null) return a;
  return Math.min(a, b);
}

/** Maior de dois instantes. `null` em qualquer lado significa "ainda vivo". */
function depois(a: number | null, b: number | null | undefined, vivo: boolean): number | null {
  if (vivo) return null;
  if (a == null) return b ?? null;
  if (b == null) return a;
  return Math.max(a, b);
}

export function montaMapa(deps: DepsDoMapa): Mapa {
  const espacos = new Map<string, Espaco>();
  const projetos = new Map<string, Projeto>();
  const shells: Shell[] = [];
  const agentes = new Map<string, Agente>();
  const subsessoes = new Map<string, Subsessao>();
  const arquivos = new Map<string, Arquivo>();
  const backlinks = new Map<string, Ref<TipoEntidade>[]>();

  const liga = (alvo: string, de: Ref<TipoEntidade>) => {
    const lista = backlinks.get(alvo) ?? [];
    if (!lista.some((r) => r.id === de.id)) lista.push(de);
    backlinks.set(alvo, lista);
  };

  for (const nome of deps.espacos) {
    const id = idDe("espaco", nome);
    espacos.set(nome, { tipo: "espaco", id, nome, nasceu: null, morreu: null,
      projetos: [], shells: [], citadoPor: [] });
  }

  for (const s of deps.shells) {
    const espaco = espacos.get(s.espaco) ?? (() => {
      // Espaço que aparece só pelo shell ainda entra: o mapa não pode ter buraco.
      const e: Espaco = { tipo: "espaco", id: idDe("espaco", s.espaco), nome: s.espaco,
        nasceu: null, morreu: null, projetos: [], shells: [], citadoPor: [] };
      espacos.set(s.espaco, e);
      return e;
    })();

    let projeto = projetos.get(s.projeto);
    if (!projeto) {
      projeto = { tipo: "projeto", id: idDe("projeto", s.projeto), nome: s.projeto,
        caminho: s.projeto_caminho ?? "", nasceu: null, morreu: null, espacos: [], citadoPor: [] };
      projetos.set(s.projeto, projeto);
    }
    // Primeira sessão que souber o caminho resolve para todas.
    if (!projeto.caminho && s.projeto_caminho) projeto.caminho = s.projeto_caminho;
    if (!projeto.espacos.some((r) => r.id === espaco.id)) projeto.espacos.push(ref("espaco", espaco.id));
    if (!espaco.projetos.some((r) => r.id === projeto!.id)) espaco.projetos.push(ref("projeto", projeto.id));
    liga(projeto.id, ref("espaco", espaco.id));

    const shellId = idDe("shell", s.id);
    const shell: Shell = {
      tipo: "shell", id: shellId, nome: s.titulo,
      nasceu: s.nasceu ?? null, morreu: s.morreu ?? null,
      espaco: ref("espaco", espaco.id), projeto: ref("projeto", projeto.id),
      agentes: [], subsessoes: [], citadoPor: [],
    };
    shells.push(shell);
    espaco.shells.push(ref("shell", shellId));
    liga(shellId, ref("espaco", espaco.id));
    espaco.nasceu = antes(espaco.nasceu, shell.nasceu);

    for (const a of s.agentes) {
      const agId = idDe("agente", a.id);
      let dono: Ref<"shell"> | Ref<"subsessao"> = ref("shell", shellId);

      if (a.subsessao) {
        const subId = idDe("subsessao", a.subsessao);
        let sub = subsessoes.get(a.subsessao);
        if (!sub) {
          sub = { tipo: "subsessao", id: subId, nome: a.subsessao, nasceu: null, morreu: null,
            shell: ref("shell", shellId), agentes: [], citadoPor: [] };
          subsessoes.set(a.subsessao, sub);
          shell.subsessoes.push(ref("subsessao", subId));
          liga(subId, ref("shell", shellId));
        }
        if (!sub.agentes.some((r) => r.id === agId)) sub.agentes.push(ref("agente", agId));
        sub.nasceu = antes(sub.nasceu, a.nasceu);
        sub.morreu = depois(sub.morreu, a.morreu, a.morreu == null);
        dono = ref("subsessao", subId);
        liga(agId, ref("subsessao", subId));
      } else {
        if (!shell.agentes.some((r) => r.id === agId)) shell.agentes.push(ref("agente", agId));
        liga(agId, ref("shell", shellId));
      }

      if (!agentes.has(agId)) {
        agentes.set(agId, {
          tipo: "agente", id: agId, nome: deps.apelidos?.[agId] || a.tarefa || a.tipo,
          papel: a.tipo, tarefa: a.tarefa,
          status: a.status, nasceu: a.nasceu ?? null, morreu: a.morreu ?? null,
          dono, arquivos: [], citadoPor: [],
        });
      }
      const agente = agentes.get(agId)!;
      shell.nasceu = antes(shell.nasceu, agente.nasceu);

      for (const caminho of a.arquivos ?? []) {
        const arqId = idDe("arquivo", caminho);
        let arq = arquivos.get(caminho);
        if (!arq) {
          arq = { tipo: "arquivo", id: arqId, nome: caminho.split("/").pop() || caminho,
            nasceu: null, morreu: null, agentes: [], shells: [], citadoPor: [] };
          arquivos.set(caminho, arq);
        }
        if (!arq.agentes.some((r) => r.id === agId)) arq.agentes.push(ref("agente", agId));
        if (!agente.arquivos.some((r) => r.id === arqId)) agente.arquivos.push(ref("arquivo", arqId));
        liga(arqId, ref("agente", agId));
      }
    }

    for (const caminho of s.arquivos ?? []) {
      const arqId = idDe("arquivo", caminho);
      let arq = arquivos.get(caminho);
      if (!arq) {
        arq = { tipo: "arquivo", id: arqId, nome: caminho.split("/").pop() || caminho,
          nasceu: null, morreu: null, agentes: [], shells: [], citadoPor: [] };
        arquivos.set(caminho, arq);
      }
      if (!arq.shells.some((r) => r.id === shellId)) arq.shells.push(ref("shell", shellId));
      liga(arqId, ref("shell", shellId));
    }
  }

  const mapa: Mapa = {
    espacos: [...espacos.values()], projetos: [...projetos.values()], shells,
    agentes: [...agentes.values()], subsessoes: [...subsessoes.values()],
    arquivos: [...arquivos.values()], porId: new Map(),
  };
  for (const grupo of [mapa.espacos, mapa.projetos, mapa.shells, mapa.agentes, mapa.subsessoes, mapa.arquivos]) {
    for (const e of grupo as Entidade[]) {
      (e as { citadoPor: readonly Ref<TipoEntidade>[] }).citadoPor = backlinks.get(e.id) ?? [];
      mapa.porId.set(e.id, e);
    }
  }
  return mapa;
}

/** Quem existia naquele instante. É o que a linha do tempo usa para desenhar. */
export function vivosEm(mapa: Mapa, quando: number): Entidade[] {
  return [...mapa.porId.values()].filter((e) => {
    if (e.nasceu != null && e.nasceu > quando) return false;
    if (e.morreu != null && e.morreu < quando) return false;
    return true;
  });
}

/** Do primeiro ao último sinal. `null` quando não há tempo nenhum. */
export function janelaDoTempo(mapa: Mapa): { de: number; ate: number } | null {
  const marcas: number[] = [];
  for (const e of mapa.porId.values()) {
    if (e.nasceu != null) marcas.push(e.nasceu);
    if (e.morreu != null) marcas.push(e.morreu);
  }
  if (marcas.length === 0) return null;
  return { de: Math.min(...marcas), ate: Math.max(...marcas) };
}

/** Um nível abaixo: espaço → shells → agentes e subsessões → agentes. */
export function filhosDe(mapa: Mapa, id: string): Entidade[] {
  const e = mapa.porId.get(id);
  if (!e) return [];
  const pega = (refs: readonly Ref<TipoEntidade>[]) =>
    refs.map((r) => mapa.porId.get(r.id)).filter((x): x is Entidade => !!x);
  if (e.tipo === "espaco") return pega(e.shells);
  if (e.tipo === "shell") return [...pega(e.agentes), ...pega(e.subsessoes)];
  if (e.tipo === "subsessao") return pega(e.agentes);
  if (e.tipo === "agente") return [];
  return [];
}

/** O nó, o que ele cita e quem o cita. É o grafo local do Obsidian. */
export function vizinhanca(mapa: Mapa, id: string): string[] {
  const e = mapa.porId.get(id);
  if (!e) return [id];
  const perto = new Set<string>([id]);
  for (const r of e.citadoPor) perto.add(r.id);
  const saidas: Ref<TipoEntidade>[] = [];
  if (e.tipo === "espaco") saidas.push(...e.projetos, ...e.shells);
  if (e.tipo === "projeto") saidas.push(...e.espacos);
  if (e.tipo === "shell") saidas.push(e.espaco, e.projeto, ...e.agentes, ...e.subsessoes);
  if (e.tipo === "subsessao") saidas.push(e.shell, ...e.agentes);
  if (e.tipo === "agente") saidas.push(e.dono, ...e.arquivos);
  if (e.tipo === "arquivo") saidas.push(...e.agentes, ...e.shells);
  for (const r of saidas) perto.add(r.id);
  return [...perto];
}

/** Coisa que dois espaços tocam sem ninguém ter ligado: o "unlinked mention". */
export interface MencaoSolta {
  alvo: string;
  espacos: string[];
  motivo: "projeto" | "arquivo";
}

export function mencoesNaoLigadas(mapa: Mapa): MencaoSolta[] {
  const out: MencaoSolta[] = [];
  const nomeDoEspaco = (id: string) => mapa.porId.get(id)?.nome ?? id;

  for (const p of mapa.projetos) {
    if (p.espacos.length < 2) continue;
    out.push({ alvo: p.id, espacos: p.espacos.map((r) => nomeDoEspaco(r.id)).sort(), motivo: "projeto" });
  }

  // Arquivo tocado por agentes de espaços diferentes: colisão entre espaços.
  const espacoDoAgente = new Map<string, string>();
  for (const s of mapa.shells) {
    for (const r of s.agentes) espacoDoAgente.set(r.id, s.espaco.id);
    for (const sub of s.subsessoes) {
      const ss = mapa.porId.get(sub.id);
      if (ss && ss.tipo === "subsessao") for (const r of ss.agentes) espacoDoAgente.set(r.id, s.espaco.id);
    }
  }
  const espacoDoShell = new Map(mapa.shells.map((s) => [s.id, s.espaco.id]));
  for (const a of mapa.arquivos) {
    const nomes = new Set([
      ...a.agentes.map((r) => espacoDoAgente.get(r.id)),
      ...a.shells.map((r) => espacoDoShell.get(r.id)),
    ].filter((x): x is string => !!x));
    if (nomes.size < 2) continue;
    out.push({ alvo: a.id, espacos: [...nomes].map(nomeDoEspaco).sort(), motivo: "arquivo" });
  }
  return out;
}
