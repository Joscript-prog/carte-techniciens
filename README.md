# Qui appeler ? Carte des techniciens

Carte de France des techniciens et de leurs secteurs. On tape un département, une ville ou une adresse, et le site liste les techniciens qui couvrent ce secteur, **du plus proche au plus loin**, avec la distance par la route depuis leur domicile, leurs numéros et la consigne d'appel.

Le site est public (GitHub Pages), mais **la liste des techniciens n'est pas dans ce dépôt** : elle est stockée dans une base Supabase et n'est lisible qu'après connexion avec un compte autorisé.

## Première installation (une seule fois)

1. Ouvrez le site, cliquez sur **Première installation : créer le compte administrateur**.
2. Saisissez le code d'installation reçu, votre e-mail et un mot de passe.
3. Vous êtes connecté en administrateur. Le code ne fonctionne plus ensuite.

## Donner l'accès à quelqu'un

Onglet **Accès** (administrateurs) : e-mail, mot de passe provisoire, rôle.

- **Consultation** : voit la carte, les fiches et les numéros.
- **Administrateur** : peut aussi ajouter, modifier, supprimer, importer et gérer les accès.

Transmettez l'e-mail et le mot de passe provisoire à la personne ; elle le change avec **Mon mot de passe**. Mot de passe oublié : un administrateur en donne un nouveau depuis l'onglet Accès. Retirer l'accès supprime le compte.

## Ajouter ou modifier des techniciens

**Depuis Excel** (onglet **Import**) : choisissez le fichier, vérifiez la correspondance des colonnes (reconnues automatiquement, même dans un export brut sans en-têtes), puis **Importer**. Un technicien déjà présent (même code et même nom) est mis à jour au lieu d'être ajouté en double. Option « Remplacer toute la liste » disponible.

**À la main** : onglet **Techniciens** > **Ajouter**, ou **Modifier** / **Supprimer** sur une ligne.

Les changements sont enregistrés dans la base : **toute l'équipe les voit immédiatement**. *Exporter la liste en Excel* (onglet Techniciens) donne la liste complète au format du modèle.

### Colonnes du fichier Excel

| Colonne | Obligatoire | Exemple |
|---|---|---|
| Code | | IDF92-6699 |
| Nom | oui | DUPONT |
| Prénom | | Jean |
| Société | | Ma Société |
| Adresse | | 1 rue de la Paix |
| Code postal | | 92140 |
| Ville | | Clamart |
| Téléphone / Téléphone 2 | | 06 00 00 00 00 |
| E-mail | | |
| Départements | oui | 75;92;93 (séparés par des points-virgules, 2A/2B pour la Corse) |
| Consigne d'appel | | Peut donner des dates, sinon appeler son collègue |
| Type, Date | | |

Le fichier `modele-import-techniciens.xlsx` contient ces colonnes, prêtes à remplir.

## Comment les distances sont calculées

- **Domicile** : l'adresse est localisée avec le géocodage de la Géoplateforme IGN (ex-API Adresse). Sans rue, c'est le centre de la commune. La position est enregistrée dans la base, donc calculée une seule fois.
- **Sans adresse du tout** : le technicien part de la position d'un collègue de la même société (c'est indiqué sur sa fiche).
- **Trajet** : distance et durée en voiture via OSRM (données OpenStreetMap). Si OSRM ne répond pas, le service d'itinéraire IGN prend le relais ; en dernier recours, une estimation (vol d'oiseau x 1,3) est affichée avec la mention « estimation ».
- **Recherche par département** : distance jusqu'au centre du département. Tapez la ville ou l'adresse pour plus de précision.
- **Même société** : les collègues d'une même société s'affichent comme contacts de secours sur chaque fiche.

Lien direct vers une recherche : `…/#92` ou `…/#Narbonne`.

## Base de données (Supabase, projet « carte-techniciens »)

- `techniciens` : la liste. Lecture pour les membres, écriture pour les administrateurs (règles Row Level Security).
- `membres` : qui a accès et avec quel rôle. Modifiable uniquement via la fonction serveur `acces`.
- Fonction serveur `acces` : installation, création/suppression de comptes, mots de passe, rôles.
- La clé dans `js/config.js` est une clé *publishable* : elle peut être publique, la base ne renvoie rien sans compte autorisé.

Un projet Supabase gratuit est **mis en pause après 7 jours sans aucune utilisation**. Si la connexion ne marche plus après une longue pause, relancez le projet depuis le tableau de bord Supabase (bouton *Restore*).

Conseillé : dans Supabase, *Authentication > Sign In / Providers*, désactivez « Allow new users to sign up ». Les comptes sont créés depuis l'onglet Accès ; même si quelqu'un créait un compte par lui-même, il ne verrait rien sans être ajouté comme membre.

## Contenu du dossier

```
index.html                      page du site
css/style.css                   mise en forme
js/app.js                       logique (carte, recherche, distances, import, connexion)
js/config.js                    adresse et clé publique de la base Supabase
data/departements.js            contours des départements
lib/leaflet/                    bibliothèque de carte Leaflet 1.9.4
lib/supabase/                   client Supabase 2.120
modele-import-techniciens.xlsx  modèle Excel
```

## Crédits

Fond de carte et géocodage : IGN Géoplateforme. Itinéraires : OSRM et données © contributeurs OpenStreetMap. Contours des départements : [france-geojson](https://github.com/gregoiredavid/france-geojson) (données IGN/INSEE). Carte : [Leaflet](https://leafletjs.com). Base et comptes : [Supabase](https://supabase.com). Lecture Excel : SheetJS (chargé seulement à l'import).
