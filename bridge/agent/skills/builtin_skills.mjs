/**
 * JARVIS 4.0 — 10 Built-in Modular Skills for JarvisSkillsEngine.
 *
 * Domains: windows, programming, research, memory, automation,
 * communication, hardware, files, voice, smart_home.
 *
 * Includes full multi-turn contextual dialog slot elicitation (e.g.,
 * "Alexa, abra meu projeto" -> "Qual projeto deseja abrir?" -> "O Kovi Pet AI"
 * -> "Projeto Kovi Pet AI localizado. Deseja continuar o desenvolvimento?").
 */

import { RISK_TIERS } from '../security/execution_policy.mjs'

export function registerBuiltinModularSkills(
  skillsEngine,
  {
    deviceRegistry = null,
    automationEngine = null,
    learningEngine = null,
    knownProjects = ['JARVIS', 'Kovi Pet AI'],
  } = {},
) {
  const skills = [
    {
      id: 'skill_current_time',
      name: 'Consulta de Data e Hora Local',
      domain: 'time',
      description: 'Responde perguntas diretas sobre hora, data e dia da semana usando o relógio local e fuso de Brasília.',
      version: '1.0.0',
      tools: ['get_current_datetime'],
      permissions: ['R0_QUERY'],
      dependencies: [],
      riskTier: RISK_TIERS.QUERY,
      canHandle: ({ normalized }) => /\b(?:que horas sao|que horas e|qual e a hora|qual a hora|hora atual|horario atual|me diga a hora|que dia e hoje|qual a data de hoje|what time is it|what is the time|current time)\b/i.test(normalized),
      handle: async () => {
        const now = new Date()
        const parts = new Intl.DateTimeFormat('pt-BR', {
          timeZone: 'America/Sao_Paulo',
          weekday: 'long',
          day: '2-digit',
          month: 'long',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }).formatToParts(now)
        const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
        const numericDate = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
          timeZone: 'America/Sao_Paulo',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).formatToParts(now).map(({ type, value }) => [type, value]))
        const speech = 'Agora são ' + values.hour + ' horas e ' + values.minute + ' minutos. Hoje é ' + values.weekday + ', ' + values.day + ' de ' + values.month + ' de ' + values.year + ', no horário de Brasília.'
        return {
          speech,
          data: {
            iso: now.toISOString(),
            timeZone: 'America/Sao_Paulo',
            date: numericDate.year + '-' + numericDate.month + '-' + numericDate.day,
            time: values.hour + ':' + values.minute,
            weekday: values.weekday,
          },
          shouldEndSession: true,
        }
      },
    },
    {
      id: 'skill_programming',
      name: 'Habilidade de Programação e Projetos',
      domain: 'programming',
      description: 'Abertura contextual de projetos, inspeção arquitetural e continuidade de desenvolvimento em sandbox.',
      version: '1.0.0',
      tools: ['inspect_project_architecture', 'create_evolution_sandbox', 'develop_software_feature'],
      permissions: ['R0_QUERY', 'R2_MODERATE_RISK'],
      dependencies: ['sandboxManager'],
      riskTier: RISK_TIERS.LOW_RISK,
      canHandle: ({ normalized, session, checkingIntentSwitch }) => {
        if (!checkingIntentSwitch && session.activeSkillId === 'skill_programming' && session.pendingSlot) {
          return true
        }
        return /\b(?:abra|abrir|continue|continuar|iniciar)\s+(?:o\s+|meu\s+)?projeto\b/i.test(normalized)
      },
      handle: async ({ utterance, normalized, session }) => {
        // Confirmation step
        if (session.awaitingConfirmation === 'continue_development') {
          const confirmed = /\b(?:sim|pode|claro|continuar|quero|vamos|ok)\b/i.test(normalized)
          const proj = session.slots.projectName || 'selecionado'
          return {
            speech: confirmed
              ? `Perfeito. Preparando o contexto de desenvolvimento do projeto ${proj} no agente Jarvis Developer.`
              : `Entendido. Mantive o projeto ${proj} apenas aberto para consulta.`,
            data: { projectName: proj, confirmed },
            shouldEndSession: true,
          }
        }

        // Slot elicitation fulfillment
        if (session.pendingSlot === 'projectName') {
          const cleanedName = utterance
            .replace(/^(?:o|a|projeto|meu projeto)\s+/i, '')
            .replace(/[.!?]+$/, '')
            .trim()
          if (!cleanedName) {
            return {
              speech: 'Não identifiquei o nome do projeto. Qual projeto deseja abrir?',
              elicitSlot: 'projectName',
              intent: 'OpenProjectIntent',
            }
          }
          const matched = knownProjects.find((p) => p.toLowerCase() === cleanedName.toLowerCase()) || cleanedName
          session.slots.projectName = matched
          return {
            speech: `Projeto ${matched} localizado. Deseja continuar o desenvolvimento?`,
            awaitConfirmation: 'continue_development',
            data: { projectName: matched },
          }
        }

        // First turn: extract project name if already mentioned, otherwise elicit slot
        const inlineMatch = /\bprojeto\s+([a-z0-9 _-]{2,50})$/i.exec(utterance.replace(/[.!?]+$/, '').trim())
        if (inlineMatch && inlineMatch[1] && !/^(?:meu|o|atual)$/i.test(inlineMatch[1].trim())) {
          const name = inlineMatch[1].trim()
          session.slots.projectName = name
          return {
            speech: `Projeto ${name} localizado. Deseja continuar o desenvolvimento?`,
            awaitConfirmation: 'continue_development',
            data: { projectName: name },
          }
        }

        return {
          speech: 'Qual projeto deseja abrir?',
          elicitSlot: 'projectName',
          intent: 'OpenProjectIntent',
        }
      },
    },
    {
      id: 'skill_windows',
      name: 'Habilidade de Controle do Windows',
      domain: 'windows',
      description: 'Diagnóstico de processos, serviços, armazenamento e aplicativos seguros no Windows.',
      version: '1.0.0',
      tools: ['list_windows_processes', 'inspect_windows_services', 'inspect_storage_health', 'close_allowed_app'],
      permissions: ['R0_QUERY', 'R2_MODERATE_RISK'],
      dependencies: ['windowsControl'],
      riskTier: RISK_TIERS.QUERY,
      canHandle: ({ normalized }) => /\b(?:processos do windows|servicos do windows|saude do armazenamento)\b/.test(normalized),
      handle: async () => ({
        speech: 'Diagnóstico do Windows pronto. Posso listar processos ativos, serviços ou saúde de armazenamento.',
        delegateToAgent: 'Jarvis System',
      }),
    },
    {
      id: 'skill_research',
      name: 'Habilidade de Pesquisa e Síntese',
      domain: 'research',
      description: 'Pesquisa estruturada, análise comparativa e verificação de fatos.',
      version: '1.0.0',
      tools: ['search_document', 'compare_texts', 'analyze_text'],
      permissions: ['R0_QUERY'],
      dependencies: ['cognitiveLayer'],
      riskTier: RISK_TIERS.QUERY,
      canHandle: ({ normalized }) => /\b(?:pesquise sobre|investigue sobre|compare documentos)\b/.test(normalized),
      handle: async () => ({
        speech: 'Encaminhando sua pesquisa para síntese e verificação de fatos.',
        delegateToAgent: 'Jarvis Analyst',
      }),
    },
    {
      id: 'skill_memory',
      name: 'Habilidade de Memória Adaptativa',
      domain: 'memory',
      description: 'Consulta e consolidação de memórias episódica, semântica, operacional e procedimental.',
      version: '1.0.0',
      tools: ['search_memory', 'list_memory', 'get_adaptive_learning_summary', 'find_verified_procedures'],
      permissions: ['R0_QUERY', 'R2_MODERATE_RISK'],
      dependencies: ['learningEngine'],
      riskTier: RISK_TIERS.QUERY,
      canHandle: ({ normalized }) => /\b(?:resumo da aprendizagem|procedimentos verificados|memoria adaptativa)\b/.test(normalized),
      handle: async () => {
        const summary = learningEngine ? await learningEngine.getSummary() : null
        return {
          speech: summary
            ? `Memória adaptativa ativa: ${summary.counts.episodic} episódios e ${summary.counts.verifiedProcedures} procedimentos verificados.`
            : 'Sistema de memória adaptativa consultado.',
          data: summary,
        }
      },
    },
    {
      id: 'skill_automation',
      name: 'Habilidade de Automação Persistente',
      domain: 'automation',
      description: 'Gerenciamento de tarefas recorrentes, eventos e agendamentos persistentes.',
      version: '1.0.0',
      tools: ['list_automations', 'create_automation', 'cancel_automation', 'get_automation_history'],
      permissions: ['R0_QUERY', 'R2_MODERATE_RISK'],
      dependencies: ['automationEngine'],
      riskTier: RISK_TIERS.LOW_RISK,
      canHandle: ({ normalized }) => /\b(?:listar automacoes|minhas automacoes|status das automacoes)\b/.test(normalized),
      handle: async () => {
        const items = automationEngine ? await automationEngine.listAutomations() : []
        return {
          speech: `Há ${items.length} automação(ões) persistente(s) registrada(s).`,
          data: { count: items.length, items },
        }
      },
    },
    {
      id: 'skill_communication',
      name: 'Habilidade de Comunicação Controlada',
      domain: 'communication',
      description: 'Rascunho e validação de mensagens mantendo bloqueio de envios externos sem autorização explícita.',
      version: '1.0.0',
      tools: ['analyze_text', 'display'],
      permissions: ['R0_QUERY', 'R3_HIGH_RISK'],
      dependencies: ['policyLayer'],
      riskTier: RISK_TIERS.HIGH_RISK,
      canHandle: ({ normalized }) => /\b(?:rascunhe uma mensagem|prepare um aviso interno)\b/.test(normalized),
      handle: async () => ({
        speech: 'Posso preparar o rascunho da mensagem para sua revisão; nenhum envio externo é feito sem sua autorização.',
      }),
    },
    {
      id: 'skill_hardware',
      name: 'Habilidade de Otimização de Hardware',
      domain: 'hardware',
      description: 'Monitoramento de CPU, GPU GTX 1650 (4GB VRAM), RAM, cache e modelos locais Ollama.',
      version: '1.0.0',
      tools: ['get_system_resources', 'get_local_ai_runtime', 'get_runtime_diagnostics'],
      permissions: ['R0_QUERY'],
      dependencies: ['hardwareManager'],
      riskTier: RISK_TIERS.QUERY,
      canHandle: ({ normalized }) => /\b(?:diagnostico completo de hardware|pressao de vram)\b/.test(normalized),
      handle: async () => ({
        speech: 'Consultando telemetria de CPU, RAM, VRAM e modelos locais no Jarvis System.',
        delegateToAgent: 'Jarvis System',
      }),
    },
    {
      id: 'skill_files',
      name: 'Habilidade de Arquivos e Workspace',
      domain: 'files',
      description: 'Busca segura de arquivos, leitura por intervalo e organização controlada em modo dry-run.',
      version: '1.0.0',
      tools: ['search_file', 'read_file_range', 'organize_workspace_directory'],
      permissions: ['R0_QUERY', 'R2_MODERATE_RISK'],
      dependencies: ['windowsControl'],
      riskTier: RISK_TIERS.LOW_RISK,
      canHandle: ({ normalized }) => /\b(?:organize meu workspace|organizar diretorio)\b/.test(normalized),
      handle: async () => ({
        speech: 'Posso gerar primeiro uma prévia segura (dry-run) da organização do diretório antes de mover qualquer arquivo.',
        delegateToAgent: 'Jarvis System',
      }),
    },
    {
      id: 'skill_voice',
      name: 'Habilidade de Voz e Wake Word',
      domain: 'voice',
      description: 'Controle local de palavra de ativação (Alexa, Jarvis ou personalizada), sensibilidade e foco de áudio.',
      version: '1.0.0',
      tools: ['get_runtime_diagnostics'],
      permissions: ['R0_QUERY', 'R1_LOW_RISK'],
      dependencies: ['audioFocus'],
      riskTier: RISK_TIERS.LOW_RISK,
      canHandle: ({ normalized }) => /\b(?:qual palavra de ativacao|status do microfone|modo de escuta)\b/.test(normalized),
      handle: async () => ({
        speech: 'O motor de voz local está configurado para despertar com Alexa ou Jarvis, processando tudo localmente no Windows.',
      }),
    },
    {
      id: 'skill_smart_home',
      name: 'Habilidade Smart Home e Dispositivos',
      domain: 'smart_home',
      description: 'Descoberta de endpoints locais e controle autorizado estilo Capability Interface (Home Assistant / local).',
      version: '1.0.0',
      tools: ['discover_local_devices', 'home_assistant_status', 'list_home_assistant_entities', 'control_home_assistant'],
      permissions: ['R0_QUERY', 'R2_MODERATE_RISK'],
      dependencies: ['deviceRegistry'],
      riskTier: RISK_TIERS.QUERY,
      canHandle: ({ normalized }) => /\b(?:descobrir dispositivos|listar dispositivos locais|smart home)\b/.test(normalized),
      handle: async () => {
        const endpoints = deviceRegistry ? deviceRegistry.discoverEndpoints() : []
        return {
          speech: `Foram descobertos ${endpoints.length} dispositivo(s) local(is) com interfaces de capacidade.`,
          data: { endpoints },
        }
      },
    },
  ]

  for (const skill of skills) {
    skillsEngine.registerSkill(skill)
  }
  return skills.length
}
