# Live-Chat

Un salon privé entre amis pour afficher du texte, des vidéos, des GIF et des sons sur les PC Windows connectés.

## Lancer un salon

1. Sur chaque PC Windows 64 bits, extraire le ZIP entier et ouvrir `Live-Chat.exe`. Le reste du dossier doit rester à côté du fichier exe.
2. Sur un PC, cliquer sur **Créer un salon**, puis sur **Copier l’invitation** quand le lien est prêt.
3. Envoyer l’invitation aux amis du groupe. Chacun la colle dans l’application et clique sur **Rejoindre**.
4. Chaque membre peut envoyer un texte, ajouter un fichier et régler la position, la largeur, la durée, la légende et le volume. Le compteur affiche les PC connectés.

Vous pouvez réduire l’application. Elle affiche les envois sur l’écran principal et laisse les clics à la fenêtre située dessous. **Couper le son** et **Mettre en pause** agissent sur votre PC.

Le PC qui crée le salon doit rester allumé et garder l’application ouverte. Le partage Internet se fait via un tunnel temporaire Cloudflare, sans ouvrir de port sur la box. Après fermeture du salon ou redémarrage du tunnel, recopier la nouvelle invitation. [Limites du tunnel Cloudflare](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

## Formats et lecture

| Média | Extensions |
|---|---|
| Vidéo | MP4 (H.264 recommandé), M4V, WebM |
| GIF | GIF |
| Son | MP3, WAV, OGG, OPUS, M4A |

Limite de 2 Go par fichier et de 45 secondes d’affichage par envoi. Les vidéos courtes tournent en boucle pendant la durée choisie. Les médias sont transférés sans réencodage et conservés temporairement sur le disque du PC hôte. L’affichage est mis en file après le transfert. La vitesse d’envoi dépend de la connexion. Pour un jeu en plein écran exclusif, employer son mode fenêtré sans bordure si la superposition n’apparaît pas.

## Envoyer depuis Discord

1. Créer une application et un bot dans le [portail Discord](https://discord.com/developers/applications). Activer **Message Content Intent** dans l’onglet **Bot** et ajouter le bot au serveur avec accès au salon texte dédié. [Configuration du bot Discord](https://docs.discord.com/developers/quick-start/getting-started) · [Message Content Intent](https://docs.discord.com/developers/events/gateway#message-content-intent)
2. Dans l’application du PC hôte, ouvrir **Discord et webhook**. Renseigner le jeton du bot et l’ID du salon. Avec l’ID d’un webhook Discord, seuls les messages publiés par ce webhook sont relayés. Avec le champ vide, les messages des membres et les publications de webhooks du salon sont relayés.
3. Publier un texte ou joindre un fichier au message dans ce salon. Pour publier via un webhook Discord, utiliser celui du salon dédié. Le bot récupère la première pièce jointe compatible dans la limite de taille imposée par Discord. Le texte du message devient la légende.

Pour régler un envoi Discord, ajouter une première ligne comme celle ci-dessous, puis écrire la légende sur la ligne suivante.

```text
!ecran 8 40 br below 60
Salut les potes !
```

Les paramètres sont la durée en secondes, la largeur en pourcentage, la position, le placement de la légende et le volume en pourcentage. Les positions vont de `tl`, `tc`, `tr` (haut) à `ml`, `mc`, `mr` (milieu) et `bl`, `bc`, `br` (bas). Utiliser `center` ou `below` pour la légende.

## Webhook HTTP direct

**Copier les accès webhook** fournit l’URL et la valeur de l’en-tête `Authorization`. Envoyer une requête `POST` avec cet en-tête et `Content-Type: application/json`.

```json
{ "text": "Salut les potes !", "seconds": 5, "size": 35, "position": "mc", "caption": "center", "volume": 60 }
```

Pour un fichier jusqu’à 64 Mio en une requête, envoyer le contenu binaire comme corps et le type MIME du fichier comme `Content-Type`, par exemple `video/mp4` ou `image/gif`. Passer les paramètres et le texte dans la chaîne de requête de l’URL. Les accès webhook autorisent l’envoi et l’invitation autorise l’accès au salon. Garder les deux dans le groupe.

Au-delà, utiliser le transfert par morceaux avec le même en-tête d’autorisation à chaque étape.

1. Envoyer un `POST /webhook/uploads` avec un corps JSON contenant `size` (nombre total d’octets, 2 000 000 000 maximum), `type` (type MIME) et `options` (les réglages de l’exemple ci-dessus). La réponse contient un `id`.
2. Envoyer chaque morceau binaire de 4 Mio maximum par `PUT /webhook/uploads/<id>?offset=<octet de départ>`, en commençant à 0. Fournir l’en-tête `Content-Length` de chaque morceau. La réponse donne le prochain `offset`.
3. Envoyer un `POST /webhook/uploads/<id>` pour mettre le média en file. Pour annuler, utiliser `DELETE` sur la même URL avant la mise en file.

## Développer sur Windows

Avec Node.js 24, exécuter `npm ci`, puis `npm start`. Placer la version Windows x64 officielle de [cloudflared](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/) dans `vendor/cloudflared.exe` pour ouvrir un salon Internet. Utiliser `npm test` pour vérifier le relais et `npm run package:win` pour reconstruire le dossier portable.

## Publier une mise à jour

Depuis la version 1.2.0, l’application vérifie au démarrage la dernière Release stable de Chilyan8/Live-Chat. Quand une version supérieure contient le ZIP Windows, elle propose **Télécharger** ou **Plus tard**. Le téléchargement s’ouvre dans le navigateur. Les utilisateurs extraient ensuite le nouveau ZIP et lancent son exécutable. Les versions antérieures à 1.2.0 doivent être mises à jour manuellement une fois.

1. Pour une version suivante, augmenter le numéro avec `npm version patch --no-git-tag-version`. Pour publier la 1.2.0 déjà préparée, garder le numéro actuel.
2. Exécuter `npm run package:win`. Le script crée `dist/v1.2.0/Live-Chat-Windows-x64.zip` pour la 1.2.0 et utilise le dossier correspondant pour les versions suivantes.
3. Envoyer les modifications du projet sur GitHub. Créer une [Release GitHub](https://github.com/Chilyan8/Live-Chat/releases/new) dont le tag correspond à la version du paquet, par exemple `v1.2.0`.
4. Joindre `Live-Chat-Windows-x64.zip` et publier la Release stable. Conserver ce nom de fichier à chaque publication. [Guide des Releases GitHub](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository)
