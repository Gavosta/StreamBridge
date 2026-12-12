import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Globe2,
  ShieldCheck,
} from 'lucide-react';

const STEPS = [
  {
    title: 'Installer Tailscale',
    description:
      'Installez Tailscale sur le PC hôte et sur vos appareils. Connectez chaque appareil au même tailnet avec votre compte.',
  },
  {
    title: 'Autoriser Funnel',
    description:
      'Dans la console Tailscale, activez Funnel pour votre tailnet. Le compte doit avoir les droits d’administration nécessaires.',
  },
  {
    title: 'Préparer StreamBridge',
    description:
      'Fermez StreamBridge s’il est déjà lancé, puis ouvrez un terminal à la racine du projet. Installez les dépendances avec npm install si c’est la première fois.',
  },
  {
    title: 'Lancer et se connecter',
    description:
      'Exécutez la commande ci-dessous. Notez le mot de passe et l’adresse HTTPS affichés. Dans le navigateur, utilisez le nom d’utilisateur streambridge.',
  },
  {
    title: 'Arrêter le partage',
    description:
      'Laissez le terminal ouvert pendant l’écoute à distance. Pour désactiver Funnel et fermer le serveur, revenez dans ce terminal et faites Ctrl+C.',
  },
];

export function TailscaleSettingsPanel() {
  const [copied, setCopied] = useState(false);

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText('npm run funnel');
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-amber-500/25 bg-[#12151C] p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/12 text-amber-300">
            <Globe2 className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-lg font-bold text-white">
              Tailscale Funnel
            </h2>
            <p className="mt-1 text-sm leading-5 text-zinc-400">
              Préparez un accès HTTPS temporaire à StreamBridge depuis l’extérieur de votre
              réseau.
            </p>
          </div>
        </div>
      </section>

      <div className="flex gap-3 rounded-xl border border-red-500/30 bg-red-500/8 p-4 text-red-100">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-300" />
        <p className="text-sm leading-5">
          <strong>Funnel publie StreamBridge sur Internet.</strong> Le serveur demande un
          identifiant et un mot de passe avant d’accéder à l’application, aux API et aux flux
          audio. Ne communiquez pas ces identifiants. Arrêtez le partage avec Ctrl+C dès que
          vous avez terminé.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {STEPS.map((step, index) => (
          <article
            key={step.title}
            className="rounded-xl border border-white/8 bg-[#12151C] p-4"
          >
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-500/12 text-xs font-bold text-amber-300">
                {index + 1}
              </span>
              <h3 className="font-display text-sm font-semibold text-zinc-100">{step.title}</h3>
            </div>
            <p className="mt-3 text-sm leading-5 text-zinc-400">{step.description}</p>
            {index === 3 && (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-lg bg-black/40 px-3 py-2.5">
                <code className="text-sm text-amber-200">npm run funnel</code>
                <button
                  type="button"
                  onClick={() => void copyCommand()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-white/8 px-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/12"
                  aria-label="Copier npm run funnel"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copié' : 'Copier'}
                </button>
              </div>
            )}
          </article>
        ))}
      </div>

      <section className="rounded-xl border border-white/8 bg-[#12151C] p-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
          <ShieldCheck className="h-4 w-4 text-emerald-400" />
          À savoir
        </h3>
        <ul className="mt-3 space-y-2 text-sm leading-5 text-zinc-400">
          <li>Le PC hôte doit rester allumé, connecté à Tailscale et à Internet.</li>
          <li>
            L’accès protégé est activé par le script Funnel; le serveur normal de StreamBridge
            reste inchangé lorsqu’il est lancé sans ce script.
          </li>
          <li>
            Si le port 3000 est déjà utilisé, fermez l’autre serveur StreamBridge ou choisissez
            un port libre avant le lancement.
          </li>
        </ul>
      </section>

      <div className="flex flex-wrap gap-2">
        <a
          href="https://login.tailscale.com/admin"
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-amber-400"
        >
          <ExternalLink className="h-4 w-4" />
          Console Tailscale
        </a>
        <a
          href="/streambridge-tailscale-funnel-guide.pdf"
          download
          className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-white/[0.06] px-4 py-2 text-sm font-semibold text-zinc-100 hover:bg-white/10"
        >
          <Download className="h-4 w-4" />
          Télécharger le guide PDF détaillé
        </a>
      </div>
    </div>
  );
}
