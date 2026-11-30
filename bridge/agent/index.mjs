// bridge/agent/index.mjs
// Ponto de entrada consolidado do cérebro multiprovedor gratuito do JARVIS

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
import { HardwareResourceManager, ModelLifecycleManager, ResponseCache, TaskQueue } from './hardware_optimizer.mjs';
import { JarvisAgentCoordinator, SPECIALIZED_AGENT_TYPES } from './specialized_agents.mjs';
import { CognitiveLayer } from './cognitive/index.mjs';

let sharedRouter = null;

const sharedHardwareResourceManager = new HardwareResourceManager();
const sharedModelLifecycleManager = new ModelLifecycleManager({
  resourceManager: sharedHardwareResourceManager,
});
const sharedInferenceQueue = new TaskQueue({ maxConcurrency: 1, maxQueueLength: 8 });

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
export function createAgentRunner({ mcpServers = {}, allowWrites = false } = {}) {
  const router = getOrCreateProviderRouter();
  const toolRegistry = new ToolRegistry({ allowWrites });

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

  return new AgentRunner({
    router,
    toolRegistry,
    modelLifecycleManager: sharedModelLifecycleManager,
    taskQueue: sharedInferenceQueue,
  });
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
  JarvisAgentCoordinator,
  SPECIALIZED_AGENT_TYPES,
  CognitiveLayer
};
