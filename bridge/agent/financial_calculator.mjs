// bridge/agent/financial_calculator.mjs
// Módulo determinístico de cálculos matemáticos e financeiros (sem eval ou código dinâmico)

import { z } from 'zod';

/**
 * Calcula juros compostos com aportes mensais no final de cada período (postecipado)
 */
export function calculateCompoundInterest({ monthlyDeposit, months, monthlyRatePercent, initialDeposit = 0 }) {
  const pmt = Number(monthlyDeposit);
  const n = Number(months);
  const i = Number(monthlyRatePercent) / 100.0;
  const pv = Number(initialDeposit) || 0;

  if (isNaN(pmt) || isNaN(n) || isNaN(i) || n <= 0) {
    throw new Error('Parâmetros inválidos para cálculo de juros compostos.');
  }

  const futureValueOfInitial = pv * Math.pow(1 + i, n);
  const futureValueOfSeries = i === 0 ? pmt * n : pmt * ((Math.pow(1 + i, n) - 1) / i);
  const futureValue = futureValueOfInitial + futureValueOfSeries;
  const totalDeposited = pv + pmt * n;
  const interestEarned = futureValue - totalDeposited;

  return {
    totalDeposited: Math.round(totalDeposited * 100) / 100,
    futureValue: Math.round(futureValue * 100) / 100,
    interestEarned: Math.round(interestEarned * 100) / 100,
    months: n,
    monthlyRatePercent,
    disclaimer: 'Cálculo com taxa hipotética para fins de simulação. Não representa garantia de rendimento futuro.',
  };
}

/**
 * Calcula porcentagem de um valor
 */
export function calculatePercentage({ percent, total }) {
  const p = Number(percent);
  const t = Number(total);
  if (isNaN(p) || isNaN(t)) {
    throw new Error('Parâmetros inválidos para cálculo de porcentagem.');
  }
  const result = (p / 100.0) * t;
  return {
    percent: p,
    total: t,
    result: Math.round(result * 100) / 100,
  };
}

/**
 * Calcula margem de lucro sobre a receita
 */
export function calculateMargin({ revenue, cost }) {
  const rev = Number(revenue);
  const c = Number(cost);
  if (isNaN(rev) || isNaN(c) || rev === 0) {
    throw new Error('Receita deve ser um número maior que zero.');
  }
  const profit = rev - c;
  const marginPercent = (profit / rev) * 100.0;
  return {
    revenue: rev,
    cost: c,
    profit: Math.round(profit * 100) / 100,
    marginPercent: Math.round(marginPercent * 100) / 100,
  };
}

/**
 * Calcula projeção de crescimento mês a mês
 */
export function calculateProjection({ initialValue, growthRatePercent, months }) {
  const v0 = Number(initialValue);
  const g = Number(growthRatePercent) / 100.0;
  const n = Number(months);
  if (isNaN(v0) || isNaN(g) || isNaN(n) || n <= 0) {
    throw new Error('Parâmetros inválidos para projeção de crescimento.');
  }

  const table = [];
  let accumulated = 0;
  let current = v0;

  for (let m = 1; m <= n; m++) {
    if (m > 1) {
      current = current * (1 + g);
    }
    const roundedMonth = Math.round(current * 100) / 100;
    accumulated += roundedMonth;
    table.push({
      month: m,
      value: roundedMonth,
      accumulatedSoFar: Math.round(accumulated * 100) / 100,
    });
  }

  return {
    initialValue: v0,
    growthRatePercent,
    months: n,
    table,
    totalAccumulated: Math.round(accumulated * 100) / 100,
  };
}

/**
 * Ferramenta Zod para registro no ToolRegistry
 */
export const financialToolDefinition = {
  name: 'financial_calculator',
  description:
    'Calculadora matemática e financeira determinística de alta precisão. Executa cálculos de juros compostos, porcentagem, margem e projeções sem erros numéricos.',
  inputSchema: z.object({
    operation: z
      .enum(['compound_interest', 'percentage', 'margin', 'projection'])
      .describe('Tipo de operação matemática/financeira a realizar'),
    monthlyDeposit: z.number().optional().describe('Valor do aporte mensal recorrente no fim de cada mês (ex: 500 para R$ 500/mês)'),
    months: z.number().optional().describe('Número de meses do período (ex: 12 para 1 ano)'),
    monthlyRatePercent: z.number().optional().describe('Taxa de juros mensal em % (ex: 1.0 para 1% ao mês)'),
    initialDeposit: z.number().optional().describe('Valor inicial único no início do investimento (use 0 se houver apenas aportes mensais)'),
    percent: z.number().optional().describe('Percentual a calcular (ex: 18 para 18%)'),
    total: z.number().optional().describe('Valor base total (ex: 2450)'),
    revenue: z.number().optional().describe('Receita bruta total da venda (ex: 1500)'),
    cost: z.number().optional().describe('Custo total do produto (ex: 900)'),
    initialValue: z.number().optional().describe('Valor inicial de receita/faturamento (ex: 5000)'),
    growthRatePercent: z.number().optional().describe('Taxa de crescimento mensal em % (ex: 8 para 8%)'),
  }),
  handler: async (rawArgs) => {
    const args = typeof rawArgs === 'string' ? JSON.parse(rawArgs) : (rawArgs || {});
    let op = String(args.operation || '').toLowerCase();

    // Auto-detect operation se omitida
    if (!op) {
      if (args.percent !== undefined || args.percentage !== undefined) op = 'percentage';
      else if (args.monthlyDeposit !== undefined || args.aporte !== undefined) op = 'compound_interest';
      else if (args.revenue !== undefined || args.receita !== undefined) op = 'margin';
      else if (args.initialValue !== undefined || args.crescimento !== undefined) op = 'projection';
    }

    const cleanNum = (v, fallback = 0) => {
      if (v === undefined || v === null) return fallback;
      if (typeof v === 'number') return v;
      const s = String(v).replace(/r\$/gi, '').replace(/%/g, '').replace(/\s+/g, '').replace(/\./g, '').replace(',', '.');
      const parsed = parseFloat(s);
      return isNaN(parsed) ? fallback : parsed;
    };

    if (op === 'compound_interest') {
      const pmt = cleanNum(args.monthlyDeposit ?? args.deposit ?? args.aporte ?? args.monthly_deposit);
      const n = cleanNum(args.months ?? args.meses ?? args.period ?? args.n ?? 12);
      const i = cleanNum(args.monthlyRatePercent ?? args.taxa ?? args.rate ?? args.i ?? 1.0);
      const pv = cleanNum(args.initialDeposit ?? args.initial ?? args.aporte_inicial, 0);

      const res = calculateCompoundInterest({ monthlyDeposit: pmt, months: n, monthlyRatePercent: i, initialDeposit: pv });
      return {
        ...res,
        formattedSummary: `Total aportado: R$ ${res.totalDeposited.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} | Valor futuro acumulado: R$ ${res.futureValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} | Juros acumulados: R$ ${res.interestEarned.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
      };
    }

    if (op === 'percentage') {
      const p = cleanNum(args.percent ?? args.percentage ?? args.porcentagem);
      const t = cleanNum(args.total ?? args.value ?? args.valor ?? args.base);
      const res = calculatePercentage({ percent: p, total: t });
      return {
        ...res,
        formattedSummary: `${p}% de R$ ${t.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} = R$ ${res.result.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
      };
    }

    if (op === 'margin') {
      const rev = cleanNum(args.revenue ?? args.receita ?? args.venda);
      const c = cleanNum(args.cost ?? args.custo);
      const res = calculateMargin({ revenue: rev, cost: c });
      return {
        ...res,
        formattedSummary: `Receita: R$ ${rev.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} | Custo: R$ ${c.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} | Lucro: R$ ${res.profit.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} | Margem sobre a receita: ${res.marginPercent.toFixed(1)}%`,
      };
    }

    if (op === 'projection') {
      const v0 = cleanNum(args.initialValue ?? args.valor_inicial ?? args.receita);
      const g = cleanNum(args.growthRatePercent ?? args.crescimento ?? args.taxa);
      const n = cleanNum(args.months ?? args.meses ?? 6);
      const res = calculateProjection({ initialValue: v0, growthRatePercent: g, months: n });
      return {
        ...res,
        formattedSummary: `Projeção de ${n} meses com crescimento de ${g}% ao mês: Total acumulado: R$ ${res.totalAccumulated.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
      };
    }

    throw new Error(`Operação financeira desconhecida ou não informada: "${op}"`);
  },
};
