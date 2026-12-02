import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import Canvas, { type Algoritmo, type ItemDoCanvas, type Ligacao } from "./Canvas";
import LinhaViva from "./LinhaViva";
import type { AgenteNo, EntidadeNo, MapaDeEspacos, ShellNo } from "../../types";

interface Props {
  mapa: MapaDeEspacos | null;
  porId: Map<string, EntidadeNo>;
  /** Só o que existia no instante do cursor. */
  vivos: Set<string>;
  algoritmo: Algoritmo;
  /** Espaço escolhido. Vazio = todos. */
  espaco: string;
  selecionado: string | null;
  onSelecionar: (id: string) => void;
  onEnviar: (sessao: string, texto: string) => void;
  onAcao: (id: string, acao: string) => void;
  onRenomear: (id: string, nome: string) => void;
  /** Passa a tarefa do agente para outro shell. */
  onPassarTarefa: (sessao: string, texto: string) => void;
  shells: ShellNo[];
}

const LARGURA = 210;
const LUZ: Record<string, string> = { rodando: "v", concluido: "c", falhou: "r" };

export default function Organizacao(p: Props) {
  const { t } = useTranslation("espacos");
  const [aberto, setAberto] = useState<string | null>(null);
  const [rascunho, setRascunho] = useState("");

  const { itens, ligacoes } = useMemo(() => {
    const itens: ItemDoCanvas[] = [];
    const ligacoes: Ligacao[] = [];
    if (!p.mapa) return { itens, ligacoes };

    const dentro = (id: string) => p.vivos.has(id);
    const espacos = p.espaco ? p.mapa.espacos.filter((e) => e.nome === p.espaco) : p.mapa.espacos;

    // Você no topo. A raiz dá sentido às linhas de reporte.
    itens.push({
      id: "dono", pai: null, largura: LARGURA, altura: 76,
      classe: "dono",
      conteudo: (
        <div className="cab">
          <div className="ava">🧑‍💻</div>
          <div className="corpo">
            <span className="nome">{t("org.voce")}</span>
            <span className="papel">{t("org.dono")}</span>
          </div>
        </div>
      ),
    });

    for (const e of espacos) {
      if (!dentro(e.id)) continue;
      itens.push({
        id: e.id, pai: "dono", largura: LARGURA, altura: 84, classe: "espaco",
        conteudo: (
          <div className="cab">
            <div className="ava">◫</div>
            <div className="corpo">
              <span className="nome">{e.nome}</span>
              <span className="papel">{t("org.shells", { n: e.shells.length })}</span>
            </div>
          </div>
        ),
      });
      ligacoes.push({ de: "dono", para: e.id, k: t("rel.tem") });

      for (const rs of e.shells) {
        const s = p.porId.get(rs.id);
        if (!s || s.tipo !== "shell" || !dentro(s.id)) continue;
        const sessao = s.id.slice("shell:".length);
        const abertoAqui = aberto === s.id;
        itens.push({
          id: s.id, pai: e.id, largura: LARGURA, altura: abertoAqui ? 196 : 154, classe: "shell",
          conteudo: (
            <>
              <div className="cab">
                <div className="ava">▦<i className="luz v" /></div>
                <div className="corpo">
                  <span className="nome" title={s.nome}>{s.nome}</span>
                  <span className="papel">{p.porId.get(s.projeto.id)?.nome ?? ""}</span>
                  <span className="id">{sessao.slice(0, 8)}</span>
                </div>
              </div>
              <LinhaViva id={s.id} />
              {abertoAqui && (
                <div className="entrada" onMouseDown={(ev) => ev.stopPropagation()}>
                  <input autoFocus value={rascunho} placeholder={t("org.escreva")}
                    onChange={(ev) => setRascunho(ev.target.value)}
                    onKeyDown={(ev) => {
                      ev.stopPropagation();
                      if (ev.key === "Enter" && rascunho.trim()) {
                        p.onEnviar(sessao, rascunho.trim());
                        setRascunho(""); setAberto(null);
                      }
                      if (ev.key === "Escape") setAberto(null);
                    }} />
                  <button type="button" className="primario" onClick={() => {
                    if (!rascunho.trim()) return;
                    p.onEnviar(sessao, rascunho.trim());
                    setRascunho(""); setAberto(null);
                  }}>{t("org.enviar")}</button>
                </div>
              )}
              <div className="rodape">
                <button type="button" className="primario"
                  onClick={() => setAberto(abertoAqui ? null : s.id)}>{t("org.falar")}</button>
                <button type="button" onClick={() => p.onAcao(s.id, "abrir")}>{t("org.abrir")}</button>
              </div>
            </>
          ),
        });
        ligacoes.push({ de: e.id, para: s.id, k: t("rel.roda") });

        const filhos = [...s.agentes, ...s.subsessoes];
        for (const rf of filhos) {
          const f = p.porId.get(rf.id);
          if (!f || !dentro(f.id)) continue;

          if (f.tipo === "subsessao") {
            itens.push({
              id: f.id, pai: s.id, largura: LARGURA, altura: 76, classe: "subsessao",
              conteudo: (
                <div className="cab">
                  <div className="ava">⛬</div>
                  <div className="corpo">
                    <span className="nome">{f.nome}</span>
                    <span className="papel">{t("org.agentes", { n: f.agentes.length })}</span>
                  </div>
                </div>
              ),
            });
            ligacoes.push({ de: s.id, para: f.id, k: t("rel.workflow") });
            for (const ra of f.agentes) {
              const a = p.porId.get(ra.id);
              if (a && a.tipo === "agente" && dentro(a.id)) {
                itens.push(cardDoAgente(a, f.id));
                ligacoes.push({ de: f.id, para: a.id, k: t("rel.delegou") });
              }
            }
            continue;
          }

          if (f.tipo === "agente") {
            itens.push(cardDoAgente(f, s.id));
            ligacoes.push({ de: s.id, para: f.id, k: t("rel.delegou") });
          }
        }
      }
    }

    function cardDoAgente(a: AgenteNo, pai: string): ItemDoCanvas {
      return {
        id: a.id, pai, largura: LARGURA, altura: 150, classe: `agente ${a.status}`,
        conteudo: (
          <>
            <div className="cab">
              <div className="ava">◆<i className={`luz ${LUZ[a.status] ?? "c"}`} /></div>
              <div className="corpo">
                <span className="nome" title={t("org.renomear")}
                  onDoubleClick={(ev) => {
                    ev.stopPropagation();
                    const el = ev.currentTarget;
                    el.contentEditable = "true";
                    el.focus();
                    const sel = window.getSelection();
                    sel?.selectAllChildren(el);
                  }}
                  onBlur={(ev) => {
                    const el = ev.currentTarget;
                    if (el.contentEditable !== "true") return;
                    el.contentEditable = "false";
                    const novo = (el.textContent ?? "").trim();
                    if (novo && novo !== a.nome) p.onRenomear(a.id, novo);
                  }}
                  onKeyDown={(ev) => {
                    ev.stopPropagation();
                    if (ev.key === "Enter") { ev.preventDefault(); ev.currentTarget.blur(); }
                    if (ev.key === "Escape") { ev.currentTarget.textContent = a.nome; ev.currentTarget.blur(); }
                  }}>{a.nome}</span>
                <i className="lapis" aria-hidden="true">✎</i>
                <span className="papel">{a.papel}</span>
                {a.tarefa && <span className="tarefa" title={a.tarefa}>{a.tarefa}</span>}
              </div>
            </div>
            <LinhaViva id={a.id} />
            <div className="rodape">
              <button type="button" onClick={() => p.onAcao(a.id, t("org.trilha"))}>{t("org.trilha")}</button>
              {p.shells.length > 1 && (
                <select
                  className="passar"
                  value=""
                  aria-label={t("org.passar")}
                  onMouseDown={(ev) => ev.stopPropagation()}
                  onChange={(ev) => {
                    if (!ev.target.value) return;
                    p.onPassarTarefa(ev.target.value, a.tarefa || a.nome);
                    ev.target.value = "";
                  }}
                >
                  <option value="">{t("org.passar")}</option>
                  {p.shells
                    .filter((s) => s.id !== pai)
                    .map((s) => (
                      <option key={s.id} value={s.id.slice("shell:".length)}>{s.nome}</option>
                    ))}
                </select>
              )}
            </div>
          </>
        ),
      };
    }

    return { itens, ligacoes };
  }, [p, t, aberto, rascunho]);

  if (itens.length <= 1) return <p className="esp-vazio">{t("org.vazio")}</p>;

  return (
    <Canvas itens={itens} ligacoes={ligacoes} algoritmo={p.algoritmo}
      selecionado={p.selecionado} onSelecionar={p.onSelecionar} />
  );
}
