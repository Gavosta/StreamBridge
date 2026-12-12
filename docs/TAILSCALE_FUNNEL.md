# StreamBridge avec Tailscale Funnel

Ce guide explique comment ouvrir temporairement StreamBridge à distance avec une URL HTTPS. Funnel publie le serveur sur Internet : protégez toujours l’accès avec le mot de passe généré par StreamBridge et arrêtez le partage après usage.

## Ce qu’il faut

- Un PC hôte Windows, macOS ou Linux qui restera allumé pendant l’écoute.
- StreamBridge cloné depuis GitHub et Node.js avec npm installés.
- Tailscale installé sur le PC hôte et connecté à votre tailnet.
- Funnel autorisé dans la politique de votre tailnet par son administrateur.
- Une connexion Internet stable.

Pour un accès privé entre appareils du même tailnet, préférez Tailscale Serve ou l’adresse Tailscale du PC. Funnel est différent : toute personne qui connaît son URL peut atteindre la page d’authentification publique.

## 1. Installer et connecter Tailscale

1. Installez le client Tailscale depuis [tailscale.com/download](https://tailscale.com/download).
2. Connectez le PC hôte au tailnet voulu et vérifiez que Tailscale indique qu’il est connecté.
3. Installez et connectez Tailscale sur le téléphone ou l’ordinateur client si vous souhaitez aussi utiliser l’adresse privée du tailnet. Un client Funnel peut, lui, ouvrir l’URL HTTPS depuis un navigateur sans être connecté au tailnet.
4. Ouvrez la [console d’administration Tailscale](https://login.tailscale.com/admin). L’administrateur du tailnet doit autoriser Funnel pour le PC/la politique concernée. Si Tailscale affiche une erreur de permission, suivez le lien qu’il fournit pour activer Funnel dans la politique d’accès.

## 2. Préparer StreamBridge

Ouvrez PowerShell, Terminal ou votre terminal préféré dans le dossier du projet StreamBridge. Installez les paquets la première fois :

```sh
npm install
```

Fermez toute autre instance de StreamBridge qui occupe déjà le port 3000. Le script va compiler l’application et démarrer un serveur web de production protégé.

## 3. Démarrer le Funnel

Dans le dossier racine de StreamBridge, lancez :

```sh
npm run funnel
```

Le script vérifie que Tailscale est connecté, compile le projet, crée un mot de passe aléatoire si aucun mot de passe personnalisé n’est fourni, puis lance le serveur et Funnel. Gardez cette fenêtre de terminal ouverte.

Le terminal affiche :

- l’utilisateur HTTP Basic `streambridge`;
- le mot de passe à conserver;
- l’URL HTTPS fournie par Tailscale Funnel.

Ouvrez cette URL dans le navigateur du téléphone ou de l’ordinateur. Quand le navigateur demande une authentification, saisissez l’utilisateur `streambridge` et le mot de passe affiché. N’envoyez jamais ce mot de passe dans un message ou sur un site public.

### Définir son propre mot de passe (facultatif)

Le mot de passe doit contenir au moins 24 caractères.

PowerShell :

```powershell
$env:STREAMBRIDGE_REMOTE_ACCESS_PASSWORD = "un-mot-de-passe-long-unique-de-plus-de-24-caracteres"
npm run funnel
```

macOS/Linux :

```sh
export STREAMBRIDGE_REMOTE_ACCESS_PASSWORD="un-mot-de-passe-long-unique-de-plus-de-24-caracteres"
npm run funnel
```

Évitez de réutiliser un mot de passe d’un autre service. Si vous avez choisi le mot de passe personnalisé, le script ne l’affiche pas : conservez-le vous-même.

## 4. Arrêter et révoquer l’accès

Quand vous avez terminé, revenez au terminal du PC hôte et appuyez sur `Ctrl+C`. Le processus Funnel et le serveur StreamBridge s’arrêtent ensemble. Vous pouvez vérifier l’état avec :

```sh
tailscale funnel status
```

Si une configuration Funnel reste active après un arrêt forcé du terminal, utilisez la commande de désactivation indiquée par `tailscale funnel --help` ou dans la console d’administration. Vérifiez le statut avant de relancer.

## Résolution des problèmes

| Symptôme | Vérification |
| --- | --- |
| « Tailscale absent ou déconnecté » | Ouvrez le client Tailscale, connectez le PC au tailnet et relancez la commande. Vérifiez que la commande `tailscale status` fonctionne. |
| Funnel refuse de démarrer ou permission refusée | Demandez à l’administrateur du tailnet d’autoriser Funnel pour ce nœud dans la politique d’accès. |
| Le port 3000 ne démarre pas | Fermez l’application StreamBridge ou un autre serveur qui utilise le port. Vous pouvez choisir un autre port avec `PORT=3100` avant la commande (PowerShell : `$env:PORT = "3100"`). |
| Le navigateur affiche une fenêtre de connexion en boucle | Utilisez le nom `streambridge` et le mot de passe affiché dans le terminal. Supprimez les anciens identifiants enregistrés par le navigateur en cas de changement. |
| L’URL ne répond pas | Gardez le terminal ouvert, vérifiez l’accès Internet du PC hôte et consultez `tailscale funnel status`. |
| L’application ne se charge pas | Vérifiez la fin de la compilation `npm run build` et redémarrez `npm run funnel`. |

## Sécurité et limites

- **Funnel est public.** L’URL n’est pas une protection; toute personne qui la connaît peut essayer de se connecter.
- Le serveur protège la page, les API StreamBridge et les flux audio par authentification HTTP Basic lorsqu’il est démarré par `npm run funnel`. Le navigateur conserve parfois ces identifiants.
- Funnel chiffre le transport avec HTTPS, mais le mot de passe reste une information sensible. Ne le partagez pas et arrêtez Funnel quand vous n’en avez plus besoin.
- Ne lancez pas `tailscale funnel 3000` séparément pour exposer un serveur StreamBridge qui n’a pas été lancé avec le script sécurisé.
- Le PC hôte doit rester allumé et connecté à Internet. Les performances audio dépendent de sa connexion montante.
- Le script `npm run funnel` est prévu pour un clone de développement du projet avec ses dépendances. Il ne démarre pas automatiquement depuis une installation mobile ni depuis l’application Electron empaquetée.
