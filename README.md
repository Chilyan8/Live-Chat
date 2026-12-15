# Live-Chat

Des salons public et privés pour afficher du texte, des images, des vidéos, des GIF et des sons sur les PC Windows connectés.

## Lancer un salon

1. Sur chaque PC Windows 64 bits, télécharger `Live-Chat-Installation-Windows-x64.zip`, l’extraire puis ouvrir `Installer-Live-Chat.exe`. Après l’installation, lancer **Live-Chat** depuis le menu Démarrer ou le raccourci Bureau. Pour utiliser la version portable, extraire `Live-Chat-Windows-x64.zip` et ouvrir `Live-Chat.exe` dans le dossier `Live-Chat-win32-x64`.
2. Le **Salon public** se connecte automatiquement au démarrage. Pour discuter entre amis dans un salon privé, cliquer sur **Créer un salon** puis sur **Copier l’invitation**.
3. Dans un salon privé, chacun colle l’invitation et clique sur **Rejoindre**. Le bouton **Rejoindre le salon public** ramène au salon commun.
4. Chaque membre peut envoyer un texte ou ajouter un fichier. La grille et le mini-écran permettent de choisir la position. La durée, la taille et le volume se règlent avant l’envoi. Le compteur affiche les PC connectés.

La croix masque la fenêtre et l’application continue de recevoir. Cliquer sur l’icône **Live-Chat** près de l’horloge pour rouvrir la fenêtre. Pour arrêter réellement l’application, clic droit sur l’icône puis **Quitter Live-Chat**. Les envois s’affichent sur l’écran principal et laissent les clics à la fenêtre située dessous. **Tout couper chez moi**, **Masquer mes envois**, **Mettre en pause** et **Mode Jeux** agissent sur votre PC. **Envoyer sans son** règle le volume de l’envoi pour le salon. **Arrêter mon Live-Chat** retire le dernier envoi du relais.

Dans **Mon profil**, choisir un pseudo et, si souhaité, une photo PNG ou JPEG. Cliquer sur **Enregistrer** pour retrouver le profil au prochain démarrage sur ce PC. Le pseudo et l’avatar rond bordé de vert accompagnent les envois de l’application. Sans photo, Live-Chat affiche l’initiale du pseudo. Le bouton **Modifier** permet de changer le profil.

Le PC qui crée un salon privé doit rester allumé et garder l’application ouverte ou en arrière-plan. Le partage Internet se fait via un tunnel temporaire Cloudflare, sans ouvrir de port sur la box. Après fermeture du salon privé ou redémarrage de son tunnel, recopier la nouvelle invitation. [Limites du tunnel Cloudflare](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

## Salon public

À partir de la version 1.7.2, le salon public utilise [Pinggy](https://pinggy.io/) via le client OpenSSH de Windows. Sur le PC hôte du projet, **npm run room:public** démarre le relais. Git doit déjà être connecté à GitHub avec accès en écriture à Chilyan8/Live-Chat. Le script vérifie la clé SSH du service puis actualise l’adresse du salon dans la branche `salon-public` quand le tunnel change. Les autres PC retrouvent automatiquement cette adresse. L’offre gratuite limite chaque tunnel à une heure. Une brève interruption est possible à la reconnexion. L’adresse du tunnel contient l’IP publique du PC hôte.

Le relais public tourne indépendamment de la fenêtre Live-Chat. Le PC hôte doit rester allumé, éveillé et connecté à Internet. Les messages du salon sont visibles par l’ensemble de ses participants.

Sur le PC hôte configuré avec la tâche Windows `Live-Chat Public Room`, le relais démarre à l’ouverture de session. Le Planificateur tente un démarrage chaque minute et ignore les demandes si la tâche est déjà active. Garder la session ouverte. Les journaux se trouvent dans `%LOCALAPPDATA%\Live-Chat\public-room.out.log` et `public-room.err.log`. Attendre la ligne « Salon public prêt » pour confirmer que le tunnel répond et que son adresse a été publiée. Sur un PC sans cette tâche, relancer `npm run room:public` après redémarrage.

## Formats et lecture

| Média | Extensions |
|---|---|
| Vidéo | MP4 (H.264 recommandé), M4V, WebM, MOV (fichier local) |
| GIF | GIF |
| Image | PNG, JPG, JPEG, WebP |
| Son | MP3, WAV, OGG, OPUS, M4A |

Limite de 2 Go par fichier en privé et de 100 Mo dans le salon public. Par défaut, une vidéo s’affiche une fois pendant sa durée réelle. Réduis le champ **Durée à l’écran** pour la couper plus tôt. Les textes, images, GIF et sons seuls gardent une durée personnalisable de 1 à 45 secondes. Les fichiers MOV sont convertis en MP4 avant l’envoi pour que tout le salon puisse les lire. Les autres médias envoyés seuls sont transférés tels quels et conservés temporairement sur le disque du PC hôte. Pour envoyer une image ou un GIF avec un son, choisir le visuel puis **Ajouter un son**. Live-Chat prépare une vidéo sur le PC de l’expéditeur pour que les deux se lancent ensemble chez les destinataires.

Les intégrations Discord et webhook peuvent transmettre des URL de médias. Les vidéos TikTok publiques qui autorisent l’intégration s’affichent avec le lecteur TikTok dans la superposition. [Lecteur intégré TikTok](https://developers.tiktok.com/docs/en/embed-player)

L’affichage est mis en file après le transfert. La vitesse d’envoi dépend de la connexion. Pour un jeu en plein écran exclusif, employer son mode fenêtré sans bordure si la superposition n’apparaît pas.

## Administration et réglages

L’hôte voit l’onglet **Administration**. Il peut nommer des admins, expulser, bannir, débannir ou bloquer les envois d’un membre. Les admins disposent du journal, des sanctions et des approbations. Le propriétaire gère aussi les rôles et le mode **Exiger l’approbation des nouveaux membres**. Après une tentative de connexion à un salon sur approbation, le membre apparaît dans l’administration. Une fois approuvé, il peut rejoindre de nouveau.

Les sanctions sont associées à la clé locale de l’installation. Le mode sur approbation permet de contrôler les nouvelles installations. Le relais public active la modération lorsque la 1.8.0 est publiée et que le relais et la passerelle Discord ont été relancés. Le propriétaire du salon public ouvre l’application sur le PC hôte.

Dans **Paramètres**, choisir le thème et la taille du HUD. Dans **Clips rapides**, le bouton **Modifier** règle le nom, le dossier et le raccourci global. Le raccourci charge le clip dans **À envoyer**.

## Éditeur de montage

1. Cliquer sur **Ouvrir l’éditeur**, puis **Importer des médias** pour sélectionner plusieurs vidéos, images, GIF ou sons. La bibliothèque mémorise leurs emplacements sur le PC. Glisser un média sur sa piste ou cliquer sur **+** pour l’ajouter au montage.
2. Glisser les bords d’un clip pour le rogner. Poser le curseur à l’endroit voulu et cliquer sur **Couper au curseur**, ou appuyer sur **C**. Sélectionner un morceau et cliquer sur **Supprimer** pour le retirer. Les flèches changent l’ordre des clips.
3. La bande-son d’une vidéo apparaît sur la piste **Sons**, alignée avec le clip au moment de l’ajout. Sélectionner la bande-son puis utiliser **Couper le son au curseur** ou **Supprimer** pour modifier l’audio séparément. Glisser une vidéo sur la piste **Sons** pour ajouter sa bande-son seule.
   Glisser un segment audio à la souris pour le déplacer. **Aimant** permet de l’aligner sur le curseur ou un bord de clip. Maintenir **Alt** pour un placement libre. La forme d’onde aide à repérer les silences et les pics avant de couper. Régler les fondus d’entrée et de sortie dans les paramètres du son.
4. Saisir le texte, choisir sa police, sa taille, sa couleur et son fond, puis le déplacer dans l’aperçu. Régler son apparition et choisir un format horizontal, vertical ou carré.
5. **Exporter en MP4** enregistre un montage de trois minutes maximum. **Préparer pour le salon** charge le montage dans Live-Chat, puis **Envoyer au salon** le partage. Tu peux raccourcir sa durée d’affichage dans le formulaire d’envoi.

Sélectionne un clip pour régler sa **Transition vers le clip suivant**. Le fondu enchaîné et les balayages gardent la durée totale du montage et les positions de l’audio. La case **Clip + son** permet de déplacer ou couper ensemble le clip et ses segments audio associés.

**Enregistrer** crée un fichier de projet `.livechat`. **Ouvrir un projet** le recharge avec ses coupes, sons, textes et transitions. Le projet garde les références des fichiers d’origine dans la bibliothèque du PC.

| Raccourci | Action |
|---|---|
| C ou Ctrl+B | Couper au curseur |
| Alt+Z ou Ctrl+Z | Annuler |
| Alt+Maj+Z ou Ctrl+Y | Rétablir |
| Ctrl+molette sur la timeline | Zoomer ou dézoomer sous le pointeur |
| Ctrl+S / Ctrl+Maj+S | Enregistrer / enregistrer sous |
| Ctrl+O | Ouvrir un projet |
| Suppr | Supprimer la sélection |

Le montage et l’aperçu restent sur le PC pendant l’édition. Le rendu utilise le binaire [FFmpeg distribué par ffmpeg-static](https://github.com/eugeneware/ffmpeg-static). Les informations de licence et de provenance accompagnent le binaire dans les archives Windows.

## Envoyer depuis Discord

### Salon public Live-Chat

Créer ou utiliser un bot dans le [portail Discord](https://discord.com/developers/applications), activer **Message Content Intent** et ajouter le bot au serveur. Donner au bot accès au salon texte choisi. Sur le PC qui héberge le salon public, lancer cette configuration avec les identifiants du serveur et du salon Discord.

`powershell -NoProfile -File .\scripts\configure-discord-public.ps1 -GuildId ID_SERVEUR -ChannelId ID_SALON`

Le jeton du bot se saisit dans la fenêtre locale et est chiffré par Windows sous le compte de l’hôte. Le script démarre la passerelle en arrière-plan. Après un redémarrage, relancer le salon public puis `npm run discord:public` pour reprendre la réception. Le bot relaie les nouveaux messages du salon configuré, y compris les publications de webhooks. Les liens directs vers des médias s’affichent comme médias. Les liens vers des pages s’affichent comme texte. Les spectateurs rejoignent le salon public dans Live-Chat avec la 1.3.0 ou une version ultérieure.

Un webhook entrant Discord permet de publier dans un salon. La réception des nouveaux messages est assurée par le bot et son accès à **Message Content Intent**. [Documentation Discord](https://docs.discord.com/developers/events/gateway#message-content-intent)

### Salon privé Live-Chat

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

À partir de la 1.4.1, Live-Chat installe les mises à jour stables automatiquement. Il vérifie au démarrage et toutes les cinq minutes, télécharge le ZIP de la Release GitHub, vérifie son empreinte SHA-256, puis relance l’application. Si GitHub est temporairement indisponible après la détection d’une mise à jour requise, l’écran d’installation propose **Réessayer** ou **Quitter**.

Pour passer d’une version antérieure à la 1.4.1, quitter complètement l’application depuis son icône près de l’horloge, puis extraire le nouveau ZIP et lancer son exécutable. Le salon public exige une version à jour dès qu’une Release compatible avec l’installation automatique est publiée. L’ancien exécutable d’une version qui gère déjà l’installation automatique ouvre aussi la dernière version qu’il a installée sur ce PC.

1. Pour une version suivante, augmenter le numéro avec `npm version patch --no-git-tag-version`.
2. Exécuter `npm run package:win`. Le script crée le ZIP d’installation et le ZIP portable dans le dossier de la version, par exemple `dist/v1.4.2`.
3. Envoyer les modifications du projet sur GitHub. Créer une [Release GitHub](https://github.com/Chilyan8/Live-Chat/releases/new) dont le tag correspond à la version du paquet, par exemple `v1.3.0`.
4. Joindre `Live-Chat-Installation-Windows-x64.zip` pour l’installation manuelle et `Live-Chat-Windows-x64.zip` pour la version portable et les mises à jour automatiques, puis publier la Release stable. Conserver ces noms à chaque publication. [Guide des Releases GitHub](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository)
