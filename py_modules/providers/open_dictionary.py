import asyncio
from urllib.parse import quote

import requests


API_ROOT = "https://api.opendictionary.dev/api/v3"


def _request(resource: str, word: str) -> dict:
    try:
        response = requests.get(
            f"{API_ROOT}/{resource}/en/{quote(word, safe='')}",
            headers={"User-Agent": "Decky Language Tutor"},
            timeout=(2, 3),
        )
        response.raise_for_status()
        data = response.json()
    except (requests.RequestException, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _records(value):
    return (item for item in value if isinstance(item, dict)) if isinstance(value, list) else ()


def _unique_text(values, limit: int) -> list[str]:
    results = {}
    for value in values:
        if isinstance(value, str) and (text := value.strip()):
            results.setdefault(text.casefold(), text)
            if len(results) >= limit:
                break
    return list(results.values())


async def lookup_word(word: str, target_language: str) -> tuple[list[str], list[str]]:
    word = " ".join(word.replace("’", "'").casefold().split())
    if not word or len(word) > 100:
        return [], []

    entries, translations = await asyncio.gather(
        asyncio.to_thread(_request, "entries", word),
        asyncio.to_thread(_request, "translations", word),
    )
    pronunciations = _unique_text((
        pronunciation.get("ipa")
        for entry in _records(entries.get("entries"))
        for pronunciation in _records(entry.get("pronunciations"))
    ), 4)
    target = target_language.lower()
    # Wiktionary groups several Chinese varieties under zh. Keep Mandarin and the requested script.
    chinese = target in ("zh-cn", "zh-tw")
    language = "zh" if chinese else target
    other_script = "Traditional" if target == "zh-cn" else "Simplified"
    alternatives = _unique_text((
        record.get("translation") for record in _records(translations.get("translations"))
        if record.get("languageCode") == language
        and (not chinese or (record.get("language") == "Chinese Mandarin"
                            and other_script not in (record.get("tags") or [])))
    ), 12)
    return pronunciations, alternatives
