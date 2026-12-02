import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import Canvas, { type Algoritmo, type ItemDoCanvas, type Ligacao } from "./Canvas";
import { Respiro, Verbo } from "./LinhaViva";
import type { EntidadeNo, MapaDeEspacos } from "../../types";

interface Props {
  mapa: MapaDeEspacos | null;
  porId: Map<string, EntidadeNo>;
  vivos: Set<string>;
  algoritmo: Algoritmo;
  selecionado: string | null;
  /** Só a vizinhança do escolhido, como o grafo local do Obsidian. */
  soLocal: boolean;
  onSelecionar: (id: string) => void;
  /** Abre o projeto num espaço, num terminal novo na pasta dele. */
  onAbrirEm: (projetoId: string, espacoId: string) => void;
  espacosDoApp: Array<{ id: string; nome: string }>;
}

/** Vizinhança: o nó, o que ele cita e quem o cita. */
function vizinhanca(porId: Map<string, EntidadeNo>, id: string): Set<string> {
  const perto = new Set<string>([id]);
  const e = porId.get(id);
  if (!e) return perto;
  for (const r of e.citadoPor) perto.add(r.id);
  const saidas = [
    ...(e.tipo === "espaco" ? [...e.projetos, ...e.shells] : []),
    ...(e.tipo === "projeto" ? e.espacos : []),
    ...(e.tipo === "shell" ? [e.espaco, e.projeto, ...e.agentes, ...e.subsessoes] : []),
    ...(e.tipo === "subsessao" ? [e.shell, ...e.agentes] : []),
    ...(e.tipo === "agente" ? [e.dono, ...e.arquivos] : []),
    ...(e.tipo === "arquivo" ? [...e.agentes, ...e.shells] : []),
  ];
  for (const r of saidas) perto.add(r.id);
  return perto;
}

export default function GrafoEspacos(p: Props) {
  const { t } = useTranslation("espacos");

  const { itens, ligacoes } = useMemo(() => {
    const itens: ItemDoCanvas[] = [];
    const ligacoes: Ligacao[] = [];
    if (!p.mapa) return { itens, ligacoes };

    const perto = p.soLocal && p.selecionado ? vizinhanca(p.porId, p.selecionado) : null;
    const entra = (id: string) => p.vivos.has(id) && (!perto || perto.has(id));

    for (const e of p.mapa.espacos) {
      if (!entra(e.id)) continue;
      itens.push({
        id: e.id, pai: null, largura: 150, altura: 64, classe: "bolha espaco",
        conteudo: <><b>{e.nome}</b><span>{t("grafo.shells", { n: e.shells.length })}</span></>,
      });
    }

    for (const pr of p.mapa.projetos) {
      if (!entra(pr.id)) continue;
      // O projeto pendura no primeiro espaço que o cita.
      const pai = pr.espacos.find((r) => entra(r.id))?.id ?? null;
      itens.push({
        id: pr.id, pai, largura: 130, altura: pr.caminho ? 74 : 48, classe: "bolha projeto",
        conteudo: (
          <>
            <b>{pr.nome}</b>
            {pr.caminho && (
              <select
                className="abrir-em"
                value=""
                aria-label={t("grafo.abrirEm")}
                onMouseDown={(ev) => ev.stopPropagation()}
                onChange={(ev) => { if (ev.target.value) p.onAbrirEm(pr.id, ev.target.value); }}
              >
                <option value="">{t("grafo.abrirEm")}</option>
                {p.espacosDoApp.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
              </select>
            )}
          </>
        ),
      });
      for (const r of pr.espacos) {
        if (entra(r.id) && r.id !== pai) ligacoes.push({ de: r.id, para: pr.id, k: t("rel.compartilha") });
      }
      if (pai) ligacoes.push({ de: pai, para: pr.id, k: t("rel.tem") });
    }

    for (const s of p.mapa.shells) {
      if (!entra(s.id) || !entra(s.espaco.id)) continue;
      itens.push({
        id: s.id, pai: s.espaco.id, largura: 120, altura: 48, classe: "bolha shell",
        conteudo: <><b>{s.nome}</b><span>{t("grafo.agentes", { n: s.agentes.length })}</span></>,
      });
      ligacoes.push({ de: s.espaco.id, para: s.id, k: t("rel.roda") });
    }

    // Subsessão de workflow: o nível entre a sessão e os agentes dela.
    for (const sub of p.mapa.subsessoes) {
      if (!entra(sub.id) || !entra(sub.shell.id)) continue;
      itens.push({
        id: sub.id, pai: sub.shell.id, largura: 110, altura: 46, classe: "bolha subsessao",
        conteudo: <><b>{sub.nome}</b><span>{t("grafo.agentes", { n: sub.agentes.length })}</span></>,
      });
      ligacoes.push({ de: sub.shell.id, para: sub.id, k: t("rel.workflow") });
    }

    // O último nível. É aqui que o grafo fica vivo: o agente nasce, dá sinal e morre.
    for (const a of p.mapa.agentes) {
      if (!entra(a.id) || !entra(a.dono.id)) continue;
      itens.push({
        id: a.id, pai: a.dono.id, largura: 104, altura: 48,
        classe: `bolha agente ${a.status}`,
        conteudo: (
          <>
            <Respiro id={a.id} />
            <b title={a.tarefa || a.nome}>{a.nome}</b>
            <span><Verbo id={a.id} /></span>
          </>
        ),
      });
      ligacoes.push({ de: a.dono.id, para: a.id, k: t("rel.delegou") });
    }

    return { itens, ligacoes };
  }, [p, t]);

  if (itens.length === 0) return <p className="esp-vazio">{t("grafo.vazio")}</p>;

  return (
    <Canvas itens={itens} ligacoes={ligacoes} algoritmo={p.algoritmo}
      selecionado={p.selecionado} onSelecionar={p.onSelecionar} />
  );
}
