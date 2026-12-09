# J.A.R.V.I.S.

A voice assistant with a holographic web interface, wake-word detection, and a local Node.js bridge for tools and MCP services.

## Documented components

- React, Vite, Three.js, and GLSL interface.
- Voice capture and local voice activity detection.
- Configurable wake word.
- Local Node.js bridge communicating over WebSocket.
- Claude Agent SDK integration as described in the current README.
- Permission gate for tool execution.
- Speech/transcription fallbacks based on available environment capabilities.

## Requirements and setup

The main README documents Node.js 20+, Chrome or Edge, and prior Claude Code authentication for the current workflow.

```bash
npm install
npm run setup
npm start
```

See `package.json` and project documentation for separate interface and bridge startup options.

## Security

The local bridge may access tools and services configured on the host machine. Carefully review permissions, allowed MCP servers, local commands, and network origins. Credentials must remain in secure operating-system storage or environment variables; never expose them to the frontend, log them, or commit local configuration files.

## Status

Work in progress. Capabilities depend on external services, permissions, and tools installed in the environment. Do not expose the bridge to public networks without authentication, authorization, origin protection, and a threat review.

## AI-assisted development (Vibecoding)

This project is built using Vibecoding, an AI-assisted software development approach. AI tools support solution exploration, implementation, refactoring, documentation, and testing. Requirements, architecture decisions, code review, technical validation, and accountability for the result remain under human direction. AI assistance does not replace tests, security review, or functional validation.

## Languages

- [Português (Brasil)](README.pt-BR.md)
- [English](README.en.md)

## Documentation

Browse the [English documentation index](docs/README.en.md) or the [Portuguese index](docs/README.md) for architecture, agents, capabilities, integrations, tools, memory, hardware, research, and validation evidence.
