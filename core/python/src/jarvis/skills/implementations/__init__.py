"""Implementações padrão de Skills do JARVIS 2.0."""
from jarvis.skills.implementations.basic_skills import (
    OpenAppSkill,
    QueryMemorySkill,
    SaveMemorySkill,
    SearchFileSkill,
    SystemInfoSkill,
)

__all__ = [
    "SystemInfoSkill",
    "OpenAppSkill",
    "QueryMemorySkill",
    "SaveMemorySkill",
    "SearchFileSkill",
]
