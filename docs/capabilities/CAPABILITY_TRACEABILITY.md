# JARVIS 4.0 — Matriz de Rastreabilidade de Capacidades

Gerado em `2026-12-01T13:01:35.959Z`. Mapeamento direto entre cada capacidade (#1–#400), módulo responsável, agente especialista, ferramentas exigidas, ferramentas presentes/ausentes e testes associados.

| # | ID | Módulo Responsável | Agente Especialista | Ferramentas Requeridas | Ferramentas Ausentes | Testes Associados |
|---:|---|---|---|---|---|---|
| 1 | `cap_001` | `undefined` | Jarvis General | get_intent_classification | get_intent_classification | test/agent-multi-provider.test.mjs |
| 2 | `cap_002` | `undefined` | Jarvis General | get_runtime_diagnostics | — | test/agent-multi-provider.test.mjs |
| 3 | `cap_003` | `undefined` | Jarvis System | get_runtime_diagnostics | — | test/agent-multi-provider.test.mjs |
| 4 | `cap_004` | `undefined` | Jarvis General | get_local_ai_runtime | — | test/ollama-provider-config.test.mjs, test/gemma4-integration.test.mjs |
| 5 | `cap_005` | `undefined` | Jarvis Analyst | — | — | test/agent-multi-provider.test.mjs |
| 6 | `cap_006` | `undefined` | Jarvis Planner | get_runtime_diagnostics | — | test/cognitive-layer.test.mjs |
| 7 | `cap_007` | `undefined` | Jarvis General | — | — | test/cognitive-layer.test.mjs |
| 8 | `cap_008` | `undefined` | Jarvis Analyst | — | — | test/cognitive-layer.test.mjs |
| 9 | `cap_009` | `undefined` | Jarvis Memory | — | — | test/cognitive-layer.test.mjs |
| 10 | `cap_010` | `undefined` | Jarvis Analyst | basic_calculator | — | test/basic-calculator.test.mjs |
| 11 | `cap_011` | `undefined` | Jarvis Analyst | financial_calculator | — | test/agent-multi-provider.test.mjs |
| 12 | `cap_012` | `undefined` | Jarvis General | get_current_datetime | — | test/assistant-tools.test.mjs |
| 13 | `cap_013` | `undefined` | Jarvis Analyst | convert_units | — | test/assistant-tools.test.mjs |
| 14 | `cap_014` | `undefined` | Jarvis Analyst | calculate_date_difference, calculate_date_offset | — | test/assistant-tools.test.mjs |
| 15 | `cap_015` | `undefined` | Jarvis General | analyze_text | — | test/assistant-tools.test.mjs |
| 16 | `cap_016` | `undefined` | Jarvis Developer | compare_texts | — | test/practical-tools.test.mjs |
| 17 | `cap_017` | `undefined` | Jarvis General | — | — | test/cognitive-layer.test.mjs |
| 18 | `cap_018` | `undefined` | Jarvis General | get_local_ai_runtime | — | test/bridge-network.test.mjs |
| 19 | `cap_019` | `undefined` | Jarvis Analyst | — | — | — |
| 20 | `cap_020` | `undefined` | Jarvis Analyst | — | — | — |
| 21 | `cap_021` | `undefined` | Jarvis Memory | search_memory, get_memory_context | search_memory, get_memory_context | test/legacy-core-integration.test.mjs |
| 22 | `cap_022` | `undefined` | Jarvis Memory | save_memory | save_memory | test/legacy-core-integration.test.mjs |
| 23 | `cap_023` | `undefined` | Jarvis Memory | delete_memory | delete_memory | test/legacy-core-integration.test.mjs |
| 24 | `cap_024` | `undefined` | Jarvis Memory | list_memory | list_memory | test/legacy-core-integration.test.mjs |
| 25 | `cap_025` | `undefined` | Jarvis Memory | list_workspaces | list_workspaces | test/legacy-core-integration.test.mjs |
| 26 | `cap_026` | `undefined` | Jarvis Memory | get_recent_history | get_recent_history | test/legacy-core-integration.test.mjs |
| 27 | `cap_027` | `undefined` | Jarvis Memory | backup_memory_database | backup_memory_database | test/legacy-core-integration.test.mjs |
| 28 | `cap_028` | `undefined` | Jarvis Memory | get_memory_stats | get_memory_stats | test/legacy-core-integration.test.mjs |
| 29 | `cap_029` | `undefined` | Jarvis Memory | find_learned_lessons, record_learned_lesson | find_learned_lessons, record_learned_lesson | test/legacy-core-integration.test.mjs |
| 30 | `cap_030` | `undefined` | Jarvis Memory | get_adaptive_learning_summary, record_execution_feedback | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 31 | `cap_031` | `undefined` | Jarvis Memory | get_adaptive_learning_summary | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 32 | `cap_032` | `undefined` | Jarvis Memory | get_adaptive_learning_summary | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 33 | `cap_033` | `undefined` | Jarvis Memory | find_verified_procedures | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 34 | `cap_034` | `undefined` | Jarvis Memory | consolidate_adaptive_memory | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 35 | `cap_035` | `undefined` | Jarvis Memory | get_adaptive_learning_summary | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 36 | `cap_036` | `undefined` | Jarvis Memory | save_memory | save_memory | test/legacy-core-integration.test.mjs |
| 37 | `cap_037` | `undefined` | Jarvis Memory | list_memory, delete_memory | list_memory, delete_memory | test/autonomy-learning-alexa-cycle2.test.mjs |
| 38 | `cap_038` | `undefined` | Jarvis Memory | — | — | test/integrations-foundation.test.mjs |
| 39 | `cap_039` | `undefined` | Jarvis Memory | — | — | — |
| 40 | `cap_040` | `undefined` | Jarvis Memory | — | — | — |
| 41 | `cap_041` | `undefined` | Jarvis System | — | — | core/python/tests/test_alexa_wake_word.py |
| 42 | `cap_042` | `undefined` | Jarvis System | — | — | core/python/tests/test_alexa_wake_word.py |
| 43 | `cap_043` | `undefined` | Jarvis System | — | — | core/python/tests/test_alexa_wake_word.py |
| 44 | `cap_044` | `undefined` | Jarvis System | — | — | test/voice-worker.test.mjs |
| 45 | `cap_045` | `undefined` | Jarvis System | — | — | test/voice-worker.test.mjs |
| 46 | `cap_046` | `undefined` | Jarvis System | — | — | test/voice-worker.test.mjs |
| 47 | `cap_047` | `undefined` | Jarvis System | — | — | test/voice-worker.test.mjs |
| 48 | `cap_048` | `undefined` | Jarvis System | — | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 49 | `cap_049` | `undefined` | Jarvis System | — | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 50 | `cap_050` | `undefined` | Jarvis System | — | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 51 | `cap_051` | `undefined` | Jarvis General | dispatch_skill_utterance | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 52 | `cap_052` | `undefined` | Jarvis General | dispatch_skill_utterance | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 53 | `cap_053` | `undefined` | Jarvis General | — | — | — |
| 54 | `cap_054` | `undefined` | Jarvis System | — | — | core/python/tests/test_alexa_wake_word.py |
| 55 | `cap_055` | `undefined` | Jarvis System | — | — | test/bridge-network.test.mjs |
| 56 | `cap_056` | `undefined` | Jarvis System | — | — | test/voice-worker.test.mjs |
| 57 | `cap_057` | `undefined` | Jarvis System | — | — | — |
| 58 | `cap_058` | `undefined` | Jarvis System | — | — | — |
| 59 | `cap_059` | `undefined` | Jarvis System | — | — | — |
| 60 | `cap_060` | `undefined` | Jarvis General | — | — | — |
| 61 | `cap_061` | `undefined` | Jarvis System | list_windows_processes | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 62 | `cap_062` | `undefined` | Jarvis System | open_application, open_app | open_app | test/agent-multi-provider.test.mjs |
| 63 | `cap_063` | `undefined` | Jarvis System | close_allowed_app | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 64 | `cap_064` | `undefined` | Jarvis System | — | — | test/windows-automation.test.mjs |
| 65 | `cap_065` | `undefined` | Jarvis System | — | — | test/windows-automation.test.mjs |
| 66 | `cap_066` | `undefined` | Jarvis System | inspect_windows_services | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 67 | `cap_067` | `undefined` | Jarvis System | — | — | test/windows-automation.test.mjs |
| 68 | `cap_068` | `undefined` | Jarvis System | — | — | test/policy.test.mjs |
| 69 | `cap_069` | `undefined` | Jarvis System | — | — | test/policy.test.mjs |
| 70 | `cap_070` | `undefined` | Jarvis System | — | — | — |
| 71 | `cap_071` | `undefined` | Jarvis System | — | — | — |
| 72 | `cap_072` | `undefined` | Jarvis System | — | — | — |
| 73 | `cap_073` | `undefined` | Jarvis System | — | — | — |
| 74 | `cap_074` | `undefined` | Jarvis System | — | — | — |
| 75 | `cap_075` | `undefined` | Jarvis System | — | — | — |
| 76 | `cap_076` | `undefined` | Jarvis System | — | — | — |
| 77 | `cap_077` | `undefined` | Jarvis System | — | — | — |
| 78 | `cap_078` | `undefined` | Jarvis System | — | — | — |
| 79 | `cap_079` | `undefined` | Jarvis System | — | — | — |
| 80 | `cap_080` | `undefined` | Jarvis System | — | — | test/windows-automation.test.mjs |
| 81 | `cap_081` | `undefined` | Jarvis System | search_file | search_file | test/legacy-core-integration.test.mjs |
| 82 | `cap_082` | `undefined` | Jarvis Developer | search_document | — | test/practical-tools.test.mjs |
| 83 | `cap_083` | `undefined` | Jarvis System | inspect_storage_health | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 84 | `cap_084` | `undefined` | Jarvis Developer | read_file_range | — | test/self-coding-sandbox.test.mjs |
| 85 | `cap_085` | `undefined` | Jarvis System | organize_workspace_directory | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 86 | `cap_086` | `undefined` | Jarvis Developer | export_report | — | test/practical-tools.test.mjs |
| 87 | `cap_087` | `undefined` | Jarvis System | get_execution_audit_log | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 88 | `cap_088` | `undefined` | Jarvis System | list_evolution_sandboxes | — | test/evolution-runtime-and-static-audit.test.mjs |
| 89 | `cap_089` | `undefined` | Jarvis System | — | — | — |
| 90 | `cap_090` | `undefined` | Jarvis System | — | — | — |
| 91 | `cap_091` | `undefined` | Jarvis System | — | — | — |
| 92 | `cap_092` | `undefined` | Jarvis Analyst | — | — | — |
| 93 | `cap_093` | `undefined` | Jarvis Analyst | — | — | — |
| 94 | `cap_094` | `undefined` | Jarvis Planner | — | — | — |
| 95 | `cap_095` | `undefined` | Jarvis System | — | — | — |
| 96 | `cap_096` | `undefined` | Jarvis System | — | — | — |
| 97 | `cap_097` | `undefined` | Jarvis Memory | — | — | — |
| 98 | `cap_098` | `undefined` | Jarvis System | — | — | — |
| 99 | `cap_099` | `undefined` | Jarvis System | — | — | — |
| 100 | `cap_100` | `undefined` | Jarvis System | — | — | test/policy.test.mjs |
| 101 | `cap_101` | `undefined` | Jarvis Home | home_assistant_status, ha_adapter_diagnostics | home_assistant_status | test/home-assistant-cycle3.test.mjs |
| 102 | `cap_102` | `undefined` | Jarvis Home | list_home_assistant_entities, ha_discover_entities | list_home_assistant_entities | test/home-assistant-cycle3.test.mjs |
| 103 | `cap_103` | `undefined` | Jarvis Home | get_home_assistant_entity_state, ha_get_entity_state | get_home_assistant_entity_state | test/home-assistant-cycle3.test.mjs |
| 104 | `cap_104` | `undefined` | Jarvis Home | ha_list_services | — | test/home-assistant-cycle3.test.mjs |
| 105 | `cap_105` | `undefined` | Jarvis Home | ha_sync_local_devices, discover_local_devices | — | test/home-assistant-cycle3.test.mjs |
| 106 | `cap_106` | `undefined` | Jarvis Home | ha_diagnose_unavailable | — | test/home-assistant-cycle3.test.mjs |
| 107 | `cap_107` | `undefined` | Jarvis Home | ha_execute_domain_action, control_home_assistant | control_home_assistant | test/home-assistant-cycle3.test.mjs |
| 108 | `cap_108` | `undefined` | Jarvis Home | ha_execute_domain_action | — | test/home-assistant-cycle3.test.mjs |
| 109 | `cap_109` | `undefined` | Jarvis Home | ha_execute_domain_action | — | test/home-assistant-cycle3.test.mjs |
| 110 | `cap_110` | `undefined` | Jarvis Home | ha_execute_domain_action | — | test/home-assistant-cycle3.test.mjs |
| 111 | `cap_111` | `undefined` | Jarvis Home | ha_execute_domain_action | — | test/home-assistant-cycle3.test.mjs |
| 112 | `cap_112` | `undefined` | Jarvis Home | ha_get_entity_state | — | test/home-assistant-cycle3.test.mjs |
| 113 | `cap_113` | `undefined` | Jarvis Home | ha_get_entity_state | — | test/home-assistant-cycle3.test.mjs |
| 114 | `cap_114` | `undefined` | Jarvis Home | ha_execute_domain_action | — | test/home-assistant-cycle3.test.mjs |
| 115 | `cap_115` | `undefined` | Jarvis Home | ha_execute_domain_action | — | test/home-assistant-cycle3.test.mjs |
| 116 | `cap_116` | `undefined` | Jarvis Home | ha_execute_domain_action, control_home_assistant | control_home_assistant | test/home-assistant-cycle3.test.mjs |
| 117 | `cap_117` | `undefined` | Jarvis Home | ha_execute_domain_action | — | test/home-assistant-cycle3.test.mjs |
| 118 | `cap_118` | `undefined` | Jarvis Home | ha_execute_domain_action | — | test/home-assistant-cycle3.test.mjs |
| 119 | `cap_119` | `undefined` | Jarvis Home | ha_execute_domain_action | — | test/home-assistant-cycle3.test.mjs |
| 120 | `cap_120` | `undefined` | Jarvis Home | ha_execute_domain_action | — | test/home-assistant-cycle3.test.mjs |
| 121 | `cap_121` | `undefined` | Jarvis Home | ha_adapter_diagnostics | — | test/home-assistant-cycle3.test.mjs |
| 122 | `cap_122` | `undefined` | Jarvis Home | ha_discover_entities | — | test/home-assistant-cycle3.test.mjs |
| 123 | `cap_123` | `undefined` | Jarvis Home | ha_adapter_diagnostics | — | test/home-assistant-cycle3.test.mjs |
| 124 | `cap_124` | `undefined` | Jarvis Home | — | — | test/home-assistant-cycle3.test.mjs |
| 125 | `cap_125` | `undefined` | Jarvis Home | — | — | test/home-assistant-cycle3.test.mjs |
| 126 | `cap_126` | `undefined` | Jarvis Home | — | — | test/home-assistant-cycle3.test.mjs |
| 127 | `cap_127` | `undefined` | Jarvis Home | — | — | test/home-assistant-cycle3.test.mjs |
| 128 | `cap_128` | `undefined` | Jarvis Home | — | — | test/home-assistant-cycle3.test.mjs |
| 129 | `cap_129` | `undefined` | Jarvis Home | — | — | test/home-assistant-cycle3.test.mjs |
| 130 | `cap_130` | `undefined` | Jarvis Home | — | — | test/home-assistant-cycle3.test.mjs |
| 131 | `cap_131` | `undefined` | Jarvis Home | — | — | — |
| 132 | `cap_132` | `undefined` | Jarvis Home | — | — | — |
| 133 | `cap_133` | `undefined` | Jarvis Home | — | — | — |
| 134 | `cap_134` | `undefined` | Jarvis Home | — | — | — |
| 135 | `cap_135` | `undefined` | Jarvis Home | — | — | — |
| 136 | `cap_136` | `undefined` | Jarvis Home | — | — | — |
| 137 | `cap_137` | `undefined` | Jarvis Home | — | — | — |
| 138 | `cap_138` | `undefined` | Jarvis Home | — | — | — |
| 139 | `cap_139` | `undefined` | Jarvis Home | — | — | — |
| 140 | `cap_140` | `undefined` | Jarvis Home | — | — | — |
| 141 | `cap_141` | `undefined` | Jarvis Home | ha_execute_domain_action | — | test/home-assistant-cycle3.test.mjs |
| 142 | `cap_142` | `undefined` | Jarvis Home | ha_execute_domain_action | — | test/home-assistant-cycle3.test.mjs |
| 143 | `cap_143` | `undefined` | Jarvis Home | ha_get_entity_state | — | test/home-assistant-cycle3.test.mjs |
| 144 | `cap_144` | `undefined` | Jarvis Home | — | — | test/home-assistant-cycle3.test.mjs |
| 145 | `cap_145` | `undefined` | Jarvis Home | — | — | test/home-assistant-cycle3.test.mjs |
| 146 | `cap_146` | `undefined` | Jarvis Home | — | — | — |
| 147 | `cap_147` | `undefined` | Jarvis Home | — | — | — |
| 148 | `cap_148` | `undefined` | Jarvis Home | — | — | — |
| 149 | `cap_149` | `undefined` | Jarvis Home | — | — | — |
| 150 | `cap_150` | `undefined` | Jarvis Home | — | — | — |
| 151 | `cap_151` | `undefined` | Jarvis Home | — | — | — |
| 152 | `cap_152` | `undefined` | Jarvis System | — | — | — |
| 153 | `cap_153` | `undefined` | Jarvis Home | — | — | — |
| 154 | `cap_154` | `undefined` | Jarvis Home | — | — | — |
| 155 | `cap_155` | `undefined` | Jarvis Home | — | — | — |
| 156 | `cap_156` | `undefined` | Jarvis Home | — | — | — |
| 157 | `cap_157` | `undefined` | Jarvis Home | — | — | — |
| 158 | `cap_158` | `undefined` | Jarvis Home | — | — | — |
| 159 | `cap_159` | `undefined` | Jarvis Home | — | — | — |
| 160 | `cap_160` | `undefined` | Jarvis Home | — | — | test/home-assistant-cycle3.test.mjs |
| 161 | `cap_161` | `undefined` | Jarvis General | probe_url | probe_url | test/net.test.mjs |
| 162 | `cap_162` | `undefined` | Jarvis General | blade | blade | test/page.test.mjs |
| 163 | `cap_163` | `undefined` | Jarvis System | network_diagnostic | — | test/practical-tools.test.mjs |
| 164 | `cap_164` | `undefined` | Jarvis General | — | — | test/integrations-foundation.test.mjs |
| 165 | `cap_165` | `undefined` | Jarvis Analyst | — | — | test/integrations-foundation.test.mjs |
| 166 | `cap_166` | `undefined` | Jarvis General | — | — | test/integrations-foundation.test.mjs |
| 167 | `cap_167` | `undefined` | Jarvis Analyst | — | — | — |
| 168 | `cap_168` | `undefined` | Jarvis General | — | — | — |
| 169 | `cap_169` | `undefined` | Jarvis General | — | — | — |
| 170 | `cap_170` | `undefined` | Jarvis Analyst | — | — | — |
| 171 | `cap_171` | `undefined` | Jarvis Analyst | — | — | — |
| 172 | `cap_172` | `undefined` | Jarvis Analyst | compare_texts | — | test/practical-tools.test.mjs |
| 173 | `cap_173` | `undefined` | Jarvis Analyst | — | — | — |
| 174 | `cap_174` | `undefined` | Jarvis System | network_diagnostic | — | test/practical-tools.test.mjs |
| 175 | `cap_175` | `undefined` | Jarvis Analyst | — | — | — |
| 176 | `cap_176` | `undefined` | Jarvis Memory | export_report | — | test/practical-tools.test.mjs |
| 177 | `cap_177` | `undefined` | Jarvis General | analyze_text | — | test/assistant-tools.test.mjs |
| 178 | `cap_178` | `undefined` | Jarvis General | calculate_date_difference | — | — |
| 179 | `cap_179` | `undefined` | Jarvis Developer | — | — | — |
| 180 | `cap_180` | `undefined` | Jarvis System | — | — | test/net.test.mjs, test/visual-verification.test.mjs |
| 181 | `cap_181` | `undefined` | Jarvis Developer | inspect_project_architecture | — | test/evolution-runtime-and-static-audit.test.mjs |
| 182 | `cap_182` | `undefined` | Jarvis Developer | analyze_project_code | — | test/practical-tools.test.mjs |
| 183 | `cap_183` | `undefined` | Jarvis Developer | create_evolution_sandbox | — | test/self-coding-sandbox.test.mjs |
| 184 | `cap_184` | `undefined` | Jarvis Developer | apply_code_patch | — | test/self-coding-sandbox.test.mjs |
| 185 | `cap_185` | `undefined` | Jarvis Developer | scaffold_project | — | test/self-coding-sandbox.test.mjs |
| 186 | `cap_186` | `undefined` | Jarvis Developer | get_code_diff | — | test/self-coding-sandbox.test.mjs |
| 187 | `cap_187` | `undefined` | Jarvis Developer | run_sandbox_quality_gate | — | test/evolution-runtime-and-static-audit.test.mjs |
| 188 | `cap_188` | `undefined` | Jarvis Developer | develop_software_feature | — | test/software-team-pipeline.test.mjs |
| 189 | `cap_189` | `undefined` | Jarvis Developer | generate_plugin_scaffold | — | test/evolution-runtime-and-static-audit.test.mjs |
| 190 | `cap_190` | `undefined` | Jarvis Developer | get_sandbox_review_bundle, inspect_sandbox_proposal | — | test/evolution-runtime-and-static-audit.test.mjs |
| 191 | `cap_191` | `undefined` | Jarvis Developer | propose_evolution | — | test/isolated-runner-and-logger.test.mjs |
| 192 | `cap_192` | `undefined` | Jarvis Developer | — | — | test/self-coding-sandbox.test.mjs |
| 193 | `cap_193` | `undefined` | Jarvis Developer | inspect_local_web_app | — | test/visual-verification.test.mjs |
| 194 | `cap_194` | `undefined` | Jarvis Developer | run_sandbox_quality_gate | — | test/isolated-runner-and-logger.test.mjs |
| 195 | `cap_195` | `undefined` | Jarvis Developer | discard_evolution_sandbox | — | test/self-coding-sandbox.test.mjs |
| 196 | `cap_196` | `undefined` | Jarvis Developer | develop_software_feature | — | test/software-team-pipeline.test.mjs |
| 197 | `cap_197` | `undefined` | Jarvis Developer | — | — | test/integrations-foundation.test.mjs |
| 198 | `cap_198` | `undefined` | Jarvis Developer | — | — | — |
| 199 | `cap_199` | `undefined` | Jarvis Developer | — | — | — |
| 200 | `cap_200` | `undefined` | Jarvis Developer | — | — | test/isolated-runner-and-logger.test.mjs |
| 201 | `cap_201` | `undefined` | Jarvis Developer | — | — | — |
| 202 | `cap_202` | `undefined` | Jarvis Developer | — | — | — |
| 203 | `cap_203` | `undefined` | Jarvis System | — | — | test/voice-worker.test.mjs |
| 204 | `cap_204` | `undefined` | Jarvis System | get_execution_audit_log | — | test/isolated-runner-and-logger.test.mjs |
| 205 | `cap_205` | `undefined` | Jarvis System | get_runtime_diagnostics | — | test/bridge-network.test.mjs |
| 206 | `cap_206` | `undefined` | Jarvis System | get_system_status | get_system_status | test/legacy-core-integration.test.mjs |
| 207 | `cap_207` | `undefined` | Jarvis System | — | — | test/bridge-network.test.mjs |
| 208 | `cap_208` | `undefined` | Jarvis Developer | run_sandbox_quality_gate | — | test/isolated-runner-and-logger.test.mjs |
| 209 | `cap_209` | `undefined` | Jarvis System | — | — | — |
| 210 | `cap_210` | `undefined` | Jarvis System | — | — | — |
| 211 | `cap_211` | `undefined` | Jarvis System | network_diagnostic | — | test/practical-tools.test.mjs |
| 212 | `cap_212` | `undefined` | Jarvis Developer | — | — | — |
| 213 | `cap_213` | `undefined` | Jarvis System | — | — | — |
| 214 | `cap_214` | `undefined` | Jarvis System | — | — | — |
| 215 | `cap_215` | `undefined` | Jarvis System | — | — | — |
| 216 | `cap_216` | `undefined` | Jarvis System | — | — | — |
| 217 | `cap_217` | `undefined` | Jarvis Developer | — | — | — |
| 218 | `cap_218` | `undefined` | Jarvis System | — | — | — |
| 219 | `cap_219` | `undefined` | Jarvis Developer | — | — | — |
| 220 | `cap_220` | `undefined` | Jarvis Developer | — | — | test/policy.test.mjs |
| 221 | `cap_221` | `undefined` | Jarvis System | get_system_resources, get_system_status | get_system_status | test/hardware-optimizer.test.mjs, test/assistant-tools.test.mjs |
| 222 | `cap_222` | `undefined` | Jarvis System | get_system_resources | — | test/hardware-optimizer.test.mjs |
| 223 | `cap_223` | `undefined` | Jarvis System | get_system_resources, get_local_ai_runtime | — | test/hardware-optimizer.test.mjs |
| 224 | `cap_224` | `undefined` | Jarvis System | get_local_ai_runtime | — | test/hardware-optimizer.test.mjs |
| 225 | `cap_225` | `undefined` | Jarvis System | get_local_ai_runtime | — | test/gemma4-integration.test.mjs |
| 226 | `cap_226` | `undefined` | Jarvis System | — | — | test/hardware-optimizer.test.mjs |
| 227 | `cap_227` | `undefined` | Jarvis System | get_runtime_diagnostics | — | test/hardware-optimizer.test.mjs |
| 228 | `cap_228` | `undefined` | Jarvis System | — | — | test/hardware-optimizer.test.mjs |
| 229 | `cap_229` | `undefined` | Jarvis System | — | — | test/hardware-optimizer.test.mjs |
| 230 | `cap_230` | `undefined` | Jarvis System | list_scheduled_tasks | — | test/proactive-scheduler.test.mjs, test/evolution-runtime-and-static-audit.test.mjs |
| 231 | `cap_231` | `undefined` | Jarvis System | — | — | test/hardware-optimizer.test.mjs |
| 232 | `cap_232` | `undefined` | Jarvis System | get_runtime_diagnostics | — | test/hardware-optimizer.test.mjs |
| 233 | `cap_233` | `undefined` | Jarvis System | — | — | — |
| 234 | `cap_234` | `undefined` | Jarvis System | — | — | — |
| 235 | `cap_235` | `undefined` | Jarvis System | get_system_resources | — | test/assistant-tools.test.mjs |
| 236 | `cap_236` | `undefined` | Jarvis System | — | — | — |
| 237 | `cap_237` | `undefined` | Jarvis System | — | — | — |
| 238 | `cap_238` | `undefined` | Jarvis System | — | — | — |
| 239 | `cap_239` | `undefined` | Jarvis System | — | — | — |
| 240 | `cap_240` | `undefined` | Jarvis System | — | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 241 | `cap_241` | `undefined` | Jarvis Planner | manage_tasks | — | test/practical-tools.test.mjs |
| 242 | `cap_242` | `undefined` | Jarvis Planner | execute_plan, get_plan_status, approve_plan, cancel_plan | execute_plan, get_plan_status, approve_plan, cancel_plan | test/legacy-core-integration.test.mjs |
| 243 | `cap_243` | `undefined` | Jarvis Planner | get_activity_report | — | test/practical-tools.test.mjs |
| 244 | `cap_244` | `undefined` | Jarvis Developer | dispatch_skill_utterance | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 245 | `cap_245` | `undefined` | Jarvis Planner | list_scheduled_tasks, toggle_scheduled_task | — | test/legacy-core-integration.test.mjs |
| 246 | `cap_246` | `undefined` | Jarvis Planner | — | — | — |
| 247 | `cap_247` | `undefined` | Jarvis Planner | — | — | — |
| 248 | `cap_248` | `undefined` | Jarvis Planner | — | — | — |
| 249 | `cap_249` | `undefined` | Jarvis Memory | export_report | — | test/practical-tools.test.mjs |
| 250 | `cap_250` | `undefined` | Jarvis Planner | — | — | — |
| 251 | `cap_251` | `undefined` | Jarvis Planner | — | — | — |
| 252 | `cap_252` | `undefined` | Jarvis Planner | — | — | — |
| 253 | `cap_253` | `undefined` | Jarvis Planner | — | — | — |
| 254 | `cap_254` | `undefined` | Jarvis Planner | — | — | — |
| 255 | `cap_255` | `undefined` | Jarvis Analyst | — | — | test/integrations-foundation.test.mjs |
| 256 | `cap_256` | `undefined` | Jarvis Analyst | — | — | test/integrations-foundation.test.mjs |
| 257 | `cap_257` | `undefined` | Jarvis Planner | — | — | — |
| 258 | `cap_258` | `undefined` | Jarvis Planner | — | — | — |
| 259 | `cap_259` | `undefined` | Jarvis Planner | — | — | — |
| 260 | `cap_260` | `undefined` | Jarvis Analyst | — | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 261 | `cap_261` | `undefined` | Jarvis General | analyze_text | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 262 | `cap_262` | `undefined` | Jarvis System | list_automations | — | test/evolution-runtime-and-static-audit.test.mjs |
| 263 | `cap_263` | `undefined` | Jarvis General | — | — | test/agent-multi-provider.test.mjs |
| 264 | `cap_264` | `undefined` | Jarvis General | — | — | test/integrations-foundation.test.mjs |
| 265 | `cap_265` | `undefined` | Jarvis General | — | — | — |
| 266 | `cap_266` | `undefined` | Jarvis General | — | — | — |
| 267 | `cap_267` | `undefined` | Jarvis Memory | — | — | — |
| 268 | `cap_268` | `undefined` | Jarvis Memory | — | — | — |
| 269 | `cap_269` | `undefined` | Jarvis System | — | — | — |
| 270 | `cap_270` | `undefined` | Jarvis General | — | — | — |
| 271 | `cap_271` | `undefined` | Jarvis General | — | — | — |
| 272 | `cap_272` | `undefined` | Jarvis General | — | — | — |
| 273 | `cap_273` | `undefined` | Jarvis Analyst | probe_url | probe_url | — |
| 274 | `cap_274` | `undefined` | Jarvis Memory | — | — | — |
| 275 | `cap_275` | `undefined` | Jarvis Planner | — | — | — |
| 276 | `cap_276` | `undefined` | Jarvis System | — | — | — |
| 277 | `cap_277` | `undefined` | Jarvis Planner | — | — | — |
| 278 | `cap_278` | `undefined` | Jarvis Planner | — | — | — |
| 279 | `cap_279` | `undefined` | Jarvis Home | — | — | — |
| 280 | `cap_280` | `undefined` | Jarvis General | — | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 281 | `cap_281` | `undefined` | Jarvis General | display, blade | display, blade | — |
| 282 | `cap_282` | `undefined` | Jarvis General | display, blade | display, blade | test/agent-multi-provider.test.mjs |
| 283 | `cap_283` | `undefined` | Jarvis General | — | — | — |
| 284 | `cap_284` | `undefined` | Jarvis General | — | — | — |
| 285 | `cap_285` | `undefined` | Jarvis General | — | — | — |
| 286 | `cap_286` | `undefined` | Jarvis System | — | — | test/renderer-security.test.mjs |
| 287 | `cap_287` | `undefined` | Jarvis System | — | — | test/net.test.mjs |
| 288 | `cap_288` | `undefined` | Jarvis System | — | — | — |
| 289 | `cap_289` | `undefined` | Jarvis System | — | — | — |
| 290 | `cap_290` | `undefined` | Jarvis Analyst | — | — | — |
| 291 | `cap_291` | `undefined` | Jarvis General | — | — | — |
| 292 | `cap_292` | `undefined` | Jarvis General | — | — | — |
| 293 | `cap_293` | `undefined` | Jarvis Analyst | blade | blade | — |
| 294 | `cap_294` | `undefined` | Jarvis System | — | — | — |
| 295 | `cap_295` | `undefined` | Jarvis General | — | — | — |
| 296 | `cap_296` | `undefined` | Jarvis Developer | — | — | — |
| 297 | `cap_297` | `undefined` | Jarvis Developer | — | — | — |
| 298 | `cap_298` | `undefined` | Jarvis Developer | — | — | — |
| 299 | `cap_299` | `undefined` | Jarvis General | — | — | — |
| 300 | `cap_300` | `undefined` | Jarvis System | — | — | test/policy.test.mjs |
| 301 | `cap_301` | `undefined` | Jarvis Planner | run_autonomous_goal | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 302 | `cap_302` | `undefined` | Jarvis Planner | run_autonomous_goal | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 303 | `cap_303` | `undefined` | Jarvis Planner | resume_autonomous_task, list_autonomous_tasks, get_autonomous_task_status | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 304 | `cap_304` | `undefined` | Jarvis Planner | run_autonomous_goal | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 305 | `cap_305` | `undefined` | Jarvis Planner | cancel_autonomous_task | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 306 | `cap_306` | `undefined` | Jarvis Planner | list_scheduled_tasks, toggle_scheduled_task | — | test/proactive-scheduler.test.mjs |
| 307 | `cap_307` | `undefined` | Jarvis Planner | create_automation, list_automations, cancel_automation | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 308 | `cap_308` | `undefined` | Jarvis Planner | create_automation, get_automation_history | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 309 | `cap_309` | `undefined` | Jarvis Planner | create_automation | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 310 | `cap_310` | `undefined` | Jarvis Planner | run_computer_health_diagnostic | — | test/capability-registry-cycle3.test.mjs |
| 311 | `cap_311` | `undefined` | Jarvis Analyst | diagnose_all_capability_modules | — | test/capability-registry-cycle3.test.mjs |
| 312 | `cap_312` | `undefined` | Jarvis Planner | list_modular_skills, dispatch_skill_utterance | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 313 | `cap_313` | `undefined` | Jarvis Home | discover_local_devices | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 314 | `cap_314` | `undefined` | Jarvis Planner | — | — | — |
| 315 | `cap_315` | `undefined` | Jarvis Planner | — | — | — |
| 316 | `cap_316` | `undefined` | Jarvis Planner | — | — | — |
| 317 | `cap_317` | `undefined` | Jarvis Planner | — | — | — |
| 318 | `cap_318` | `undefined` | Jarvis Planner | — | — | test/legacy-core-integration.test.mjs |
| 319 | `cap_319` | `undefined` | Jarvis System | — | — | test/voice-worker.test.mjs |
| 320 | `cap_320` | `undefined` | Jarvis Planner | — | — | test/software-team-pipeline.test.mjs |
| 321 | `cap_321` | `undefined` | Jarvis General | — | — | test/specialized-agents.test.mjs |
| 322 | `cap_322` | `undefined` | Jarvis General | — | — | test/specialized-agents.test.mjs |
| 323 | `cap_323` | `undefined` | Jarvis Developer | inspect_project_architecture | — | test/specialized-agents.test.mjs |
| 324 | `cap_324` | `undefined` | Jarvis Analyst | basic_calculator, financial_calculator | — | test/specialized-agents.test.mjs |
| 325 | `cap_325` | `undefined` | Jarvis Memory | search_memory, get_adaptive_learning_summary | search_memory | test/specialized-agents.test.mjs |
| 326 | `cap_326` | `undefined` | Jarvis System | get_system_resources, list_windows_processes | — | test/specialized-agents.test.mjs |
| 327 | `cap_327` | `undefined` | Jarvis Home | home_assistant_status, discover_local_devices | home_assistant_status | test/specialized-agents.test.mjs |
| 328 | `cap_328` | `undefined` | Jarvis Planner | run_autonomous_goal, list_automations | — | test/specialized-agents.test.mjs |
| 329 | `cap_329` | `undefined` | Jarvis Planner | — | — | test/collaboration-routing.test.mjs |
| 330 | `cap_330` | `undefined` | Jarvis General | — | — | test/gemma4-integration.test.mjs |
| 331 | `cap_331` | `undefined` | Jarvis Analyst | — | — | test/collaboration-routing.test.mjs |
| 332 | `cap_332` | `undefined` | Jarvis Planner | develop_software_feature | — | test/software-team-pipeline.test.mjs |
| 333 | `cap_333` | `undefined` | Jarvis Analyst | get_execution_audit_log | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 334 | `cap_334` | `undefined` | Jarvis Analyst | — | — | — |
| 335 | `cap_335` | `undefined` | Jarvis Planner | — | — | — |
| 336 | `cap_336` | `undefined` | Jarvis System | — | — | — |
| 337 | `cap_337` | `undefined` | Jarvis Planner | — | — | — |
| 338 | `cap_338` | `undefined` | Jarvis Developer | — | — | — |
| 339 | `cap_339` | `undefined` | Jarvis Developer | — | — | — |
| 340 | `cap_340` | `undefined` | Jarvis System | — | — | test/policy.test.mjs |
| 341 | `cap_341` | `undefined` | Jarvis System | get_execution_audit_log | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 342 | `cap_342` | `undefined` | Jarvis System | — | — | test/bridge-network.test.mjs |
| 343 | `cap_343` | `undefined` | Jarvis System | — | — | test/credentials.test.mjs, test/renderer-security.test.mjs |
| 344 | `cap_344` | `undefined` | Jarvis System | — | — | test/agent-multi-provider.test.mjs |
| 345 | `cap_345` | `undefined` | Jarvis System | get_execution_audit_log | — | test/isolated-runner-and-logger.test.mjs |
| 346 | `cap_346` | `undefined` | Jarvis System | get_execution_audit_log, get_audit_summary | get_audit_summary | test/autonomy-learning-alexa-cycle2.test.mjs, test/legacy-core-integration.test.mjs |
| 347 | `cap_347` | `undefined` | Jarvis System | — | — | test/legacy-core-integration.test.mjs |
| 348 | `cap_348` | `undefined` | Jarvis Analyst | — | — | scripts/run-promptfoo-eval.mjs |
| 349 | `cap_349` | `undefined` | Jarvis System | — | — | test/self-coding-sandbox.test.mjs |
| 350 | `cap_350` | `undefined` | Jarvis System | — | — | test/renderer-security.test.mjs |
| 351 | `cap_351` | `undefined` | Jarvis Memory | — | — | test/legacy-core-integration.test.mjs |
| 352 | `cap_352` | `undefined` | Jarvis System | list_modular_skills | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 353 | `cap_353` | `undefined` | Jarvis System | — | — | — |
| 354 | `cap_354` | `undefined` | Jarvis System | — | — | — |
| 355 | `cap_355` | `undefined` | Jarvis Developer | — | — | test/evolution-runtime-and-static-audit.test.mjs |
| 356 | `cap_356` | `undefined` | Jarvis System | — | — | — |
| 357 | `cap_357` | `undefined` | Jarvis System | — | — | — |
| 358 | `cap_358` | `undefined` | Jarvis System | — | — | — |
| 359 | `cap_359` | `undefined` | Jarvis System | — | — | — |
| 360 | `cap_360` | `undefined` | Jarvis System | — | — | test/policy.test.mjs |
| 361 | `cap_361` | `undefined` | Jarvis Planner | manage_tasks | — | test/practical-tools.test.mjs |
| 362 | `cap_362` | `undefined` | Jarvis Planner | create_automation | — | test/autonomy-learning-alexa-cycle2.test.mjs |
| 363 | `cap_363` | `undefined` | Jarvis Analyst | convert_units | — | test/assistant-tools.test.mjs |
| 364 | `cap_364` | `undefined` | Jarvis Analyst | financial_calculator | — | test/agent-multi-provider.test.mjs |
| 365 | `cap_365` | `undefined` | Jarvis General | calculate_date_difference | — | test/assistant-tools.test.mjs |
| 366 | `cap_366` | `undefined` | Jarvis Planner | manage_tasks | — | test/practical-tools.test.mjs |
| 367 | `cap_367` | `undefined` | Jarvis Planner | — | — | — |
| 368 | `cap_368` | `undefined` | Jarvis Planner | — | — | — |
| 369 | `cap_369` | `undefined` | Jarvis General | — | — | — |
| 370 | `cap_370` | `undefined` | Jarvis Home | — | — | — |
| 371 | `cap_371` | `undefined` | Jarvis Home | — | — | — |
| 372 | `cap_372` | `undefined` | Jarvis Planner | — | — | — |
| 373 | `cap_373` | `undefined` | Jarvis Memory | — | — | — |
| 374 | `cap_374` | `undefined` | Jarvis Memory | — | — | — |
| 375 | `cap_375` | `undefined` | Jarvis Planner | — | — | — |
| 376 | `cap_376` | `undefined` | Jarvis Memory | — | — | — |
| 377 | `cap_377` | `undefined` | Jarvis General | — | — | — |
| 378 | `cap_378` | `undefined` | Jarvis Memory | — | — | — |
| 379 | `cap_379` | `undefined` | Jarvis System | — | — | — |
| 380 | `cap_380` | `undefined` | Jarvis General | — | — | — |
| 381 | `cap_381` | `undefined` | Jarvis System | query_capability_catalog, diagnose_all_capability_modules | — | test/capability-registry-cycle3.test.mjs |
| 382 | `cap_382` | `undefined` | Jarvis System | discover_capabilities_for_intent | — | test/capability-registry-cycle3.test.mjs |
| 383 | `cap_383` | `undefined` | Jarvis System | list_available_capabilities | — | test/capability-tools.test.mjs |
| 384 | `cap_384` | `undefined` | Jarvis System | get_runtime_diagnostics | — | test/capability-tools.test.mjs |
| 385 | `cap_385` | `undefined` | Jarvis System | get_integrations_status | get_integrations_status | test/integrations-foundation.test.mjs |
| 386 | `cap_386` | `undefined` | Jarvis Developer | list_active_plugins, unload_plugin | — | test/dynamic-plugins.test.mjs |
| 387 | `cap_387` | `undefined` | Jarvis Developer | list_evolution_sandboxes, inspect_sandbox_proposal | — | test/evolution-runtime-and-static-audit.test.mjs |
| 388 | `cap_388` | `undefined` | Jarvis System | — | — | test/capability-registry-cycle3.test.mjs |
| 389 | `cap_389` | `undefined` | Jarvis System | — | — | — |
| 390 | `cap_390` | `undefined` | Jarvis Developer | — | — | test/capability-registry-cycle3.test.mjs |
| 391 | `cap_391` | `undefined` | Jarvis Analyst | — | — | test/capability-simulations-1000.test.mjs |
| 392 | `cap_392` | `undefined` | Jarvis System | get_runtime_diagnostics | — | test/evolution-runtime-and-static-audit.test.mjs |
| 393 | `cap_393` | `undefined` | Jarvis System | — | — | test/agent-multi-provider.test.mjs |
| 394 | `cap_394` | `undefined` | Jarvis System | — | — | — |
| 395 | `cap_395` | `undefined` | Jarvis System | — | — | — |
| 396 | `cap_396` | `undefined` | Jarvis General | — | — | — |
| 397 | `cap_397` | `undefined` | Jarvis Developer | — | — | — |
| 398 | `cap_398` | `undefined` | Jarvis Developer | — | — | — |
| 399 | `cap_399` | `undefined` | Jarvis System | — | — | — |
| 400 | `cap_400` | `undefined` | Jarvis System | — | — | test/self-coding-sandbox.test.mjs |
