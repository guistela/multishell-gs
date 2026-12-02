import { useTranslation } from "react-i18next";
import type { ItemDaFila } from "../../types";

interface Props {
  fila: ItemDaFila[];
  /** Responder a pergunta que trava o agente. */
  onResponder: (item: ItemDaFila, resposta: string) => void;
  onAbrirShell: (sessao: string) => void;
}

const COR: Record<ItemDaFila["tipo"], string> = {
  pergunta: "var(--ambar, #e0a33c)",
  aviso: "var(--verde, #43c08a)",
  parado: "#58616d",
};

function quando(t: number, agora: number): string {
  const s = Math.max(0, Math.round((agora - t) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}min`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

export default function InboxFila({ fila, onResponder, onAbrirShell }: Props) {
  const { t } = useTranslation("espacos");
  const agora = Date.now();
  const grupos: Array<[ItemDaFila["tipo"], ItemDaFila[]]> = [
    ["pergunta", fila.filter((i) => i.tipo === "pergunta")],
    ["aviso", fila.filter((i) => i.tipo === "aviso")],
    ["parado", fila.filter((i) => i.tipo === "parado")],
  ];

  if (fila.length === 0) {
    return <p className="esp-vazio">{t("inbox.vazia")}</p>;
  }

  return (
    <div className="esp-fila">
      {grupos.map(([tipo, itens]) => itens.length === 0 ? null : (
        <section key={tipo}>
          <h3>{t(`inbox.grupo.${tipo}`)} · {itens.length}</h3>
          {itens.map((i) => (
            <article key={i.id} className={`esp-item ${i.urgente ? "urgente" : ""}`}>
              <span className="marca" style={{ background: COR[i.tipo] }} />
              <div className="corpo">
                <div className="tit">{i.titulo}</div>
                <div className="meta">
                  {[i.espaco, `shell ${i.sessao.slice(0, 8)}`, quando(i.em, agora)].filter(Boolean).join(" · ")}
                </div>
                {i.corpo && <div className="txt">{i.corpo}</div>}
              </div>
              <div className="bts">
                {i.tipo === "pergunta" && i.opcoes.map((o, j) => (
                  <button key={o} type="button" className={j === 0 ? "primario" : ""}
                    onClick={() => onResponder(i, o)}>{o}</button>
                ))}
                <button type="button" onClick={() => onAbrirShell(i.sessao)}>{t("inbox.abrir")}</button>
              </div>
            </article>
          ))}
        </section>
      ))}
    </div>
  );
}
