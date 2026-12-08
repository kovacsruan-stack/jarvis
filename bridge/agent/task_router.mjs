// bridge/agent/task_router.mjs
// Roteador inteligente por intenção, capacidade, complexidade (OpenJarvis) e tipo de tarefa

import { analyzeQueryComplexity } from './learning/complexity_and_hybrid_router.mjs';
export { analyzeQueryComplexity };

export const TASK_TYPES = Object.freeze({
  CODING: 'CODING',
  FINANCIAL: 'FINANCIAL',
  REASONING: 'REASONING',
  CASUAL: 'CASUAL',
  GENERAL: 'GENERAL',
});

// Padrões regex para classificação determinística de intenção
const CODING_REGEX = /\b(c[oó]digo|fun[cç][aã]o|typescript|javascript|python|bug|debug|depurar|depura[cç][aã]o|refatora|refatorar|refatora[cç][aã]o|classe|interface|algoritmo|script|programa[cç][aã]o|software|compil|npm|testes?\s+unit[aá]rios?|solid|big\s*o|backend|frontend|regex|express|api\s+rest|estruturas?\s+de\s+dados|html|css|sql|git)\b/i;
const DATABASE_IMPLEMENTATION_REGEX = /\b(?:crie|implemente|configure|modele|migra(?:r|ção)?|conecte|otimize|escreva|execute|construa)\b.{0,50}\b(?:banco\s+de\s+dados|database|postgres(?:ql)?|mysql|sqlite|mongodb|schema|query)\b|\b(?:postgresql|mysql|sqlite|mongodb|prisma|typeorm|drizzle)\b/i;

const FINANCIAL_REGEX = /(?:%|r\$|\b(juros|aporte|investimento|investir|porcentagem|percentual|margem|receita|lucro|faturamento|rendimento|financeir[oa]|proje[cç][aã]o|infla[cç][aã]o|custo|venda|c[aá]lculo|quanto\s+rende|calculadora)\b)/i;

const REASONING_REGEX = /\b(diferen[cç]a\s+entre|explique|como\s+funciona|por\s+que|resolva|problema\s+l[oó]gico|charada|an[aá]lise|trade-?offs?|compara[cç][aã]o)\b/i;

const CASUAL_REGEX = /(?:^|\s)(?:ol[aá]|bom\s+dia|boa\s+tarde|boa\s+noite|e\s*a[ií]|opa|tudo\s+bem|como\s+vai|quem\s+[eé]\s+voc[eê]|qual\s+o\s+seu\s+nome|apresente-?se|obrigad[oa]|valeu|tchau|at[eé]\s+logo)(?:$|\s|[.?!])/iu;

/**
 * Detecta o tipo de tarefa a partir da mensagem do usuário e contexto recente
 * @param {string} text
 * @param {Array<{role: string, content: string}>} [history=[]]
 * @returns {string}
 */
export function detectTaskType(text = '', history = []) {
  const clean = String(text || '').trim();
  if (!clean) return TASK_TYPES.GENERAL;

  if (CASUAL_REGEX.test(clean)) {
    return TASK_TYPES.CASUAL;
  }

  if (CODING_REGEX.test(clean) || DATABASE_IMPLEMENTATION_REGEX.test(clean)) {
    return TASK_TYPES.CODING;
  }

  if (FINANCIAL_REGEX.test(clean)) {
    return TASK_TYPES.FINANCIAL;
  }

  if (REASONING_REGEX.test(clean)) {
    return TASK_TYPES.REASONING;
  }

  // Se a mensagem atual faz referência a código anterior ("adicione validação", "continue", "otimize este código")
  if (history && history.length > 0) {
    const lastUserOrAssistant = history.slice(-4);
    const hadCoding = lastUserOrAssistant.some((m) => CODING_REGEX.test(m.content || ''));
    if (hadCoding && /\b(adicione|valida|teste|otimize|continue|esse|este|solu[cç][aã]o|altere|modifique|corrija)\b/i.test(clean)) {
      return TASK_TYPES.CODING;
    }
  }

  return TASK_TYPES.GENERAL;
}

/**
 * Seleciona o modelo e provedor preferenciais com base no tipo de tarefa
 * @param {string} taskType
 * @param {Object} [options]
 * @returns {{ preferredProvider: string, preferredModel: string, fallbackModel: string }}
 */
export function selectModelForTask(taskType, options = {}) {
  // O roteamento externo exige autorização explícita no ProviderRouter; nunca é inferido desta preferência.
  const query = typeof options.query === 'string' ? options.query : '';
  const history = Array.isArray(options.history) ? options.history : [];
  const privacySensitive = Boolean(options.privacySensitive);

  const preferredModel = taskType === TASK_TYPES.CODING ? 'qwen2.5-coder:3b' : 'qwen3:1.7b';
  const fallbackModel = taskType === TASK_TYPES.CODING ? 'qwen3:1.7b' : 'qwen2.5-coder:3b';
  const complexity = analyzeQueryComplexity(query, history, {
    targetModel: preferredModel,
    privacySensitive,
  });

  return {
    preferredProvider: 'ollama',
    preferredModel,
    fallbackModel,
    taskType,
    complexityScore: complexity.score,
    complexityTier: complexity.tier,
    suggestedMaxTokens: complexity.suggestedMaxTokens,
    hybridParadigm: complexity.hybridParadigm,
  };
}


const SPECIALIST_MODEL_ROUTES = Object.freeze({
  'Jarvis Developer': Object.freeze({ provider: 'ollama', model: 'qwen2.5-coder:3b' }),
  'Jarvis Analyst': Object.freeze({ provider: 'ollama', model: 'qwen3:1.7b' }),
  'Jarvis Planner': Object.freeze({ provider: 'ollama', model: 'qwen3:1.7b' }),
  'Jarvis General': Object.freeze({ provider: 'ollama', model: 'qwen3:1.7b' }),
  'Jarvis Gemma': Object.freeze({ provider: 'ollama', model: 'gemma4:e2b' }),
  'Jarvis System': Object.freeze({ provider: 'ollama', model: 'qwen3:1.7b' }),
  'Jarvis Memory': Object.freeze({ provider: 'ollama', model: 'qwen3:1.7b' }),
  'Jarvis Home': Object.freeze({ provider: 'ollama', model: 'qwen3:1.7b' }),
});

/** Selects an independent model lane for each specialist without enabling paid providers. */
export function selectModelForSpecialist(agentName, options = {}) {
  const route = SPECIALIST_MODEL_ROUTES[String(agentName || '').trim()];
  if (!route) return Object.freeze({ provider: 'ollama', model: 'qwen3:1.7b' });
  if (options.forceLocal === true && route.provider !== 'ollama') {
    return Object.freeze({ provider: 'ollama', model: 'qwen3:1.7b' });
  }
  return route;
}
