"""Submódulo de Skills e Habilidades do JARVIS 2.0."""
from jarvis.skills.contracts import (
    Skill,
    SkillExecutionContext,
    SkillResult,
)
from jarvis.skills.dispatcher import SkillDispatcher
from jarvis.skills.implementations import (
    OpenAppSkill,
    QueryMemorySkill,
    SaveMemorySkill,
    SearchFileSkill,
    SystemInfoSkill,
)
from jarvis.skills.registry import (
    DuplicateSkillError,
    SkillNotFoundError,
    SkillRegistry,
)

__all__ = [
    "Skill",
    "SkillExecutionContext",
    "SkillResult",
    "SkillRegistry",
    "SkillDispatcher",
    "DuplicateSkillError",
    "SkillNotFoundError",
    "SystemInfoSkill",
    "OpenAppSkill",
    "QueryMemorySkill",
    "SaveMemorySkill",
    "SearchFileSkill",
]
