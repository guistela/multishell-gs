import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { forceCenter, forceLink, forceManyBody, forceSimulation, type Simulation } from "d3-force";
import { invoke } from "../../bridge";
import type { Aresta, EventosAoVivo, Evento, No } from "../../types";
import { filtraEventos, montaGrafo, opcoesDoFiltro, vivosPorProjeto } from "./grafo";
import { intervaloVisivel } from "../terminal/relogio";

/** De quanto em quanto tempo o painel pede o que houve de novo. */
export const INTERVALO_MS = 1500;
/** Eventos guardados no painel. Acima disso, os mais velhos saem. */
export const TETO = 3000;

const TODOS = "";

interface Props {
  /** Só busca quando a aba está à mostra. Fechada, não gasta nada. */
  ativo: boolean;
}

const RAIO: Record<string, number> = { dono: 16, sessao: 20, agente: 15, arquivo: 5 };

export default function GrafoAoVivo({ ativo }: Props) {
  const { t } = useTranslation("agents");
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [projeto, setProjeto] = useState(TODOS);
  const [sessao, setSessao] = useState(TODOS);
  const [grupo, setGrupo] = useState(TODOS);
  const [fontes, setFontes] = useState(0);
  const [, redesenha] = useState(0);
  const cursor = useRef(0);
  const posicoes = useRef(new Map<string, No>());
  const sim = useRef<Simulation<No, undefined> | null>(null);

  useEffect(() => {
    if (!ativo) return;
    let vivo = true;
    const busca = async () => {
      try {
        const r = await invoke<EventosAoVivo>("agent_live_events", { desde: cursor.current });
        if (!vivo || !r) return;
        setFontes(r.fontes);
        setErro(null);
        if (r.eventos.length === 0) return;
        cursor.current = Math.max(cursor.current, ...r.eventos.map((e) => e.t));
        setEventos((antes) => [...antes, ...r.eventos].slice(-TETO));
      } catch (e) {
        if (vivo) setErro((e as Error).message);
      }
    };
    const para = intervaloVisivel(() => void busca(), INTERVALO_MS);
    return () => { vivo = false; para(); };
  }, [ativo]);

  const opcoes = useMemo(() => opcoesDoFiltro(eventos, { projeto, sessao }), [eventos, projeto, sessao]);

  const visiveis = useMemo(
    () => filtraEventos(eventos, { projeto, sessao, grupo }),
    [eventos, projeto, sessao, grupo],
  );

  // A sessão e o grupo escolhidos podem não existir no projeto novo: voltam a "todos".
  const trocaProjeto = (p: string) => {
    const o = opcoesDoFiltro(eventos, { projeto: p });
    if (!o.sessoes.some((s) => s.id === sessao)) setSessao(TODOS);
    if (!o.grupos.includes(grupo)) setGrupo(TODOS);
    setProjeto(p);
  };

  const grafo = useMemo(() => montaGrafo(visiveis, Date.now()), [visiveis]);
  const vivos = useMemo(() => vivosPorProjeto(grafo), [grafo]);

  // O d3 só calcula as posições. Quem desenha é o React, com SVG.
  useEffect(() => {
    if (!ativo) return;
    const nos: No[] = grafo.nos.map((n) => {
      const antigo = posicoes.current.get(n.id);
      return antigo ? Object.assign(antigo, n) : n;
    });
    for (const n of nos) posicoes.current.set(n.id, n);
    const links = grafo.arestas
      .filter((a) => posicoes.current.has(a.de) && posicoes.current.has(a.para))
      .map((a) => ({ source: a.de, target: a.para }));

    sim.current?.stop();
    const s = forceSimulation(nos)
      .force("carga", forceManyBody().strength(-180))
      .force("liga", forceLink(links).id((d) => (d as No).id).distance(70).strength(0.4))
      .force("centro", forceCenter(0, 0))
      .alpha(0.6)
      .on("tick", () => redesenha((v) => v + 1));
    sim.current = s;
    return () => { s.stop(); };
  }, [grafo, ativo]);

  // Sai do grafo, não das posições: o primeiro quadro tem de aparecer antes
  // de a simulação rodar a primeira volta.
  const nos = grafo.nos.map((n) => posicoes.current.get(n.id) ?? n);
  const feed = [...visiveis].reverse().slice(0, 120);

  return (
    <div className="grafo-wrap">
      <div className="agents-filters">
        <label>
          {t("filters.project")}
          <select value={projeto} onChange={(e) => trocaProjeto(e.target.value)}>
            <option value={TODOS}>{t("filters.all")}</option>
            {opcoes.projetos.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <label>
          {t("filters.session")}
          <select value={sessao} onChange={(e) => setSessao(e.target.value)}>
            <option value={TODOS}>{t("filters.allSessions")}</option>
            {opcoes.sessoes.map((s) => (
              <option key={s.id} value={s.id}>{projeto === TODOS ? `${s.nome} · ${s.projeto}` : s.nome}</option>
            ))}
          </select>
        </label>
        <label>
          {t("filters.group")}
          <select value={grupo} onChange={(e) => setGrupo(e.target.value)}>
            <option value={TODOS}>{t("filters.all")}</option>
            {opcoes.grupos.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </label>
        <span className="grafo-vivo" data-testid="grafo-fontes">{t("live.sources", { n: fontes })}</span>
        {vivos.map((v) => (
          <span key={v.projeto} className="agents-chip" data-testid={`vivos-${v.projeto}`}>
            <strong>{v.projeto}</strong>
            <span className="agents-chip-live">{t("live.agents", { vivos: v.vivos, total: v.agentes })}</span>
          </span>
        ))}
      </div>

      {erro && <div className="settings-error" role="alert">{erro}</div>}

      <div className="grafo-corpo">
        <svg className="grafo-tela" viewBox="-480 -300 960 600" role="img" aria-label={t("live.graph")}>
          <g>
            {grafo.arestas.map((a: Aresta) => {
              const de = posicoes.current.get(a.de);
              const para = posicoes.current.get(a.para);
              if (!de || !para || de.x == null || para.x == null) return null;
              return (
                <line
                  key={`${a.de}>${a.para}:${a.k}`}
                  x1={de.x} y1={de.y} x2={para.x} y2={para.y}
                  className={`grafo-aresta is-${a.k}`}
                  strokeWidth={Math.min(4, 0.6 + a.peso * 0.25)}
                />
              );
            })}
            {nos.map((n) => (
              <g key={n.id} transform={`translate(${n.x ?? 0},${n.y ?? 0})`} className={`grafo-no is-${n.tipo} ${n.ativo ? "is-ativo" : ""}`}>
                <circle r={RAIO[n.tipo] ?? 6} />
                {n.tipo !== "arquivo" && <text dy="0.32em">{n.rotulo.slice(0, 14)}</text>}
                <title>{`${n.rotulo} — ${n.acoes} ${t("live.actions")}`}</title>
              </g>
            ))}
          </g>
        </svg>

        <ul className="grafo-feed" data-testid="grafo-feed">
          {feed.map((e, i) => (
            <li key={`${e.t}-${e.de}-${i}`} className={e.k}>
              <span className="grafo-hora">{new Date(e.t).toLocaleTimeString()}</span>
              <span className="grafo-acao">{t(`acao.${e.k}`)}</span>
              <span className="grafo-texto">{e.x}</span>
            </li>
          ))}
          {feed.length === 0 && <li className="agents-empty">{t("live.waiting")}</li>}
        </ul>
      </div>
    </div>
  );
}
