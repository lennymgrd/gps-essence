# ⛽ GPS Essence

Trouve les stations-service **les moins chères sur ton trajet**, et pas seulement autour de toi.

👉 **https://lennymgrd.github.io/gps-essence/**

## Fonctionnement

- Tu choisis ton carburant, un départ (ta position par défaut) et une arrivée.
- L'appli calcule l'itinéraire et garde les stations situées à moins de X km de la route.
- Elle les trie par **coût réel** : `prix × litres + détour × consommation × prix`.
  Une station 2 cts moins chère à 5 km de détour ne remonte donc pas en tête.
- Pour les meilleures stations, le **vrai détour** est recalculé en passant par la station (itinéraire IGN).
- Les **trajets favoris** (« Retour maison ») sont enregistrés dans le navigateur : un appui et c'est parti.
- Le bouton **Y aller** ouvre Google Maps avec la station en étape (ou Waze).
- Le site s'installe sur l'écran d'accueil comme une appli (PWA).

## Données & services (gratuits, sans clé)

| Besoin | Source |
|---|---|
| Prix | [Prix des carburants – flux instantané v2](https://data.economie.gouv.fr/explore/dataset/prix-des-carburants-en-france-flux-instantane-v2/) (data.economie.gouv.fr) |
| Adresses | Géocodage Géoplateforme IGN (`data.geopf.fr/geocodage`) |
| Itinéraires | Itinéraire Géoplateforme IGN (`data.geopf.fr/navigation/itineraire`) |
| Carte | Plan IGN v2 + [Leaflet](https://leafletjs.com/) |

Une **GitHub Action** (`.github/workflows/deploy.yml`) télécharge les prix toutes les 30 min,
les compacte en `public/data/stations.json` avec `scripts/fetch_prices.py`, puis déploie `public/` sur GitHub Pages.
Le site ne dépend donc pas de la disponibilité de l'API en direct.

> ℹ️ GitHub suspend les tâches planifiées d'un dépôt public après 60 jours sans commit.
> Si les prix ne se mettent plus à jour, relance le workflow depuis l'onglet *Actions*.

## Développement local

```bash
python3 scripts/fetch_prices.py          # génère public/data/stations.json
python3 -m http.server 8000 -d public    # puis http://localhost:8000
```

Aucune étape de build : HTML + CSS + JavaScript (modules ES).

```
public/
  index.html, style.css
  js/app.js    interface, favoris, tri, carte
  js/geo.js    stations proches du tracé (grille spatiale)
  js/api.js    prix, géocodage, itinéraire
  sw.js, manifest.webmanifest, icônes
scripts/fetch_prices.py
```

## Limites connues

- Le flux officiel ne contient pas le nom ni l'enseigne des stations (seulement l'adresse).
- Certaines stations ne mettent pas leurs prix à jour : la date du prix est affichée, en orange au-delà de 3 jours.
- Les horaires d'ouverture ne sont pas encore pris en compte (seul le badge 24/24 est affiché).
