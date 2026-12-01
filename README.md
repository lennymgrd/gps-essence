# GPS Essence

Un site pour trouver la station la moins chère sur un trajet, et pas seulement autour de soi.

Adresse : https://lennymgrd.github.io/gps-essence/

## Ce que fait le site

On choisit sa voiture, un départ (sa position par défaut) et une arrivée. Le site calcule l'itinéraire et garde les stations à moins de 1 km de la route (réglable de 300 m à 5 km).

Les stations sont classées par prix du plein, détour compris : `prix × litres + km de détour × conso × prix`. Une station 2 centimes moins chère mais à 5 km de la route ne passe donc pas devant une station sur le trajet. Pour les six premières, le détour est recalculé avec un vrai itinéraire qui passe par la station, en km et en minutes.

Chaque voiture a son carburant, sa consommation moyenne et le nombre de litres mis à chaque plein. Pour une voiture essence, on coche ce qu'elle accepte (E10, SP95, SP98) et le site prend le moins cher des trois dans chaque station.

Les trajets fréquents (« Retour maison ») s'enregistrent et se relancent en un appui. Le bouton « Y aller » ouvre Google Maps avec la station en étape. Il y a aussi un lien Waze.

Il n'y a pas de compte : les voitures et les trajets sont stockés dans le navigateur (localStorage). Il faut donc les ressaisir sur un autre appareil.

Le site s'installe sur l'écran d'accueil du téléphone comme une appli (PWA).

## D'où viennent les données

Les prix viennent du flux « Prix des carburants en France, flux instantané v2 » sur [data.economie.gouv.fr](https://data.economie.gouv.fr/explore/dataset/prix-des-carburants-en-france-flux-instantane-v2/), le même que prix-carburants.gouv.fr. La recherche d'adresses, les itinéraires et le fond de carte viennent de la Géoplateforme de l'IGN (`data.geopf.fr`). Tout est gratuit et sans clé d'API. La carte utilise [Leaflet](https://leafletjs.com/).

Une GitHub Action (`.github/workflows/deploy.yml`) tourne toutes les 30 minutes. Elle télécharge les prix, les réduit à environ 1,8 Mo (520 Ko compressés) avec `scripts/fetch_prices.py`, puis publie le dossier `public/` sur GitHub Pages. Si l'API de l'État tombe, le site continue de servir les derniers prix récupérés.

GitHub coupe les tâches planifiées d'un dépôt public après 60 jours sans commit. Si les prix ne bougent plus, il faut relancer le workflow « Prix & déploiement » depuis l'onglet Actions.

## Lancer le site en local

```bash
python3 scripts/fetch_prices.py          # crée public/data/stations.json
python3 -m http.server 8000 -d public    # puis http://localhost:8000
```

Pas de build : du HTML, du CSS et du JavaScript en modules.

```
public/
  index.html, style.css
  js/app.js    interface, voitures, trajets enregistrés, tri, carte
  js/geo.js    recherche des stations proches du tracé (grille spatiale)
  js/api.js    prix, adresses, itinéraires
  sw.js, manifest.webmanifest, icônes
scripts/fetch_prices.py
```

## Limites

Le flux de l'État ne donne ni le nom ni l'enseigne des stations, seulement l'adresse.

Certaines stations ne mettent pas leurs prix à jour. La date du prix est affichée, en orange au-delà de 3 jours, et les prix de plus de 30 jours sont ignorés.

Les horaires d'ouverture ne sont pas encore pris en compte. Seul le badge 24/24 est affiché.

Le temps perdu en détour est affiché mais ne compte pas dans le classement.
