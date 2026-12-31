# Delphie — Tests blancs DELF B2

Application web 100 % statique (HTML/CSS/JS + JSON + MP3) pour s'entraîner au **DELF B2** en local ou sur un GitHub Pages privé/non indexé (`noindex, nofollow` + `robots.txt`).

## 1. Lancement en local

```powershell
cd C:\Users\David\_Delphie
python -m http.server 8080
```

Ouvrir ensuite `http://localhost:8080` dans le navigateur.

## 2. Génération des audios (Google Cloud TTS dédié à Delphie)

Le script `scripts/generate_audio.py` utilise **exclusivement** une clé API dédiée à Delphie (`DELPHIE_GOOGLE_TTS_API_KEY`), lue depuis :
1. La variable d'environnement `DELPHIE_GOOGLE_TTS_API_KEY`, ou
2. Un fichier local `.env` (`DELPHIE_GOOGLE_TTS_API_KEY=...`), ou
3. Un fichier local `tts_key.txt`.

Ces fichiers sont ignorés par `.gitignore` et ne sont jamais exposés côté navigateur.

```powershell
# Aperçu sans appeler l'API ni écrire de fichier
python scripts/generate_audio.py --dry-run

# Génération réelle des MP3 manquants dans audio/
python scripts/generate_audio.py
```

Les fichiers MP3 sont mis en cache par hash SHA-256 : un fichier déjà généré n'est jamais régénéré tant que le texte ou les locuteurs ne changent pas.
