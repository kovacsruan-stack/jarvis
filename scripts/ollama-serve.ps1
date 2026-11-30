$ErrorActionPreference = 'Stop'

# Ollama uses the existing dedicated model directory; JARVIS owns only this launcher.
$env:OLLAMA_MODELS = 'D:\AI-Models\ollama\models'
$env:OLLAMA_NO_CLOUD = '1'
$env:OLLAMA_HOST = '127.0.0.1:11434'

$ollama = 'C:\Users\Ruan\AppData\Local\Programs\Ollama\ollama.exe'
if (-not (Test-Path $ollama)) {
    throw 'Ollama executable not found.'
}

& $ollama serve
