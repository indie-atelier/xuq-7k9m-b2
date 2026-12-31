# Procédure d'arrêt d'urgence — Google Cloud & Gemini

Guide valable pour tous les projets utilisant Google Cloud Voices (TTS) ou Google Gemini (`_Delphie`, `_Linguae`, `_Tiradia`, etc.).

---

## 1. Suspendre Google Cloud Text-to-Speech (`texttospeech.googleapis.com`)

1. **Désactiver l'API sur le projet** (réversible, bloque immédiatement tous les appels TTS) :
   - Ouvrir : `https://console.cloud.google.com/apis/api/texttospeech.googleapis.com/overview`
   - Vérifier le projet sélectionné en haut à gauche.
   - Cliquer sur **Désactiver l'API**.

2. **Ou supprimer / restreindre la clé API** :
   - Ouvrir : `https://console.cloud.google.com/apis/credentials`
   - Supprimer la clé concernée (ex. clé dédiée Delphie, Linguae ou Tiradia) ou la restreindre.

---

## 2. Suspendre Google Gemini (`generativelanguage.googleapis.com`)

1. **Désactiver l'API Gemini sur le projet Google Cloud** :
   - Ouvrir : `https://console.cloud.google.com/apis/api/generativelanguage.googleapis.com/overview`
   - Vérifier le projet sélectionné en haut à gauche.
   - Cliquer sur **Désactiver l'API**.

2. **Ou révoquer la clé dans Google AI Studio / Google Cloud** :
   - Google AI Studio : `https://aistudio.google.com/apikey`
   - Google Cloud Identifiants : `https://console.cloud.google.com/apis/credentials`

3. **Option plafond dur (coupure automatique)** :
   - `Gemini API` (`generativelanguage.googleapis.com`) est éligible aux **plafonds de dépenses** dans **Facturation → Budgets et plafonds** (1 projet + 1 service par plafond).

---

## 3. Couper toute facturation sur un projet (arrêt total)

- Ouvrir : `https://console.cloud.google.com/billing`
- Aller dans **Gestion des comptes** (ou **Mes projets**), puis **Dissocier la facturation** du projet concerné.
- Toutes les API payantes du projet s'arrêtent immédiatement.

---

## 4. Liens de surveillance utiles

- **Budgets et alertes** : `https://console.cloud.google.com/billing/budgets`
- **Quotas Text-to-Speech** : `https://console.cloud.google.com/apis/api/texttospeech.googleapis.com/quotas`
- **Quotas généraux** : `https://console.cloud.google.com/iam-admin/quotas/list`
