// O pedaço que se move dentro do cartão: último ato e ritmo.
//
// É um componente próprio, e não markup dentro do cartão, porque assim só ele
// redesenha quando o evento chega. O cartão e o layout do canvas ficam parados.
import { useContext } from "react";
import { useTranslation } from "react-i18next";
import { VivoCtx, alturasDoPulso } from "./vivo";

interface Props {
  /** Id da entidade no mapa: `agente:…` ou `shell:…`. */
  id: string;
}

export default function LinhaViva({ id }: Props) {
  const { t } = useTranslation("espacos");
  const a = useContext(VivoCtx).get(id);

  if (!a || !a.ultimo) {
    return <div className="ultima quieto">{t("vivo.quieto")}</div>;
  }

  return (
    <>
      {/* O anel que respira. Fica aqui dentro, e não na classe do cartão,
          porque a classe do cartão vem do layout e o layout não redesenha. */}
      {a.ativo && <i className="respiro" aria-hidden="true" />}
      {/* A chave é o relógio do evento: ao trocar, o React remonta e a
          animação de flash roda de novo sem nenhum timer. */}
      <div key={a.ultimo.t} className="ultima piscou">
        <span className="verbo">{t(`vivo.verbo.${a.ultimo.k}`)}</span>
        <span className="alvo" title={a.ultimo.x}>{a.ultimo.x}</span>
      </div>
      <div className="pulso" title={t("vivo.pulso")} aria-hidden="true">
        {alturasDoPulso(a.pulso).map((h, i) => (
          <i key={i} style={{ height: `${Math.max(2, Math.round(h * 14))}px` }} />
        ))}
      </div>
    </>
  );
}

/** Só o anel que respira. Serve às bolhas do grafo, que não têm linha de texto. */
export function Respiro({ id }: Props) {
  const a = useContext(VivoCtx).get(id);
  if (!a?.ativo) return null;
  return <i className="respiro" aria-hidden="true" />;
}

/** O verbo do último ato, sem o alvo. Cabe numa bolha. */
export function Verbo({ id }: Props) {
  const { t } = useTranslation("espacos");
  const a = useContext(VivoCtx).get(id);
  if (!a?.ultimo) return null;
  return <span key={a.ultimo.t} className="verbo piscou">{t(`vivo.verbo.${a.ultimo.k}`)}</span>;
}
