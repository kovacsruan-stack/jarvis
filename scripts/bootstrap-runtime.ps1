<#
.SYNOPSIS
    Provisiona e valida o runtime Python consolidado para o JARVIS Desktop.
.DESCRIPTION
    Configura o ambiente virtual isolado em core/python/.runtime/python,
    instalando os requisitos do núcleo e do pipeline de voz local.
#>

param(
    [switch]$ForceReinstall = $false
)

$ErrorActionPreference = "Stop"

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$RuntimeDir = Join-Path $ProjectRoot "core\python\.runtime"
$VenvDir = Join-Path $RuntimeDir "python"
$PythonExe = Join-Path $VenvDir "python.exe"
if (-not (Test-Path $PythonExe)) {
    $PythonExe = Join-Path $VenvDir "Scripts\python.exe"
}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "   JARVIS Desktop — Provisionamento de Runtime Python     " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "Raiz do projeto: $ProjectRoot"
Write-Host "Diretório do runtime: $RuntimeDir"

if (-not (Test-Path $RuntimeDir)) {
    New-Item -ItemType Directory -Path $RuntimeDir -Force | Out-Null
}

# 1. Verifica ou cria o virtualenv
if ((Test-Path $PythonExe) -and (-not $ForceReinstall)) {
    Write-Host "[OK] Runtime existente encontrado em: $PythonExe" -ForegroundColor Green
} else {
    Write-Host "[*] Criando ambiente virtual Python isolado..." -ForegroundColor Yellow
    
    # Procura Python no sistema
    $SystemPython = (Get-Command py.exe, python.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if (-not $SystemPython) {
        Write-Error "Python 3.11+ não foi encontrado no PATH do sistema. Instale o Python para provisionar o runtime."
        exit 1
    }

    Write-Host "Utilizando interpretador base: $SystemPython"
    & $SystemPython -m venv $VenvDir
    
    if (-not (Test-Path $PythonExe)) {
        $PythonExe = Join-Path $VenvDir "Scripts\python.exe"
    }
    
    if (-not (Test-Path $PythonExe)) {
        Write-Error "Falha ao criar o virtualenv em $VenvDir"
        exit 1
    }
    Write-Host "[OK] Ambiente virtual criado com sucesso." -ForegroundColor Green
}

# 2. Instalação dos requisitos
$CoreReq = Join-Path $ProjectRoot "core\python\requirements-core.txt"
$VoiceReq = Join-Path $ProjectRoot "core\python\requirements-voice.txt"

Write-Host "[*] Atualizando pip..." -ForegroundColor Yellow
& $PythonExe -m pip install --upgrade pip -q

if (Test-Path $CoreReq) {
    Write-Host "[*] Instalando dependências do núcleo (requirements-core.txt)..." -ForegroundColor Yellow
    & $PythonExe -m pip install -r $CoreReq --no-warn-script-location
}

if (Test-Path $VoiceReq) {
    Write-Host "[*] Instalando dependências de voz (requirements-voice.txt)..." -ForegroundColor Yellow
    & $PythonExe -m pip install -r $VoiceReq --no-warn-script-location
}

# 3. Teste de importação de bibliotecas críticas
Write-Host "[*] Validando integridade dos pacotes essenciais..." -ForegroundColor Yellow
$VerificationCode = @"
import sys
modules = ['sqlite3', 'sounddevice', 'vosk', 'faster_whisper', 'numpy']
missing = []
for m in modules:
    try:
        __import__(m)
    except ImportError as e:
        missing.append(f'{m} ({e})')

if missing:
    print('FALHA: Módulos ausentes:', ', '.join(missing))
    sys.exit(1)
else:
    print('SUCESSO: Todos os módulos essenciais carregados corretamente.')
"@

& $PythonExe -c $VerificationCode

if ($LASTEXITCODE -eq 0) {
    Write-Host "[OK] Runtime validado e pronto para operação autônoma!" -ForegroundColor Green
} else {
    Write-Warning "Alguns módulos de voz podem precisar de compilação C++ ou DLLs adicionais."
}

# 4. Verificação de modelos locais
$WhisperModel = Join-Path $ProjectRoot "models\faster-whisper-small"
$VoskModel = Join-Path $ProjectRoot "models\vosk-model-small-pt-0.3"

if (Test-Path $WhisperModel) {
    Write-Host "[OK] Modelo Faster-Whisper encontrado: $WhisperModel" -ForegroundColor Green
} else {
    Write-Host "[AVISO] Modelo Faster-Whisper não encontrado em $WhisperModel" -ForegroundColor Yellow
}

if (Test-Path $VoskModel) {
    Write-Host "[OK] Modelo Vosk encontrado: $VoskModel" -ForegroundColor Green
} else {
    Write-Host "[AVISO] Modelo Vosk não encontrado em $VoskModel" -ForegroundColor Yellow
}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "   Provisionamento concluído com sucesso!                 " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
