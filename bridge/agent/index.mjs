// bridge/agent/index.mjs
// Ponto de entrada consolidado do cérebro multiprovedor gratuito do JARVIS

import os from 'node:os';
import path from 'node:path';
import { getStoredCredentials } from '../credentials.mjs';
import { GeminiProvider } from './providers/gemini_provider.mjs';
import { GroqProvider } from './providers/groq_provider.mjs';
import { OpenRouterProvider } from './providers/openrouter_provider.mjs';
import { OpenAIProvider } from './providers/openai_provider.mjs';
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
import { createAutonomyToolDefinitions, AutonomyEngine } from './autonomy/autonomy_engine.mjs';
import { createAdaptiveLearningToolDefinitions, AdaptiveLearningEngine } from './learning/adaptive_learning.mjs';
import { createAutomationToolDefinitions, PersistentAutomationEngine } from './scheduler/automation_engine.mjs';
import { createWindowsControlToolDefinitions, WindowsControlTools } from './windows_control.mjs';
import { createExecutionPolicyToolDefinitions, ExecutionPolicyLayer, RISK_TIERS } from './security/execution_policy.mjs';
import { createSkillsEngineToolDefinitions, JarvisSkillsEngine, DialogSessionManager } from './skills/skills_engine.mjs';
import { createDeviceRegistryToolDefinitions, AudioFocusManager, DialogUXStateAggregator, LocalDeviceRegistry } from './skills/audio_focus_and_devices.mjs';
import { createCapabilityToolDefinitions } from './capability_tools.mjs';
import { CapabilityRegistry } from './capabilities/capability_registry.mjs';
import { CapabilityExecutor } from './capabilities/capability_executor.mjs';
import { CAPABILITY_MODULES, CAPABILITY_STATES } from './capabilities/capability_schema.mjs';
import { CANONICAL_1000_CAPABILITIES, CANONICAL_400_CAPABILITIES, populateCapabilityRegistry } from './capabilities/catalog_400.mjs';
import { createCapabilityDiscoveryToolDefinitions } from './capabilities/capability_discovery.mjs';
import {
  HomeAssistantAdapter,
  HomeAssistantWebSocketClient,
  HOME_ASSISTANT_DOMAINS,
  createHomeAssistantAdapterToolDefinitions,
} from '../integrations/home_assistant_adapter.mjs';
import { ConversationalIntelligence } from './skills/conversational_intelligence.mjs';
import { MultimodalPresentationEngine, CARD_TYPES } from './multimodal/presentation_engine.mjs';
import { PlannerEngine } from './autonomy/planner_engine.mjs';
import { LoopGuard, hashToolCall } from './loop_guard.mjs';
import { InformationFlowGuard, TaintTracker, PromptInjectionScanner, CredentialStripper, TAINT_LABELS } from './security/information_flow_guard.mjs';
import { analyzeQueryComplexity, HybridParadigmExecutor } from './learning/complexity_and_hybrid_router.mjs';
import { SessionCompressor } from './session_compressor.mjs';
import { HybridKnowledgeStore, createHybridKnowledgeToolDefinitions } from './knowledge/hybrid_knowledge_store.mjs';
import { parseSkillMarkdown, buildSkillsCatalogXml, TraceDrivenSkillOptimizer } from './skills/skill_markdown_and_traces.mjs';
import { IntelligencePerWattTelemetry, computeInferenceEfficiency, estimateModelFlopsPerToken } from './telemetry/ipw_telemetry.mjs';
import { MorningDigestService, registerMorningDigestSkill } from './autonomy/morning_digest.mjs';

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
  const groq = new GroqProvider({ apiKey: creds.groqKey });
  const openrouter = new OpenRouterProvider({ apiKey: creds.openrouterKey });
  const openai = new OpenAIProvider({ apiKey: creds.openaiKey, defaultModel: creds.openaiModel });
  const ollama = new OllamaProvider();

  const circuitBreaker = new CircuitBreaker();

  sharedRouter = new ProviderRouter({
    circuitBreaker,
    usageTracker,
    providers: [gemini, groq, openrouter, ollama, openai],
    fallbackOrder: ['ollama']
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

  for (const capabilityTool of createCapabilityToolDefinitions({
    toolRegistry,
    router,
    runtimeServices: services,
  })) {
    toolRegistry.registerTool(capabilityTool.name, capabilityTool, 'jarvis_diagnostics');
  }

  for (const autonomyTool of createAutonomyToolDefinitions({
    autonomyEngine: services.autonomyEngine,
    getToolRegistry: () => toolRegistry,
  })) {
    toolRegistry.registerTool(autonomyTool.name, autonomyTool, 'jarvis_autonomy');
  }

  for (const learningTool of createAdaptiveLearningToolDefinitions(services.learningEngine)) {
    toolRegistry.registerTool(learningTool.name, learningTool, 'jarvis_learning');
  }

  for (const automationTool of createAutomationToolDefinitions(services.automationEngine)) {
    toolRegistry.registerTool(automationTool.name, automationTool, 'jarvis_automation');
  }

  for (const winTool of createWindowsControlToolDefinitions({ workspaceRoot: projectRoot })) {
    toolRegistry.registerTool(winTool.name, winTool, 'jarvis_windows');
  }

  for (const policyTool of createExecutionPolicyToolDefinitions(services.policyLayer)) {
    toolRegistry.registerTool(policyTool.name, policyTool, 'jarvis_security');
  }

  for (const skillTool of createSkillsEngineToolDefinitions(services.skillsEngine)) {
    toolRegistry.registerTool(skillTool.name, skillTool, 'jarvis_skills');
  }

  for (const deviceTool of createDeviceRegistryToolDefinitions(services.deviceRegistry)) {
    toolRegistry.registerTool(deviceTool.name, deviceTool, 'jarvis_devices');
  }

  for (const capDiscoveryTool of createCapabilityDiscoveryToolDefinitions({
    registry: services.capabilityRegistry,
    executor: services.capabilityExecutor,
    homeAssistantAdapter: services.homeAssistantAdapter,
    getToolRegistry: () => toolRegistry,
  })) {
    toolRegistry.registerTool(capDiscoveryTool.name, capDiscoveryTool, 'jarvis_capabilities');
  }

  for (const haTool of createHomeAssistantAdapterToolDefinitions(services.homeAssistantAdapter)) {
    toolRegistry.registerTool(haTool.name, haTool, 'jarvis_home_assistant');
  }

  for (const knowledgeTool of createHybridKnowledgeToolDefinitions(services.knowledgeStore)) {
    toolRegistry.registerTool(knowledgeTool.name, knowledgeTool, 'jarvis_knowledge');
  }

  const availableDependencies = [
    'node_runtime',
    'windows_os',
    'local_filesystem',
    'sandbox_manager',
    'automation_engine',
    'hardware_manager',
    'policy_layer',
    'cognitive_layer',
    'autonomy_engine',
    'capability_registry',
    'learning_engine',
    'runtime_services',
    'skills_engine',
    'provider_router',
    'audio_focus',
    'device_registry',
    'agent_runner',
    'dialog_state',
    'git_repo',
    'bridge_http',
  ];
  if (mcpServers && Object.keys(mcpServers).length > 0) {
    availableDependencies.push('sqlite_core');
  }
  if (services.homeAssistantAdapter.isConfigured()) {
    availableDependencies.push('home_assistant_token', 'home_assistant_lan', 'home_assistant_api');
  }
  services.capabilityRegistry.syncRuntimeEnvironment({
    toolNames: Array.from(toolRegistry.tools.keys()),
    availableDependencies,
  });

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
  OpenAIProvider,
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
  AutonomyEngine,
  AdaptiveLearningEngine,
  PersistentAutomationEngine,
  WindowsControlTools,
  ExecutionPolicyLayer,
  RISK_TIERS,
  JarvisSkillsEngine,
  DialogSessionManager,
  AudioFocusManager,
  DialogUXStateAggregator,
  LocalDeviceRegistry,
  CapabilityRegistry,
  CapabilityExecutor,
  CAPABILITY_MODULES,
  CAPABILITY_STATES,
  CANONICAL_1000_CAPABILITIES,
  CANONICAL_400_CAPABILITIES,
  populateCapabilityRegistry,
  createCapabilityDiscoveryToolDefinitions,
  HomeAssistantAdapter,
  HomeAssistantWebSocketClient,
  HOME_ASSISTANT_DOMAINS,
  createHomeAssistantAdapterToolDefinitions,
  ConversationalIntelligence,
  MultimodalPresentationEngine,
  CARD_TYPES,
  PlannerEngine,
  LoopGuard,
  hashToolCall,
  InformationFlowGuard,
  TaintTracker,
  PromptInjectionScanner,
  CredentialStripper,
  TAINT_LABELS,
  analyzeQueryComplexity,
  HybridParadigmExecutor,
  SessionCompressor,
  HybridKnowledgeStore,
  createHybridKnowledgeToolDefinitions,
  parseSkillMarkdown,
  buildSkillsCatalogXml,
  TraceDrivenSkillOptimizer,
  IntelligencePerWattTelemetry,
  computeInferenceEfficiency,
  estimateModelFlopsPerToken,
  MorningDigestService,
  registerMorningDigestSkill,
};
