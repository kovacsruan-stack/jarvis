// bridge/agent/specialized_agents.mjs
// Arquitetura de Agentes Especializados do JARVIS Desktop com Coordenador Central
// Execução sequencial otimizada para restrição de hardware (16GB RAM / 4GB VRAM GTX 1650)

export const SPECIALIZED_AGENT_TYPES = Object.freeze({
  GENERAL: 'Jarvis General',
  DEVELOPER: 'Jarvis Developer',
  ANALYST: 'Jarvis Analyst',
  MEMORY: 'Jarvis Memory',
  SYSTEM: 'Jarvis System',
  HOME: 'Jarvis Home',
  PLANNER: 'Jarvis Planner',
  GEMMA: 'Jarvis Gemma',
})

export const AGENT_SPECIFICATIONS = Object.freeze({
  [SPECIALIZED_AGENT_TYPES.GENERAL]: Object.freeze({
    id: 'general',
    name: 'Jarvis General',
    description: 'Conversação cotidiana, raciocínio geral, linguagem natural e explicações conceituais.',
    preferredModel: 'qwen3:1.7b',
    relevantTools: [
      'get_current_datetime',
      'analyze_text',
      'display',
      'blade',
    ],
  }),
  [SPECIALIZED_AGENT_TYPES.DEVELOPER]: Object.freeze({
    id: 'developer',
    name: 'Jarvis Developer',
    description: 'Engenharia de software, geração de código TypeScript/Python, refatoração e testes.',
    preferredModel: 'qwen2.5-coder:3b',
    relevantTools: [
      'search_file',
      'search_document',
      'analyze_project_code',
      'find_learned_lessons',
      'code_review',
      'compare_texts',
      'export_report',
      'create_evolution_sandbox',
      'run_sandbox_quality_gate',
      'propose_evolution',
      'discard_evolution_sandbox',
      'read_file_range',
      'apply_code_patch',
      'scaffold_project',
      'get_code_diff',
      'list_evolution_sandboxes',
      'inspect_sandbox_proposal',
      'get_sandbox_review_bundle',
      'inspect_project_architecture',
      'generate_plugin_scaffold',
      'develop_software_feature',
      'inspect_local_web_app',
      'list_active_plugins',
      'unload_plugin',
      'record_learned_lesson',
      'analyze_text',
      'display',
    ],
  }),
  [SPECIALIZED_AGENT_TYPES.ANALYST]: Object.freeze({
    id: 'analyst',
    name: 'Jarvis Analyst',
    description: 'Cálculos matemáticos, juros, projeções, porcentagens, estatísticas e conversões.',
    preferredModel: 'qwen3:1.7b',
    relevantTools: [
      'basic_calculator',
      'financial_calculator',
      'convert_units',
      'calculate_date_difference',
      'calculate_date_offset',
      'display',
    ],
  }),
  [SPECIALIZED_AGENT_TYPES.MEMORY]: Object.freeze({
    id: 'memory',
    name: 'Jarvis Memory',
    description: 'Recuperação de fatos persistentes, preferências, estatísticas de memória e backups SQLite.',
    preferredModel: 'qwen3:1.7b',
    relevantTools: [
      'get_memory_context',
      'search_memory',
      'find_learned_lessons',
      'record_learned_lesson',
      'list_memory',
      'get_memory_stats',
      'save_memory',
      'delete_memory',
      'backup_memory_database',
      'list_workspaces',
    ],
  }),
  [SPECIALIZED_AGENT_TYPES.SYSTEM]: Object.freeze({
    id: 'system',
    name: 'Jarvis System',
    description: 'Diagnóstico de hardware (CPU, RAM, GPU, VRAM, disco) e aplicativos permitidos.',
    preferredModel: 'qwen3:1.7b',
    relevantTools: [
      'get_system_resources',
      'get_local_ai_runtime',
      'get_system_status',
      'network_diagnostic',
      'get_activity_report',
      'open_app',
      'list_scheduled_tasks',
      'toggle_scheduled_task',
      'list_active_plugins',
      'list_evolution_sandboxes',
      'inspect_local_web_app',
      'display',
    ],
  }),
  [SPECIALIZED_AGENT_TYPES.HOME]: Object.freeze({
    id: 'home',
    name: 'Jarvis Home',
    description: 'Leitura de sensores, lâmpadas, climatização e automação residencial Home Assistant.',
    preferredModel: 'qwen3:1.7b',
    relevantTools: [
      'home_assistant_status',
      'list_home_assistant_entities',
      'get_home_assistant_entity_state',
      'control_home_assistant',
      'display',
    ],
  }),
  [SPECIALIZED_AGENT_TYPES.PLANNER]: Object.freeze({
    id: 'planner',
    name: 'Jarvis Planner',
    description: 'Planejamento de tarefas compostas, execução em DAG, auditoria e retomada.',
    preferredModel: 'qwen3:1.7b',
    relevantTools: [
      'execute_plan',
      'get_plan_status',
      'approve_plan',
      'cancel_plan',
      'manage_tasks',
      'develop_software_feature',
      'list_evolution_sandboxes',
      'inspect_sandbox_proposal',
      'get_sandbox_review_bundle',
      'inspect_project_architecture',
      'list_scheduled_tasks',
      'toggle_scheduled_task',
      'get_activity_report',
      'get_audit_summary',
    ],
  }),
  [SPECIALIZED_AGENT_TYPES.GEMMA]: Object.freeze({
    id: 'gemma',
    name: 'Jarvis Gemma',
    description: 'Raciocínio geral e análise multimodal local usando Gemma 4 E2B.',
    preferredModel: 'gemma4:e2b',
    relevantTools: ['get_current_datetime', 'analyze_text', 'display', 'blade'],
  }),
})

const GEMMA_PATTERNS = /\b(?:gemma(?:\s*4)?|usar\s+o?\s*gemma|use\s+o?\s*gemma)\b/i
const HOME_PATTERNS = /\b(?:casa|luz|luzes|l[aâ]mpada|l[aâ]mpadas|interruptor|ar[- ]condicionado|temperatura\s+da\s+sala|quarto|cozinha|home\s*assistant|sensor|clima|termostato|cena)\b/i
const MEMORY_PATTERNS = /\b(?:lembra|lembre|lembrar|guarde|mem[oó]ria|esque[cç]a|prefer[eê]ncia|meus?\s+fatos?|meus?\s+projetos?|o\s+que\s+voc[eê]\s+sabe\s+sobre\s+mim|backup\s+da\s+mem[oó]ria|estat[ií]sticas?\s+da\s+mem[oó]ria)\b/i
const SYSTEM_PATTERNS = /\b(?:hardware|cpu|ram|mem[oó]ria\s+do\s+pc|vram|temperatura\s+da\s+gpu|placa\s+de\s+v[ií]deo|gtx\s*1650|disco|ssd|processos|espa[cç]o\s+livre|ollama\s+status|modelos\s+carregados|abrir\s+calculadora|abrir\s+bloco\s+de\s+notas)\b/i
const PLANNER_PATTERNS = /\b(?:plano|planeje|etapas|tarefas?\s+compostas?|passo\s+a\s+passo|dag|execu[cç][aã]o\s+de\s+plano|status\s+do\s+plano|agendar\s+tarefa|tarefa\s+agendada|scheduler|agendamento|tarefas\s+peri[oó]dicas?)\b/i
const ANALYST_PATTERNS = /(?:%|r\$|\b(?:juros|aporte|investimento|investir|porcentagem|percentual|margem|receita|lucro|faturamento|rendimento|calculadora|c[aá]lculo|m[eé]dia|hipotenusa|catetos?|raiz\s+quadrada|quil[oô]metros?|milhas?|fahrenheit|celsius|converter|diferen[cç]a\s+entre\s+datas?)\b)/i
const DEVELOPER_PATTERNS = /\b(?:c[oó]digo|fun[cç][aã]o|typescript|javascript|python|bug|debug|depurar|depura[cç][aã]o|refatora|refatorar|classe|interface|algoritmo|script|programa[cç][aã]o|programar|software|compil|npm|testes?\s+unit[aá]rios?|solid|big\s*o|backend|frontend|regex|express|api\s+rest|estruturas?\s+de\s+dados|html|css|sql|git|plugin|plugins|auto-?programa[cç][aã]o|auto-?evolu[cç][aã]o|sandbox|scaffold|diagn[oó]stico\s+visual|inspecionar\s+frontend)\b/i
const DATABASE_IMPLEMENTATION_PATTERNS = /\b(?:crie|implemente|configure|modele|migra(?:r|ção)?|conecte|otimize|escreva|execute|construa)\b.{0,50}\b(?:banco\s+de\s+dados|database|postgres(?:ql)?|mysql|sqlite|mongodb|schema|query)\b|\b(?:postgresql|mysql|sqlite|mongodb|prisma|typeorm|drizzle)\b/i

/**
 * Classifica a mensagem do usuário e seleciona o agente especialista adequado
 */
export function routeToSpecializedAgent(text = '', history = []) {
  const clean = String(text || '').trim()
  if (!clean) return SPECIALIZED_AGENT_TYPES.GENERAL

  if (GEMMA_PATTERNS.test(clean)) return SPECIALIZED_AGENT_TYPES.GEMMA
  if (HOME_PATTERNS.test(clean)) return SPECIALIZED_AGENT_TYPES.HOME
  if (MEMORY_PATTERNS.test(clean)) return SPECIALIZED_AGENT_TYPES.MEMORY
  if (SYSTEM_PATTERNS.test(clean)) return SPECIALIZED_AGENT_TYPES.SYSTEM
  if (PLANNER_PATTERNS.test(clean)) return SPECIALIZED_AGENT_TYPES.PLANNER
  if (ANALYST_PATTERNS.test(clean)) return SPECIALIZED_AGENT_TYPES.ANALYST
  if (DEVELOPER_PATTERNS.test(clean) || DATABASE_IMPLEMENTATION_PATTERNS.test(clean)) return SPECIALIZED_AGENT_TYPES.DEVELOPER

  // Contexto de continuidade
  if (history && history.length > 0) {
    const lastEntries = history.slice(-3)
    if (lastEntries.some((entry) => DEVELOPER_PATTERNS.test(entry.content || ''))) {
      if (/\b(?:adicione|valide|teste|otimize|continue|este|esse|c[oó]digo|arquivo)\b/i.test(clean)) {
        return SPECIALIZED_AGENT_TYPES.DEVELOPER
      }
    }
  }

  return SPECIALIZED_AGENT_TYPES.GENERAL
}

/**
 * Coordenador Central de Agentes Especializados
 */
export class JarvisAgentCoordinator {
  constructor({ hardwareOptimizer = null } = {}) {
    this.hardwareOptimizer = hardwareOptimizer
    this.activeAgent = SPECIALIZED_AGENT_TYPES.GENERAL
  }

  /**
   * Determina o agente especialista, seu modelo preferencial e o subconjunto de ferramentas filtradas
   */
  getAgent(name) {
    const specification = AGENT_SPECIFICATIONS[name]
    if (!specification) return null
    return { ...specification, roleDescription: specification.description }
  }

  coordinateTurn({ userMessage, history = [], availableTools = [] }) {
    const selectedAgentType = routeToSpecializedAgent(userMessage, history)
    const spec = AGENT_SPECIFICATIONS[selectedAgentType]
    this.activeAgent = selectedAgentType

    // Filtra ferramentas relevantes para este especialista para manter o contexto enxuto
    const relevantNames = new Set(spec.relevantTools)
    const filteredTools = selectedAgentType === SPECIALIZED_AGENT_TYPES.GENERAL
      ? availableTools
      : availableTools.filter((tool) => relevantNames.has(tool.name))

    return {
      agentType: selectedAgentType,
      agentId: spec.id,
      agentName: spec.name,
      description: spec.description,
      preferredModel: spec.preferredModel,
      filteredTools,
      totalToolsAvailable: availableTools.length,
      filteredToolsCount: filteredTools.length,
    }
  }
}
