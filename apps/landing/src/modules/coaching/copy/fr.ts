import type { CoachingCopy } from "../coaching-copy";

const copy: CoachingCopy = {
  meta: {
    title: "Corely pour les coachs — Payé, signé, préparé.",
    description:
      "Des séances de coaching payées, signées et préparées avant votre rencontre. Réservation avec Stripe, signature du contrat, questionnaires de préparation et de bilan, et un dossier par client.",
  },
  hero: {
    eyebrow: "Corely pour les coachs",
    titleLine1: "Payé, signé, préparé.",
    titleLine2: "Avant votre rencontre.",
    lead: "Votre client réserve et paie, signe l'accord et remplit la préparation. Vous arrivez avec le contexte. Le bilan suit de lui-même, et chaque document reste dans le dossier du client.",
    primaryCta: "Demander un accès anticipé",
    secondaryCta: "Voir le parcours",
    audience:
      "Pour les coachs, consultants et experts qui accompagnent leurs clients en séances individuelles ou sur de longs programmes.",
  },
  preview: {
    label: "Accompagnement de coaching illustratif, pas une capture d'écran du produit",
    kicker: "Accompagnement de coaching",
    title: "Coaching de leadership · Séance 1",
    time: "Jeudi, 10:00 · 60 minutes",
    status: "Prêt pour la séance",
    timeline: [
      "Payé via Stripe",
      "Accord signé",
      "Préparation envoyée",
      "Lien de réunion envoyé",
      "Bilan prévu 20 min après la séance",
    ],
    done: "terminé",
    next: "à venir",
    aiLead: "Avant de commencer :",
    aiText:
      "le client souhaite travailler la délégation et a évoqué un engagement du mois dernier.",
    caption: "Exemple illustratif. Les noms et horaires sont fictifs.",
  },
  workflow: {
    eyebrow: "Un seul parcours, de la réservation au bilan",
    titleLine1: "L'administratif autour d'une séance,",
    titleLine2: "géré dans le bon ordre.",
    body: [
      "Chaque étape attend la précédente. Pas de lien de réunion avant le paiement et la signature. Pas de date convenue avant la signature du contrat.",
      "Choisissez une fois l'accord, les questionnaires, les délais et le lien de réunion. Corely applique la même séquence à chaque réservation.",
    ],
    stepLabel: "Étape {n}",
    steps: [
      {
        title: "Le client réserve et paie.",
        description:
          "Le client choisit un créneau libre et paie via Stripe Checkout. Le créneau est bloqué pendant la réservation, pour que deux personnes ne puissent pas prendre la même séance.",
        detail: "Réservation · Stripe Checkout",
      },
      {
        title: "La facture et le contrat suivent.",
        description:
          "Le paiement déclenche la facture et l'envoi de votre accord à signer. La séance n'est confirmée qu'après la signature du client. Si le délai de signature expire, le créneau est libéré et le paiement remboursé.",
        detail: "Factures · Corely Sign",
      },
      {
        title: "La préparation arrive à temps.",
        description:
          "Votre questionnaire de préparation est envoyé au moment choisi, par exemple la veille. Les réponses sont enregistrées en PDF pour le coach attitré.",
        detail: "Vos questions · Votre calendrier",
      },
      {
        title: "Le lien de réunion arrive en dernier.",
        description:
          "Payé, signé et préparé : une fois le questionnaire envoyé, le client reçoit le lien de la réunion en ligne.",
        detail: "Votre lien de réunion",
      },
      {
        title: "Le bilan suit la séance.",
        description:
          "Marquez la séance comme terminée et gardez une note privée. Le questionnaire de bilan est envoyé après le délai que vous fixez, par exemple 20 minutes.",
        detail: "Notes privées · Délai configurable",
      },
      {
        title: "Tout reste avec le client.",
        description:
          "Chaque client a un dossier de coaching dans le CRM, visible par le coach attitré. Le client peut télécharger la facture, l'accord signé, la préparation et le bilan en un seul PDF.",
        detail: "Dossier CRM · Lot PDF",
      },
    ],
  },
  privacy: {
    eyebrow: "Pensé pour la confiance des clients",
    title: "Privé par défaut.",
    items: [
      {
        title: "Uniquement le coach attitré.",
        description:
          "L'historique de coaching, les réponses de préparation et de bilan d'un client sont limités à votre espace de travail et au coach attitré.",
      },
      {
        title: "Une IA qui s'appuie sur le dossier.",
        description:
          "Demandez un résumé de ce qu'un client a abordé ou promis. Le résumé ne lit que les documents liés à cet accompagnement, et uniquement pour un coach autorisé.",
      },
    ],
  },
  requested: {
    eyebrow: "Façonné par des coachs",
    title: "Au-delà d'une seule séance.",
    body: "Des coachs ont demandé ces trois fonctions. Elles reposent sur le même parcours de coaching, et vous choisissez celles que vous utilisez.",
    items: [
      {
        title: "Programmes sur plusieurs séances",
        description:
          "Un paiement et un accord couvrent un programme de 52 séances au maximum. Après la signature, les séances sont réservées à la même heure, toutes les une à quatre semaines. La préparation et le bilan se répètent à chaque séance.",
      },
      {
        title: "L'IA pour vos clients",
        description:
          "Les clients peuvent poser des questions sur leur propre historique de coaching. Les réponses n'utilisent que les dates de leurs séances et leurs propres réponses aux questionnaires, et indiquent les séances concernées. Vos notes privées ne sont jamais incluses.",
      },
      {
        title: "Traductions par la communauté",
        description:
          "Partagez un lien pour que votre communauté propose des traductions des écrans de coaching et des pages clients. Rien n'apparaît dans votre espace de travail avant votre approbation.",
      },
    ],
  },
  faq: {
    title: "Les questions des coachs.",
    items: [
      [
        "Est-ce disponible aujourd'hui ?",
        "Le parcours de coaching est développé et se prépare pour ses premiers coachs. Demandez un accès anticipé et nous le configurerons avec vous, y compris votre compte Stripe, votre modèle d'accord et vos questionnaires.",
      ],
      [
        "Quelles langues sont prises en charge ?",
        "Cette page et l'interface de l'application Corely existent en dix langues. Certains écrans de coaching ne sont pas encore entièrement traduits, et vous pouvez les compléter pour votre espace de travail avec votre communauté. Les noms d'offres et les libellés des questionnaires peuvent être rédigés pour chaque langue.",
      ],
      [
        "Qui peut voir les documents d'un client ?",
        "Le dossier de coaching est limité à votre espace de travail et au coach attitré. Les notes de séance privées restent chez le coach et ne font pas partie du lot téléchargeable du client.",
      ],
      [
        "Ai-je besoin des applications comptables de Corely ?",
        "Non. Les factures sont émises dans le cadre de la réservation, et les autres applications financières restent facultatives. Commencez par le coaching et ajoutez d'autres applications quand votre activité le demande.",
      ],
      [
        "L'équipe peut-elle travailler au même endroit ?",
        "Oui. Les coachs partagent un espace de travail et un CRM, tandis que l'historique de chaque client reste auprès de son coach attitré.",
      ],
    ],
  },
  closing: {
    title: "Consacrez votre temps au coaching.",
    body: "Dites-nous comment vous travaillez aujourd'hui. Nous configurerons avec vous votre premier parcours de coaching.",
    cta: "Demander un accès anticipé",
  },
};

export default copy;
