export const PARCERIA_EVANDRO_CORTE = "2026-03"; // YYYY-MM

export type ModoVisaoCiclo = "caixa_real" | "operacional_limpa" | "sem_crystian";

export interface ConfigVisaoCiclo {
  ciclo: string; // ex.: "2026-11" ou "2026-02"
  mostrarToggleSemCrystian: boolean;
  labelAlternativo: "Visão Operacional" | "Operacional Limpa (sem Crystian)";
  corteGovernancaInicio: string;
  governancaExpandidaPorPadrao: boolean;
}

export function normalizarCicloYYYYMM(ciclo: string): string {
  const limpo = ciclo.trim();
  if (/^\d{4}-\d{2}$/.test(limpo)) return limpo;

  const partesBarra = limpo.match(/^(\d{2})\/(\d{4})$/);
  if (partesBarra) return `${partesBarra[2]}-${partesBarra[1]}`;

  return limpo;
}

export function ehCicloPreEvandro(ciclo: string): boolean {
  const chave = normalizarCicloYYYYMM(ciclo);
  return chave < PARCERIA_EVANDRO_CORTE;
}

export function resolverConfigVisaoCiclo(ciclo: string): ConfigVisaoCiclo {
  const preEvandro = ehCicloPreEvandro(ciclo);

  return {
    ciclo: normalizarCicloYYYYMM(ciclo),
    mostrarToggleSemCrystian: preEvandro,
    labelAlternativo: preEvandro
      ? "Operacional Limpa (sem Crystian)"
      : "Visão Operacional",
    corteGovernancaInicio: PARCERIA_EVANDRO_CORTE,
    governancaExpandidaPorPadrao: false,
  };
}

export function sanitizarModoVisao(
  ciclo: string,
  modoAtual: ModoVisaoCiclo
): Exclude<ModoVisaoCiclo, "sem_crystian"> {
  if (modoAtual === "sem_crystian" && !ehCicloPreEvandro(ciclo)) {
    return "caixa_real";
  }
  if (modoAtual === "sem_crystian") {
    return "operacional_limpa";
  }
  return modoAtual;
}

export function montarNotaConciliacaoZeu(params: {
  entradasInter: number;
  blocoZeu: number;
  totalEntradasCiclo: number;
}): string {
  const fmt = (v: number) =>
    v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  const diferenca = Number(
    (params.totalEntradasCiclo - params.entradasInter).toFixed(2)
  );

  if (Math.abs(diferenca) < 0.01) {
    return `Entradas no Inter (${fmt(params.entradasInter)}) coincidem com o total considerado no ciclo.`;
  }

  return (
    `Entradas no Inter (${fmt(params.entradasInter)}) + Bloco Zeu (${fmt(
      params.blocoZeu
    )}) explicam a diferença de ${fmt(diferenca)} até o Total de Entradas (${fmt(
      params.totalEntradasCiclo
    )}) usado no resultado líquido.`
  );
}
