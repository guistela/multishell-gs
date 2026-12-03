import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { avanca, fracaoDe, histograma, JANELAS, tempoEm, VELOCIDADES, type Janela } from "./tempo";

interface Props {
  janela: Janela;
  cursor: number;
  aoVivo: boolean;
  tocando: boolean;
  velocidade: number;
  /** Instantes de nascimento e morte: viram o relevo embaixo da barra. */
  marcas: number[];
  onCursor: (t: number) => void;
  onAoVivo: (v: boolean) => void;
  onTocando: (v: boolean) => void;
  onVelocidade: (v: number) => void;
  onJanela: (ms: number | null) => void;
  janelaEscolhida: number | null;
}

const BALDES = 120;

export default function LinhaDoTempo(p: Props) {
  const { t } = useTranslation("espacos");
  const barra = useRef<HTMLDivElement | null>(null);
  const ultimo = useRef(0);

  // O relógio só corre tocando. Parado, não gasta quadro nenhum.
  useEffect(() => {
    if (!p.tocando) { ultimo.current = 0; return; }
    let vivo = true;
    let id = 0;
    const passo = (agora: number) => {
      if (!vivo) return;
      const dt = ultimo.current ? agora - ultimo.current : 16;
      ultimo.current = agora;
      const novo = avanca(p.cursor, p.janela, p.velocidade, dt);
      p.onCursor(novo);
      if (novo >= p.janela.ate) { p.onTocando(false); return; }
      id = requestAnimationFrame(passo);
    };
    id = requestAnimationFrame(passo);
    return () => { vivo = false; cancelAnimationFrame(id); };
  }, [p.tocando, p.cursor, p.velocidade, p.janela, p]);

  const clicaBarra = (e: React.MouseEvent) => {
    const r = barra.current?.getBoundingClientRect();
    if (!r) return;
    p.onAoVivo(false);
    p.onCursor(tempoEm((e.clientX - r.left) / r.width, p.janela));
  };

  const relevo = histograma(p.marcas, p.janela, BALDES);
  const maior = Math.max(1, ...relevo);
  const pos = fracaoDe(p.cursor, p.janela) * 100;

  return (
    <div className="esp-tempo">
      <div className="esp-tempo-bts">
        {JANELAS.map((j) => (
          <button key={j.rotulo} type="button"
            aria-pressed={p.janelaEscolhida === j.ms}
            onClick={() => p.onJanela(j.ms)}>{j.rotulo}</button>
        ))}
        <span className="sep" />
        <button type="button" onClick={() => p.onCursor(p.janela.de)} title={t("tempo.inicio")}>⏮</button>
        <button type="button" className={p.tocando ? "ligado" : ""}
          onClick={() => { p.onAoVivo(false); p.onTocando(!p.tocando); }}>
          {p.tocando ? "⏸" : "▶"} {t("tempo.tocar")}
        </button>
        <select value={p.velocidade} onChange={(e) => p.onVelocidade(Number(e.target.value))}
          aria-label={t("tempo.velocidade")}>
          {VELOCIDADES.map((v) => <option key={v} value={v}>{v}×</option>)}
        </select>
        <button type="button" className={p.aoVivo ? "ligado" : ""}
          onClick={() => { p.onTocando(false); p.onAoVivo(true); p.onCursor(p.janela.ate); }}>
          ● {t("tempo.aoVivo")}
        </button>
        <span className="esp-tempo-agora">{new Date(p.cursor).toLocaleString()}</span>
      </div>

      <div className="esp-barra" ref={barra} onMouseDown={clicaBarra} role="slider"
        aria-label={t("tempo.barra")} aria-valuemin={p.janela.de} aria-valuemax={p.janela.ate}
        aria-valuenow={p.cursor} tabIndex={0}>
        <div className="relevo">
          {relevo.map((v, i) => <i key={i} style={{ height: `${(v / maior) * 100}%` }} />)}
        </div>
        <div className="cursor" style={{ left: `${pos}%` }} />
        <div className="preenchido" style={{ width: `${pos}%` }} />
      </div>
    </div>
  );
}
