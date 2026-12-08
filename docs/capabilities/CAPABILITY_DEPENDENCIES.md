# JARVIS 4.0 — Mapa de Dependências das 400 Capacidades

Gerado em `2026-12-01T13:01:35.959Z`.

## Dependências Declaradas

| Dependência | Capacidades Dependentes | Ausente no Ambiente Atual (qtd) |
|---|---:|---:|
| `home_assistant_token` | 34 | 0 |
| `sqlite_core` | 28 | 28 |
| `windows_os` | 17 | 0 |
| `sandbox_manager` | 16 | 0 |
| `automation_engine` | 16 | 0 |
| `bridge_http` | 13 | 0 |
| `hardware_manager` | 10 | 0 |
| `voice_worker` | 9 | 9 |
| `policy_layer` | 9 | 0 |
| `ollama_local` | 8 | 8 |
| `cognitive_layer` | 8 | 0 |
| `renderer_ui` | 7 | 7 |
| `autonomy_engine` | 7 | 0 |
| `capability_registry` | 7 | 0 |
| `learning_engine` | 6 | 0 |
| `pywinauto_enabled` | 6 | 6 |
| `runtime_services` | 6 | 0 |
| `skills_engine` | 5 | 0 |
| `git_repo` | 4 | 0 |
| `electron_runtime` | 4 | 4 |
| `provider_router` | 3 | 0 |
| `audio_focus` | 3 | 0 |
| `energy_meter` | 3 | 3 |
| `webcam` | 3 | 3 |
| `agent_runner` | 2 | 0 |
| `faster_whisper_model` | 2 | 2 |
| `fs_scanner` | 2 | 2 |
| `pdf_parser` | 2 | 2 |
| `home_assistant_api` | 2 | 0 |
| `device_registry` | 2 | 0 |
| `zigbee_coordinator` | 2 | 2 |
| `presence_sensors` | 2 | 2 |
| `ip_cameras` | 2 | 2 |
| `search_mcp` | 2 | 2 |
| `http_outbound` | 2 | 2 |
| `docker_sandbox_optin` | 2 | 2 |
| `node_runtime` | 2 | 0 |
| `imap_credentials` | 2 | 2 |
| `sympy_or_cas` | 1 | 1 |
| `numeric_sim_engine` | 1 | 1 |
| `mem0_local` | 1 | 1 |
| `graph_store` | 1 | 1 |
| `crypto_vault` | 1 | 1 |
| `dialog_state` | 1 | 0 |
| `browser_audio` | 1 | 1 |
| `physical_microphone` | 1 | 1 |
| `speaker_embeddings` | 1 | 1 |
| `aec_dsp` | 1 | 1 |
| `translation_pipeline` | 1 | 1 |
| `windows_audio_api` | 1 | 1 |
| `wmi_monitor` | 1 | 1 |
| `desktop_capture` | 1 | 1 |
| `archive_tool` | 1 | 1 |
| `sheet_parser` | 1 | 1 |
| `fs_watcher` | 1 | 1 |
| `fs_batch` | 1 | 1 |
| `crypto_hash` | 1 | 1 |
| `fs_sync` | 1 | 1 |
| `zwave_hub` | 1 | 1 |
| `matter_server` | 1 | 1 |
| `mqtt_broker` | 1 | 1 |
| `esphome_nodes` | 1 | 1 |
| `shelly_devices` | 1 | 1 |
| `tuya_local_keys` | 1 | 1 |
| `location_tracker` | 1 | 1 |
| `irrigation_valves` | 1 | 1 |
| `vision_gpu` | 1 | 1 |
| `safety_sensors` | 1 | 1 |
| `ups_daemon` | 1 | 1 |
| `smart_lock_api` | 1 | 1 |
| `acoustic_classifier` | 1 | 1 |
| `doorbell_entity` | 1 | 1 |
| `temp_sensors` | 1 | 1 |
| `nvr_local` | 1 | 1 |
| `chrome_extension` | 1 | 1 |
| `browser_use` | 1 | 1 |
| `rss_parser` | 1 | 1 |
| `zim_archive` | 1 | 1 |
| `transcript_fetcher` | 1 | 1 |
| `holiday_data` | 1 | 1 |
| `devdocs_index` | 1 | 1 |
| `letta_cli` | 1 | 1 |
| `ast_parser` | 1 | 1 |
| `python_runtime` | 1 | 1 |
| `docker_daemon` | 1 | 1 |
| `tls_endpoints` | 1 | 1 |
| `wsl_runtime` | 1 | 1 |
| `wmi_thermal` | 1 | 1 |
| `smartctl` | 1 | 1 |
| `ics_parser` | 1 | 1 |
| `actual_budget` | 1 | 1 |
| `firefly_iii` | 1 | 1 |
| `composio_oauth` | 1 | 1 |
| `smtp_credentials` | 1 | 1 |
| `local_webhook_allowlist` | 1 | 1 |
| `ocr_engine` | 1 | 1 |
| `vlm_model` | 1 | 1 |
| `qr_decoder` | 1 | 1 |
| `image_diff` | 1 | 1 |
| `browser_diagnostic` | 1 | 1 |
| `n8n_instance` | 1 | 1 |
| `windows_dpapi` | 1 | 1 |
| `plugin_manager` | 1 | 1 |

## Diagnóstico Home Assistant & Protocolos IoT Futuros

- **Configurado:** Sim (`CONNECTED`)
- **Domínios Home Assistant suportados no adaptador:** 17 (light, switch, plug, fan, climate, sensor, binary_sensor, cover, lock, alarm_control_panel, media_player, camera, scene, automation, script, vacuum, notify)
- **Protocolos IoT extensíveis registrados:** 10

| Protocolo | Nome | Configurado | Status |
|---|---|---|---|
| `zigbee` | Zigbee (ZHA / Zigbee2MQTT) | Não | PLANNED_EXTENSIBLE |
| `zwave` | Z-Wave JS | Não | PLANNED_EXTENSIBLE |
| `matter` | Matter / Thread | Não | PLANNED_EXTENSIBLE |
| `mqtt` | MQTT Broker Local | Não | PLANNED_EXTENSIBLE |
| `esphome` | ESPHome Local API | Não | PLANNED_EXTENSIBLE |
| `shelly` | Shelly Local RPC | Não | PLANNED_EXTENSIBLE |
| `tuya` | Tuya Local / LocalTuya | Não | PLANNED_EXTENSIBLE |
| `ip_cameras` | Câmeras IP (RTSP / ONVIF) | Não | PLANNED_EXTENSIBLE |
| `presence_sensors` | Sensores de Presença (mmWave / BLE) | Não | PLANNED_EXTENSIBLE |
| `energy_meters` | Medidores de Energia (CT / Smart Plug) | Não | PLANNED_EXTENSIBLE |
