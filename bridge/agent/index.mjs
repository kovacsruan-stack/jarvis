// bridge/agent/index.mjs
// Ponto de entrada consolidado do cérebro multiprovedor gratuito do JARVIS

import os from 'node:os';
import path from 'node:path';
import { getStoredCredentials } from '../credentials.mjs';
import { GeminiProvider } from './providers/gemini_provider.mjs';
import { GroqProvider } from './providers/groq_provider.mjs';
import { OpenRouterProvider } from './providers/openrouter_provider.mjs';
import { OllamaProvider } from './providers/ollama_provider.mjs';
import { ProviderRouter } from './provider_router.mjs';
import { CircuitBreaker } from './circuit_breaker.mjs';
import { usageTracker } from './usage_tracker.mjs';
import { ToolRegistry } from './tools.mjs';
import { AgentRunner } from './agent_runner.mjs';
import { FREE_MODELS } from './model_registry.mjs';
import { financialToolDefinition } from './financial_calculator.mjs';
import { basicCalculatorToolDefinition } from './basic_calculator.mjs';
import { openAppToolDefinition } from './app_launcher.mjs';
import { createAssistantTools } from './assistant_tools.mjs';
import { PracticalTools, createPracticalToolDefinitions } from './practical_tools.mjs';
import { HardwareResourceManager, ModelLifecycleManager, ResponseCache, TaskQueue, buildResourceWarnings } from './hardware_optimizer.mjs';
import { JarvisAgentCoordinator, SPECIALIZED_AGENT_TYPES } from './specialized_agents.mjs';
import { CognitiveLayer } from './cognitive/index.mjs';
import { SelfCodingSandboxManager } from './self_coding/sandbox_manager.mjs';
import {
  EngineeringTools,
  createEngineeringToolDefinitions,
  createEvolutionInspectionToolDefinitions,
  createPluginScaffoldToolDefinition,
} from './self_coding/engineering_tools.mjs';
import { analyzeSourceFile, analyzeSandboxChanges } from './self_coding/static_analyzer.mjs';
import { mapProjectArchitecture, createCodebaseMapToolDefinition } from './self_coding/codebase_map.mjs';
import { DynamicPluginManager, createPluginToolDefinitions } from './plugins/dynamic_plugin_manager.mjs';
import { ProactiveScheduler, createSchedulerToolDefinitions } from './scheduler/proactive_scheduler.mjs';
import { SoftwareEngineeringTeam, createSoftwareTeamToolDefinitions } from './self_coding/software_team_pipeline.mjs';
import { LocalWebDiagnostic, createVisualVerificationToolDefinitions } from './visual_verification/browser_diagnostic.mjs';
import { JarvisRuntimeServices } from './runtime_services.mjs';

let sharedRouter = null;
let sharedRuntimeServices = null;

const sharedHardwareResourceManager = new HardwareResourceManager();
const sharedModelLifecycleManager = new ModelLifecycleManager({
  resourceManager: sharedHardwareResourceManager,
});
const sharedInferenceQueue = new TaskQueue({ maxConcurrency: 1, maxQueueLength: 8 });

/**
 * Obtém ou inicializa os serviços compartilhados de evolução e agendamento proativo.
 */
export function getOrCreateRuntimeServices() {
  if (sharedRuntimeServices) return sharedRuntimeServices;
  sharedRuntimeServices = new JarvisRuntimeServices({
    projectRoot: path.resolve(process.env.JARVIS_PROJECT_ROOT || process.cwd()),
    sandboxBaseDir: process.env.JARVIS_SANDBOX_DIR || path.join(os.homedir(), '.jarvis', 'sandboxes'),
    hardwareManager: sharedHardwareResourceManager,
  });
  return sharedRuntimeServices;
}

/**
 * Inicializa ou obtém o roteador compartilhado com as credenciais do Windows Credential Manager
 */
export function getOrCreateProviderRouter() {
  if (sharedRouter) return sharedRouter;

  const creds = getStoredCredentials();

  const gemini = new GeminiProvider({ apiKey: creds.geminiKey });
  const openrouter = new OpenRouterProvider({ apiKey: creds.openrouterKey });
  const ollama = new OllamaProvider();

  const circuitBreaker = new CircuitBreaker();

  sharedRouter = new ProviderRouter({
    circuitBreaker,
    usageTracker,
    providers: [gemini, openrouter, ollama],
    fallbackOrder: ['gemini', 'openrouter', 'ollama']
  });

  return sharedRouter;
}

/**
 * Cria uma instância do AgentRunner configurada com os MCP servers da sessão
 */
export function createAgentRunner({ mcpServers = {}, allowWrites = false, runtimeServices = null } = {}) {
  const router = getOrCreateProviderRouter();
  const toolRegistry = new ToolRegistry({ allowWrites });
  const services = runtimeServices || getOrCreateRuntimeServices();

  if (mcpServers) {
    toolRegistry.registerMcpServers(mcpServers);
  }

  toolRegistry.registerTool(financialToolDefinition.name, financialToolDefinition);
  toolRegistry.registerTool(basicCalculatorToolDefinition.name, basicCalculatorToolDefinition);
  toolRegistry.registerTool(openAppToolDefinition.name, openAppToolDefinition);
  for (const assistantTool of createAssistantTools()) {
    toolRegistry.registerTool(assistantTool.name, assistantTool);
  }
  for (const practicalTool of createPracticalToolDefinitions()) {
    toolRegistry.registerTool(practicalTool.name, practicalTool);
  }

  const projectRoot = services.projectRoot;
  const sandboxManager = services.sandboxManager;
  for (const engineeringTool of createEngineeringToolDefinitions({
    baseDir: projectRoot,
    sandboxManager,
  })) {
    toolRegistry.registerTool(engineeringTool.name, engineeringTool, 'jarvis_self_coding');
  }

  const pluginScaffoldTool = createPluginScaffoldToolDefinition({
    baseDir: projectRoot,
    sandboxManager,
  });
  toolRegistry.registerTool(pluginScaffoldTool.name, pluginScaffoldTool, 'jarvis_self_coding');

  for (const inspectionTool of createEvolutionInspectionToolDefinitions(sandboxManager)) {
    toolRegistry.registerTool(inspectionTool.name, inspectionTool, 'jarvis_evolution');
  }

  const codebaseMapTool = createCodebaseMapToolDefinition({ baseDir: projectRoot });
  toolRegistry.registerTool(codebaseMapTool.name, codebaseMapTool, 'jarvis_evolution');

  for (const visualTool of createVisualVerificationToolDefinitions()) {
    toolRegistry.registerTool(visualTool.name, visualTool, 'jarvis');
  }

  const pluginManager = new DynamicPluginManager({
    toolRegistry,
    pluginsDir: path.join(projectRoot, 'data', 'plugins'),
  });
  services.trackPluginManager(pluginManager);
  for (const pluginTool of createPluginToolDefinitions(pluginManager)) {
    toolRegistry.registerTool(pluginTool.name, pluginTool, 'jarvis_plugins');
  }

  for (const schedulerTool of createSchedulerToolDefinitions(services.scheduler)) {
    toolRegistry.registerTool(schedulerTool.name, schedulerTool, 'jarvis_scheduler');
  }

  const coordinator = new JarvisAgentCoordinator();
  let runner = null;
  const softwareTeam = new SoftwareEngineeringTeam({
    coordinator,
    sandboxManager,
  });
  for (const teamTool of createSoftwareTeamToolDefinitions({
    softwareTeam,
    getAgentRunner: () => runner,
    coordinator,
    sandboxManager,
  })) {
    toolRegistry.registerTool(teamTool.name, teamTool, 'jarvis_self_coding');
  }

  runner = new AgentRunner({
    router,
    toolRegistry,
    coordinator,
    modelLifecycleManager: sharedModelLifecycleManager,
    taskQueue: sharedInferenceQueue,
  });
  return runner;
}

export {
  GeminiProvider,
  GroqProvider,
  OpenRouterProvider,
  OllamaProvider,
  ProviderRouter,
  CircuitBreaker,
  usageTracker,
  ToolRegistry,
  AgentRunner,
  FREE_MODELS,
  financialToolDefinition,
  basicCalculatorToolDefinition,
  createAssistantTools,
  PracticalTools,
  createPracticalToolDefinitions,
  HardwareResourceManager,
  ModelLifecycleManager,
  ResponseCache,
  TaskQueue,
  buildResourceWarnings,
  JarvisAgentCoordinator,
  SPECIALIZED_AGENT_TYPES,
  CognitiveLayer,
  SelfCodingSandboxManager,
  EngineeringTools,
  createEngineeringToolDefinitions,
  createEvolutionInspectionToolDefinitions,
  createPluginScaffoldToolDefinition,
  analyzeSourceFile,
  analyzeSandboxChanges,
  mapProjectArchitecture,
  createCodebaseMapToolDefinition,
  DynamicPluginManager,
  createPluginToolDefinitions,
  ProactiveScheduler,
  createSchedulerToolDefinitions,
  SoftwareEngineeringTeam,
  createSoftwareTeamToolDefinitions,
  LocalWebDiagnostic,
  createVisualVerificationToolDefinitions,
  JarvisRuntimeServices,
};
