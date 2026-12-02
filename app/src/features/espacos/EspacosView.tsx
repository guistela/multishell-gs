import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "../../bridge";
import { indexa, useDadosDosEspacos } from "./dados";
import GrafoEspacos from "./GrafoEspacos";
import Referencias from "./Referencias";
import Organizacao from "./Organizacao";
import InboxFila from "./InboxFila";
import Custos from "./Custos";
import LinhaDoTempo from "./LinhaDoTempo";
import type { Algoritmo } from "./Canvas";
import { VivoCtx, useEventosAoVivo } from "./vivo";
import { useAppStore } from "../../store";
import type { ItemDaFila, ProjetoNo } from "../../types";
import "./espacos.css";

export type AbaDeEspacos = "grafo" | "refs" | "org" | "inbox" | "custos";
const ABAS: AbaDeEspacos[] = ["org", "grafo", "refs", "inbox", "custos"];
const ALGORITMOS: Algoritmo[] = ["arvore", "forca", "radial"];
/** Abas que desenham no canvas e por isso usam a linha do tempo. */
const COM_TEMPO = new Set<AbaDeEspacos>(["org", "grafo"]);

interface Props {
  open: boolean;
  onClose: () => void;
}

export default function EspacosView({ open, onClose }: Props) {
  const { t } = useTranslation("espacos");
  const dados = useDadosDosEspacos(open);
  const [aba, setAba] = useState<AbaDeEspacos>("org");
  const [algoritmo, setAlgoritmo] = useState<Algoritmo>("arvore");
  const [espaco, setEspaco] = useState("");
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [soLocal, setSoLocal] = useState(false);
  const [recibo, setRecibo] = useState<string | null>(null);

  const [cursor, setCursor] = useState(0);
  const [aoVivo, setAoVivo] = useState(true);
  const [tocando, setTocando] = useState(false);
  const [velocidade, setVelocidade] = useState(60);
  const [janelaMs, setJanelaMs] = useState<number | null>(6 * 3_600_000);

  const porId = useMemo(() => indexa(dados.mapa), [dados.mapa]);
  // Só as abas de canvas consomem eventos. Fechado, não custa nada.
  const vivo = useEventosAoVivo(open && COM_TEMPO.has(aba));

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Janela do tempo: o atalho corta o fim, não o começo — é o fim que interessa.
  const janela = useMemo(() => {
    const j = dados.mapa?.janela;
    if (!j) return null;
    if (janelaMs == null) return j;
    return { de: Math.max(j.de, j.ate - janelaMs), ate: j.ate };
  }, [dados.mapa, janelaMs]);

  useEffect(() => { if (janela && aoVivo) setCursor(janela.ate); }, [janela, aoVivo]);

  const marcas = useMemo(() => {
    const out: number[] = [];
    for (const e of porId.values()) {
      if (e.nasceu != null) out.push(e.nasceu);
      if (e.morreu != null) out.push(e.morreu);
    }
    return out;
  }, [porId]);

  /** Quem existia no instante do cursor. É isto que faz agente nascer e morrer. */
  const vivos = useMemo(() => {
    const s = new Set<string>();
    for (const e of porId.values()) {
      if (e.nasceu != null && e.nasceu > cursor) continue;
      if (e.morreu != null && e.morreu < cursor) continue;
      s.add(e.id);
    }
    return s;
  }, [porId, cursor]);

  const avisa = (texto: string) => {
    setRecibo(texto);
    window.setTimeout(() => setRecibo(null), 2600);
  };

  const enviar = async (sessao: string, texto: string) => {
    try {
      await invoke<void>("pty_write", { sessionId: sessao, data: new TextEncoder().encode(`${texto}\n`) });
      avisa(t("recibo.enviado", { shell: sessao.slice(0, 8), texto }));
    } catch (e) {
      avisa((e as Error).message);
    }
  };

  const responder = async (item: ItemDaFila, resposta: string) => {
    try {
      await invoke<void>("notification_answer", { id: item.id, answer: resposta });
      avisa(t("recibo.respondido", { resposta }));
    } catch (e) {
      avisa((e as Error).message);
    }
  };

  /** Passa a tarefa para outro shell: o texto entra no terminal de lá. */
  const passarTarefa = async (sessao: string, texto: string) => {
    try {
      await invoke<void>("shell_passar_tarefa", { sessionId: sessao, texto });
      avisa(t("recibo.passou", { shell: sessao.slice(0, 8) }));
    } catch (e) {
      avisa((e as Error).message);
    }
  };

  /** Abrir o projeto em outro espaço é abrir um terminal novo lá, na pasta
   *  dele. Os arquivos não se movem: espaço isola ambiente, não disco. */
  const abrirProjetoEm = (projetoId: string, espacoId: string) => {
    const pr = porId.get(projetoId) as ProjetoNo | undefined;
    if (!pr || pr.tipo !== "projeto" || !pr.caminho) { avisa(t("recibo.semCaminho")); return; }
    try {
      useAppStore.getState().addSession({ space_id: espacoId, cwd: pr.caminho, title: pr.nome });
      avisa(t("recibo.abriu", { projeto: pr.nome }));
    } catch (e) {
      avisa((e as Error).message);
    }
  };

  const renomear = async (id: string, nome: string) => {
    try {
      await invoke<void>("agente_renomear", { id, nome });
      avisa(t("recibo.renomeado", { nome }));
      dados.recarrega();
    } catch (e) {
      avisa((e as Error).message);
    }
  };

  const acao = (id: string, nome: string) => avisa(t("recibo.acao", { acao: nome, alvo: id }));

  if (!open) return null;

  const espacos = dados.mapa?.espacos.map((e) => e.nome) ?? [];
  // Abrir projeto precisa do id do espaço no app, não do nome do mapa.
  const espacosDoApp = useAppStore.getState().spaces.map((s) => ({ id: s.id, nome: s.name }));

  return (
    <div className="esp-fundo" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="esp-painel" role="dialog" aria-modal="true" aria-label={t("titulo")}>
        <header className="esp-topo" role="tablist">
          <h2>{t("titulo")}</h2>
          {ABAS.map((id) => (
            <button key={id} type="button" role="tab" aria-selected={aba === id}
              className="esp-aba" onClick={() => setAba(id)}>
              {t(`aba.${id}`)}
              {id === "inbox" && dados.fila.length > 0 && <span className="selo">{dados.fila.length}</span>}
            </button>
          ))}
          <span className="esp-espaco" />
          {dados.carregando && <span className="esp-nota">{t("carregando")}</span>}
          <button type="button" className="esp-icone" onClick={dados.recarrega} aria-label={t("recarregar")}>⟳</button>
          <button type="button" className="esp-icone" onClick={onClose} aria-label={t("fechar")}>✕</button>
        </header>

        {dados.erro && <div className="esp-erro" role="alert">{dados.erro}</div>}

        {COM_TEMPO.has(aba) && (
          <div className="esp-barra-ferramentas">
            <label>
              {t("filtro.espaco")}
              <select value={espaco} onChange={(e) => setEspaco(e.target.value)}>
                <option value="">{t("filtro.todos")}</option>
                {espacos.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <span className="sep" />
            <span className="esp-nota">{t("layout.titulo")}</span>
            {ALGORITMOS.map((a) => (
              <button key={a} type="button" className="esp-chip" aria-pressed={algoritmo === a}
                onClick={() => setAlgoritmo(a)}>{t(`layout.${a}`)}</button>
            ))}
            {aba === "grafo" && (
              <>
                <span className="sep" />
                <button type="button" className="esp-chip" aria-pressed={soLocal}
                  onClick={() => setSoLocal(!soLocal)}>{t("grafo.local")}</button>
                {dados.mapa && dados.mapa.mencoes.length > 0 && (
                  <span className="esp-nota">{t("grafo.mencoes", { n: dados.mapa.mencoes.length })}</span>
                )}
              </>
            )}
            <span className="esp-espaco" />
            <span className="esp-nota">{t("vivos", { n: vivos.size, total: porId.size })}</span>
          </div>
        )}

        <VivoCtx.Provider value={vivo}>
        <div className="esp-corpo">
          {aba === "org" && (
            <Organizacao mapa={dados.mapa} porId={porId} vivos={vivos} algoritmo={algoritmo}
              espaco={espaco} selecionado={selecionado} onSelecionar={setSelecionado}
              onEnviar={enviar} onAcao={acao} onRenomear={renomear}
              onPassarTarefa={passarTarefa} shells={dados.mapa?.shells ?? []} />
          )}
          {aba === "grafo" && (
            <GrafoEspacos mapa={dados.mapa} porId={porId} vivos={vivos} algoritmo={algoritmo}
              selecionado={selecionado} soLocal={soLocal} onSelecionar={setSelecionado}
              onAbrirEm={abrirProjetoEm} espacosDoApp={espacosDoApp} />
          )}
          {aba === "refs" && (
            <Referencias entidade={selecionado ? porId.get(selecionado) ?? null : null}
              porId={porId} onIr={setSelecionado} />
          )}
          {aba === "inbox" && (
            <InboxFila fila={dados.fila} onResponder={responder}
              onAbrirShell={(s) => acao(s, t("org.abrir"))} />
          )}
          {aba === "custos" && <Custos custos={dados.custos} porId={porId} />}
        </div>
        </VivoCtx.Provider>

        {COM_TEMPO.has(aba) && janela && (
          <LinhaDoTempo janela={janela} cursor={cursor || janela.ate} aoVivo={aoVivo} tocando={tocando}
            velocidade={velocidade} marcas={marcas} janelaEscolhida={janelaMs}
            onCursor={setCursor} onAoVivo={setAoVivo} onTocando={setTocando}
            onVelocidade={setVelocidade} onJanela={setJanelaMs} />
        )}

        {recibo && <div className="esp-recibo" role="status">{recibo}</div>}
      </div>
    </div>
  );
}
