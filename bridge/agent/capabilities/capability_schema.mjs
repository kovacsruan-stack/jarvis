/**
 * JARVIS 4.0 — Capability Registry Schema & Module Taxonomy (Cycle 3).
 */

import { z } from 'zod'

export const CAPABILITY_STATES = Object.freeze({
  PLANNED: 'PLANNED',
  IN_DEVELOPMENT: 'IN_DEVELOPMENT',
  IMPLEMENTED: 'IMPLEMENTED',
  TESTED: 'TESTED',
  PARTIAL: 'PARTIAL',
  BLOCKED: 'BLOCKED',
  FAILED: 'FAILED',
})

export const VALIDATION_STATES = Object.freeze({
  VERIFIED: 'VERIFIED',
  UNVERIFIABLE: 'UNVERIFIABLE',
  BLOCKED: 'BLOCKED',
  FAILED: 'FAILED',
  NOT_TESTED: 'NOT_TESTED',
})

import { ADDITIONAL_CAPABILITY_MODULES } from './capability_taxonomy_extension.mjs'

export const CAPABILITY_MODULES = Object.freeze([
  { id: 1, key: 'brain_intelligence', name: 'Cérebro central e inteligência', range: [1, 20] },
  { id: 2, key: 'memory_learning', name: 'Memória e aprendizagem', range: [21, 40] },
  { id: 3, key: 'voice_communication', name: 'Controle de voz e comunicação', range: [41, 60] },
  { id: 4, key: 'windows_control', name: 'Controle completo do Windows', range: [61, 80] },
  { id: 5, key: 'files_storage', name: 'Arquivos e armazenamento', range: [81, 100] },
  { id: 6, key: 'home_assistant_core', name: 'Home Assistant e automação residencial', range: [101, 120] },
  { id: 7, key: 'home_assistant_advanced', name: 'Home Assistant avançado', range: [121, 140] },
  { id: 8, key: 'home_security', name: 'Segurança residencial e monitoramento', range: [141, 160] },
  { id: 9, key: 'internet_research', name: 'Internet, pesquisa e conhecimento', range: [161, 180] },
  { id: 10, key: 'software_development', name: 'Desenvolvimento de software', range: [181, 200] },
  { id: 11, key: 'infra_devops', name: 'Infraestrutura e DevOps', range: [201, 220] },
  { id: 12, key: 'hardware_performance', name: 'Hardware e desempenho', range: [221, 240] },
  { id: 13, key: 'projects_productivity', name: 'Gestão de projetos e produtividade', range: [241, 260] },
  { id: 14, key: 'communication_relations', name: 'Comunicação e relacionamento', range: [261, 280] },
  { id: 15, key: 'multimodal_vision', name: 'Multimodalidade e visão computacional', range: [281, 300] },
  { id: 16, key: 'intelligent_automation', name: 'Automação inteligente e autonomia', range: [301, 320] },
  { id: 17, key: 'specialized_agents', name: 'Agentes especializados', range: [321, 340] },
  { id: 18, key: 'digital_security', name: 'Segurança digital e proteção', range: [341, 360] },
  { id: 19, key: 'personal_life_routine', name: 'Vida pessoal, casa e rotina', range: [361, 380] },
  { id: 20, key: 'jarvis_evolution_admin', name: 'Evolução e administração do JARVIS', range: [381, 400] },
  ...ADDITIONAL_CAPABILITY_MODULES,
])

export const CapabilityMetadataSchema = z.object({
  id: z.string().regex(/^cap_\d{3,4}$/),
  catalogNumber: z.number().int().min(1).max(1000),
  name: z.string().min(3).max(160),
  description: z.string().min(5).max(500),
  moduleId: z.number().int().min(1).max(40),
  category: z.string().min(3).max(100),
  intent: z.string().min(2).max(80),
  keywords: z.array(z.string().min(1).max(60)).min(1).max(20),
  exampleCommands: z.array(z.string().min(2).max(200)).min(1).max(5),
  requiredTools: z.array(z.string().min(1).max(80)).max(15),
  specialistAgent: z.string().min(2).max(60),
  modulePath: z.string().max(180).default(''),
  dependencies: z.array(z.string().min(1).max(80)).max(15),
  permissionLevel: z.enum(['R0', 'R1', 'R2', 'R3', 'R4']),
  implementationStatus: z.enum([
    'PLANNED',
    'IN_DEVELOPMENT',
    'IMPLEMENTED',
    'TESTED',
    'PARTIAL',
    'BLOCKED',
    'FAILED',
  ]),
  validationStatus: z.enum([
    'VERIFIED',
    'UNVERIFIABLE',
    'BLOCKED',
    'FAILED',
    'NOT_TESTED',
  ]),
  associatedTests: z.array(z.string().max(160)).max(10),
  configRequirements: z.array(z.string().max(160)).max(10),
  knownErrors: z.array(z.string().max(200)).max(10).default([]),
  blockerReason: z.string().max(240).default(''),
  priority: z.enum(['P0', 'P1', 'P2']).default('P2'),
  origin: z.enum(['legacy_catalog', 'alexa_ecosystem', 'capability_backlog']).default('legacy_catalog'),
})

export function validateCapabilityEntry(entry) {
  const parsed = CapabilityMetadataSchema.safeParse(entry)
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
    throw new Error(`Metadados inválidos para capacidade ${entry?.id || 'desconhecida'}: ${issues}`)
  }
  return parsed.data
}
