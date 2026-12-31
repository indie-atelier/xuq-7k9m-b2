#!/usr/bin/env python3
"""
Génère les fichiers MP3 statiques pour Delphie via l'API Google Cloud TTS.

Utilise exclusivement une clé dédiée à Delphie (DELPHIE_GOOGLE_TTS_API_KEY
dans l'environnement, ou dans .env / tts_key.txt à la racine du projet).
Ne réutilise jamais les clés de Linguae ou Tiradia.

Usage :
  python scripts/generate_audio.py --dry-run
  python scripts/generate_audio.py
  python scripts/generate_audio.py --test data/test-01.json
"""

import argparse
import base64
import glob
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_TEST_FILE = os.path.join(ROOT_DIR, "data", "test-01.json")
AUDIO_DIR = os.path.join(ROOT_DIR, "audio")

BCP47 = "fr-FR"
VOICES = {
    "F": ["fr-FR-Chirp3-HD-Aoede", "fr-FR-Neural2-A"],
    "M": ["fr-FR-Chirp3-HD-Fenrir", "fr-FR-Neural2-B"],
}
MAX_TTS_BYTES = 4500


def read_delphie_tts_key() -> str:
    """Lit la clé API Google Cloud TTS dédiée à Delphie."""
    env_key = os.environ.get("DELPHIE_GOOGLE_TTS_API_KEY", "").strip()
    if env_key:
        return env_key

    dotenv_path = os.path.join(ROOT_DIR, ".env")
    if os.path.isfile(dotenv_path):
        with open(dotenv_path, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                if k.strip() == "DELPHIE_GOOGLE_TTS_API_KEY":
                    val = v.strip().strip('"').strip("'")
                    if val:
                        return val

    key_file = os.path.join(ROOT_DIR, "tts_key.txt")
    if os.path.isfile(key_file):
        with open(key_file, "r", encoding="utf-8") as f:
            val = f.read().strip()
            if val:
                return val

    return ""


def split_text_for_tts(text: str, max_bytes: int = MAX_TTS_BYTES) -> list[str]:
    """Découpe un texte long aux frontières de phrases pour respecter la limite API."""
    text = text.strip()
    if len(text.encode("utf-8")) <= max_bytes:
        return [text]

    sentences = re.split(r"(?<=[.!?])\s+", text)
    chunks: list[str] = []
    current = ""
    for sentence in sentences:
        candidate = f"{current} {sentence}".strip() if current else sentence
        if len(candidate.encode("utf-8")) <= max_bytes:
            current = candidate
        else:
            if current:
                chunks.append(current)
            if len(sentence.encode("utf-8")) <= max_bytes:
                current = sentence
            else:
                # Découpage de secours par mots si une phrase dépasse la limite
                words = sentence.split()
                part = ""
                for w in words:
                    cand_w = f"{part} {w}".strip() if part else w
                    if len(cand_w.encode("utf-8")) <= max_bytes:
                        part = cand_w
                    else:
                        if part:
                            chunks.append(part)
                        part = w
                current = part
    if current:
        chunks.append(current)
    return chunks


def strip_id3v2(mp3_bytes: bytes) -> bytes:
    """Supprime l'en-tête ID3v2 éventuel pour concaténer proprement plusieurs MP3."""
    if mp3_bytes[:3] == b"ID3" and len(mp3_bytes) >= 10:
        size_bytes = mp3_bytes[6:10]
        tag_size = (
            ((size_bytes[0] & 0x7F) << 21)
            | ((size_bytes[1] & 0x7F) << 14)
            | ((size_bytes[2] & 0x7F) << 7)
            | (size_bytes[3] & 0x7F)
        )
        offset = 10 + tag_size
        if offset < len(mp3_bytes):
            return mp3_bytes[offset:]
    return mp3_bytes


def doc_hash(segments: list[dict]) -> str:
    """Calcule un hash SHA-256 (16 car.) stable sur les locuteurs et textes du document."""
    payload = json.dumps(
        {
            "lang": BCP47,
            "segments": [
                {
                    "speaker": s.get("speaker", "F").strip().upper(),
                    "text": s.get("text", "").strip(),
                }
                for s in segments
            ],
        },
        ensure_ascii=False,
        sort_keys=True,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


def synthesize_chunk(api_key: str, voice_candidates: list[str], text: str) -> tuple[bytes, str]:
    """Appelle Google Cloud TTS pour synthétiser un segment en MP3."""
    last_err = None
    for voice_name in voice_candidates:
        payload = {
            "input": {"text": text},
            "voice": {"languageCode": BCP47, "name": voice_name},
            "audioConfig": {"audioEncoding": "MP3"},
        }
        req = urllib.request.Request(
            f"https://texttospeech.googleapis.com/v1/text:synthesize?key={api_key}",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
            return base64.b64decode(raw["audioContent"]), voice_name
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="replace")
            last_err = f"HTTP {e.code}: {body[:200]}"
        except Exception as e:
            last_err = str(e)
    raise RuntimeError(f"Échec TTS pour '{text[:40]}...': {last_err}")


def process_json_file(file_path: str, api_key: str, dry_run: bool) -> tuple[int, int, int, int]:
    """Traite un fichier examen (sections.co.documents) ou atelier CO (segments à la racine)."""
    with open(file_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    if "sections" in data and "co" in data["sections"]:
        targets = data["sections"]["co"].get("documents", [])
    elif data.get("skill") == "co" and data.get("segments"):
        targets = [data]
    else:
        return 0, 0, 0, 0

    docs_count = 0
    total_clips = 0
    total_chars = 0
    to_generate = 0
    json_updated = False

    for doc in targets:
        doc_id = doc.get("id", "co")
        segments = doc.get("segments", [])
        if not segments:
            continue

        docs_count += 1
        h = doc_hash(segments)
        rel_mp3 = f"audio/{doc_id}-{h}.mp3"
        abs_mp3 = os.path.join(ROOT_DIR, rel_mp3.replace("/", os.sep))

        doc_chars = sum(len(s.get("text", "").strip()) for s in segments)
        chunks_count = sum(
            len(split_text_for_tts(s.get("text", "").strip()))
            for s in segments
            if s.get("text", "").strip()
        )
        total_clips += chunks_count
        total_chars += doc_chars

        cached = os.path.isfile(abs_mp3)
        status = "EN CACHE" if cached else "À GÉNÉRER"
        print(f"[{status}] {doc_id} -> {rel_mp3} ({len(segments)} réplique(s), {chunks_count} segment(s) TTS, {doc_chars} car.)")

        if not cached:
            to_generate += 1
            if not dry_run:
                combined = bytearray()
                used_voices = set()
                for idx, seg in enumerate(segments):
                    txt = seg.get("text", "").strip()
                    if not txt:
                        continue
                    sp = seg.get("speaker", "F").strip().upper()
                    voice_candidates = VOICES["M"] if sp == "M" else VOICES["F"]
                    for sub_idx, chunk in enumerate(split_text_for_tts(txt)):
                        mp3_bytes, voice_used = synthesize_chunk(api_key, voice_candidates, chunk)
                        used_voices.add(voice_used)
                        if idx == 0 and sub_idx == 0:
                            combined.extend(mp3_bytes)
                        else:
                            combined.extend(strip_id3v2(mp3_bytes))
                        time.sleep(0.15)
                with open(abs_mp3, "wb") as out_f:
                    out_f.write(combined)
                print(f"  -> Écrit : {rel_mp3} ({len(combined)} octets, voix: {', '.join(sorted(used_voices))})")

        if not dry_run and doc.get("audioFile") != rel_mp3:
            doc["audioFile"] = rel_mp3
            json_updated = True

    if not dry_run and json_updated:
        with open(file_path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.write("\n")
        print(f"Mis à jour : {os.path.relpath(file_path, ROOT_DIR)}")

    return docs_count, total_clips, total_chars, to_generate


def main() -> None:
    parser = argparse.ArgumentParser(description="Générateur audio TTS statique pour Delphie")
    parser.add_argument("--test", default=DEFAULT_TEST_FILE, help="Chemin vers le fichier JSON du test")
    parser.add_argument("--all", action="store_true", help="Traite tous les tests (data/test-*.json) et ateliers CO (data/drills/*.json)")
    parser.add_argument("--dry-run", action="store_true", help="Affiche l'aperçu sans appeler l'API ni écrire de fichiers")
    args = parser.parse_args()

    if args.all:
        files = sorted(glob.glob(os.path.join(ROOT_DIR, "data", "test-*.json"))) + sorted(
            glob.glob(os.path.join(ROOT_DIR, "data", "drills", "*.json"))
        )
    else:
        test_path = os.path.abspath(args.test)
        if not os.path.isfile(test_path):
            print(f"Erreur : fichier introuvable : {test_path}", file=sys.stderr)
            sys.exit(1)
        files = [test_path]

    api_key = ""
    if not args.dry_run:
        api_key = read_delphie_tts_key()
        if not api_key:
            print(
                "Erreur : clé API introuvable. Définissez DELPHIE_GOOGLE_TTS_API_KEY "
                "(variable d'environnement, .env ou tts_key.txt).",
                file=sys.stderr,
            )
            sys.exit(1)
        os.makedirs(AUDIO_DIR, exist_ok=True)

    grand_docs = 0
    grand_clips = 0
    grand_chars = 0
    grand_gen = 0
    for fp in files:
        d, c, ch, g = process_json_file(fp, api_key, args.dry_run)
        grand_docs += d
        grand_clips += c
        grand_chars += ch
        grand_gen += g

    if args.dry_run:
        print(f"\nAperçu (--dry-run) : {grand_docs} document(s), {grand_clips} segment(s) TTS, {grand_chars} caractères au total, {grand_gen} fichier(s) à générer.")
    else:
        print(f"\nTerminé : {grand_gen} fichier(s) généré(s) sur {grand_docs} document(s), {grand_chars} caractères traités.")


if __name__ == "__main__":
    main()
