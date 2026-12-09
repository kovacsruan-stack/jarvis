# JARVIS Documentation

Central index for JARVIS architecture, agents, capabilities, integrations, memory, hardware, tools, research, and validation documentation. This index does not change runtime structure.

## Start here

| Goal | Document |
|---|---|
| Understand the vision and architecture direction | [Target architecture 5.0](architecture/JARVIS_TARGET_ARCHITECTURE_5.0.md) |
| Browse available agents | [Agent catalog](agents/AGENT_CATALOG.md) |
| Browse available tools | [Tool catalog](tools/TOOL_CATALOG.md) |
| Understand capability coverage | [Capability status](capabilities/CAPABILITY_STATUS.md) |
| Review integrations | [Integration catalog](integrations/INTEGRATION_CATALOG.md) |
| Understand memory | [Memory strategy](memory/MEMORY_STRATEGY.md) |
| Review hardware policy | [Hardware policy](hardware/HARDWARE_POLICY.md) |
| Inspect validation evidence | [Capability audit](validation/JARVIS_4.0_CAPABILITY_AUDIT.md) |

## Topic index

### 1. Architecture and evolution
- [Architecture 2.0](architecture/ARCHITECTURE_2.0.md)
- [Architecture 3.0](architecture/ARCHITECTURE_3.0.md)
- [Architecture 4.0](architecture/ARCHITECTURE_4.0.md)
- [Architecture 4.0 — cycle 2 and Alexa](architecture/ARCHITECTURE_4.0_CYCLE2_ALEXA.md)
- [Target architecture 5.0](architecture/JARVIS_TARGET_ARCHITECTURE_5.0.md)
- [Cycle 5 architecture](architecture/JARVIS_CYCLE5_ARCHITECTURE.md)
- [Planner engine](architecture/JARVIS_PLANNER_ENGINE.md)
- [Memory engine](architecture/JARVIS_MEMORY_ENGINE.md)
- [OpenJARVIS integration](architecture/JARVIS_OPENJARVIS_INTEGRATION.md)
- [Alexa integration](architecture/JARVIS_ALEXA_INTEGRATION.md)
- [Local voice and smart home](architecture/JARVIS_LOCAL_VOICE_AND_SMARTHOME.md)

### 2. Agents, tools, and capabilities
- [Agent catalog](agents/AGENT_CATALOG.md)
- [Tool catalog](tools/TOOL_CATALOG.md)
- [1,000-capability catalog — Markdown](capabilities/CAPABILITY_CATALOG_1000.md)
- [1,000-capability catalog — CSV](capabilities/CAPABILITY_CATALOG_1000.csv)
- [1,000-capability catalog — JSON](capabilities/CAPABILITY_CATALOG_1000.json)
- [400-capability catalog](capabilities/CAPABILITY_CATALOG_400.md)
- [Capability dependencies](capabilities/CAPABILITY_DEPENDENCIES.md)
- [Capability status](capabilities/CAPABILITY_STATUS.md)
- [Capability traceability](capabilities/CAPABILITY_TRACEABILITY.md)

### 3. Integrations and ecosystem
- [Integration catalog](integrations/INTEGRATION_CATALOG.md)
- [Letta evaluation](integrations/LETTA_EVALUATION.md)
- [Alexa ecosystem audit](research/ALEXA_ECOSYSTEM_AUDIT.md)
- [Alexa project compatibility](research/ALEXA_PROJECT_COMPATIBILITY.csv)
- [Community research](research/COMMUNITY_RESEARCH.md)

### 4. Memory, hardware, and benchmarks
- [Memory strategy](memory/MEMORY_STRATEGY.md)
- [Hardware policy](hardware/HARDWARE_POLICY.md)
- [Benchmarks](benchmarks/BENCHMARKS.md)

### 5. Validation, reports, and evidence
- [JARVIS 4.0 capability audit](validation/JARVIS_4.0_CAPABILITY_AUDIT.md)
- [1,000-capability catalog report](validation/JARVIS_4.0_CATALOG_1000_REPORT.md)
- [Cycle 3 report](validation/JARVIS_4.0_CYCLE3_REPORT.md)
- [Cycle 3 test results](validation/JARVIS_4.0_CYCLE3_TEST_RESULTS.json)
- [Cycle 3 capability matrix](validation/JARVIS_4.0_CYCLE3_CAPABILITIES.csv)
- [Cycle 4 report](validation/JARVIS_4.0_CYCLE4_REPORT.md)
- [Cycle 5 report](validation/JARVIS_4.0_CYCLE5_REPORT.md)
- [Cycle 5 test results](validation/JARVIS_CYCLE5_TEST_RESULTS.md)
- [Registered tools](validation/JARVIS_4.0_REGISTERED_TOOLS.csv)
- [Local voice and smart home report](validation/JARVIS_LOCAL_VOICE_SMARTHOME_REPORT.md)
- [Home Assistant integration validation — 2026-11-30](validation/brain-home-assistant-2026-11-30.md)

## Entry documents and policies

- [Main README](../README.md)
- [Security policy](../SECURITY.md)

## How to interpret documentation

- Target architectures and plans describe direction; they do not prove implementation.
- Catalogs are documented inventories; actual availability depends on code, configuration, permissions, and installed services.
- Reports and test results are dated evidence and must be read in context.
- A documented integration does not mean credentials, the external environment, or the complete workflow have been validated.
- Do not expose the bridge to public networks without authentication, authorization, origin validation, and threat review.

## Maintenance conventions

1. Update this index when documents are added or renamed.
2. Preserve paths used by scripts, tests, links, and automations.
3. Distinguish implemented, experimental, planned, and externally dependent capabilities.
4. Keep credentials out of the repository and review tool permissions before enabling writes.
5. Keep Vibecoding transparent: AI assists implementation, while review, decisions, tests, and accountability remain human responsibilities.

## Contributor and agent instructions

Read the repository-specific [AGENTS.md](../AGENTS.md) before changing code, documentation, or infrastructure. It defines the project scope, validation commands, security boundaries, generated-file policy, and safe structural-change criteria.
- [Repository structure map](REPOSITORY_MAP.md) — directory responsibilities and maintenance guidance.


## Root file catalog

- [Root file catalog](ROOT_FILE_CATALOG.md) — purpose of root-level build, dependency, deployment, and security files.
