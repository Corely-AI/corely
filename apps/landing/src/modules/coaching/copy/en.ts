import type { CoachingCopy } from "../coaching-copy";

export const coachingEn: CoachingCopy = {
  meta: {
    title: "Corely for coaches — Paid, signed and prepared.",
    description:
      "Coaching sessions that are paid, signed and prepared before you meet. Stripe booking, contract signing, preparation and debrief questionnaires, and one record per client.",
  },
  hero: {
    eyebrow: "Corely for coaches",
    titleLine1: "Paid, signed and prepared.",
    titleLine2: "Before you meet.",
    lead: "Your client books and pays, signs the agreement and completes the preparation. You arrive with context. The debrief follows on its own, and every document stays with the client's record.",
    primaryCta: "Request early access",
    secondaryCta: "See the workflow",
    audience: "For coaches, consultants and experts who work with clients one session at a time.",
  },
  preview: {
    label: "Illustrative coaching engagement, not a live product screenshot",
    kicker: "Coaching engagement",
    title: "Leadership coaching · Session 1",
    time: "Thursday, 10:00 · 60 minutes",
    status: "Ready for session",
    timeline: [
      "Paid via Stripe",
      "Agreement signed",
      "Preparation submitted",
      "Meeting link sent",
      "Debrief due 20 min after the session",
    ],
    done: "done",
    next: "next",
    aiLead: "Before you start:",
    aiText: "the client wants to work on delegation and mentioned a promise from last month.",
    caption: "Illustrative example. Names and times are placeholders.",
  },
  workflow: {
    eyebrow: "One flow, from booking to debrief",
    titleLine1: "The admin around a session,",
    titleLine2: "handled in order.",
    body: [
      "Each step waits for the one before it. No meeting link before payment and signature. No date agreed until the contract is signed.",
      "Choose the agreement, questionnaires, timings and meeting link once. Corely runs the same sequence for every booking.",
    ],
    stepLabel: "Step {n}",
    steps: [
      {
        title: "The client books and pays.",
        description:
          "Clients choose an open time and pay through Stripe checkout. The slot is held while the booking completes, so two people cannot take the same session.",
        detail: "Booking · Stripe checkout",
      },
      {
        title: "An invoice and the contract follow.",
        description:
          "Payment issues the invoice and sends your agreement for signature. The session is confirmed only after the client signs. If the signing deadline passes, the slot is released and the payment refunded.",
        detail: "Invoices · Corely Sign",
      },
      {
        title: "Preparation arrives on time.",
        description:
          "Your preparation questionnaire goes out at the lead time you choose, such as the day before. The answers are saved as a PDF for the assigned coach.",
        detail: "Your questions · Your timing",
      },
      {
        title: "The meeting link comes last.",
        description:
          "Paid, signed and prepared: once the questionnaire is submitted, the client receives the link to the online meeting.",
        detail: "Your meeting URL",
      },
      {
        title: "The debrief follows the session.",
        description:
          "Mark the session complete and keep a private note. The debrief questionnaire is sent after the delay you set, for example 20 minutes.",
        detail: "Private notes · Configurable delay",
      },
      {
        title: "Everything stays with the client.",
        description:
          "Each client has one coaching record in CRM, visible to the assigned coach. Clients can download the invoice, signed agreement, preparation and debrief as one PDF bundle.",
        detail: "CRM record · PDF bundle",
      },
    ],
  },
  privacy: {
    eyebrow: "Built for client trust",
    title: "Private by default.",
    items: [
      {
        title: "Only the assigned coach.",
        description:
          "A client's coaching history, preparation and debrief answers are scoped to your workspace and the coach assigned to that client.",
      },
      {
        title: "AI that cites the record.",
        description:
          "Ask for a summary of what a client discussed or committed to. AI reads only the documents linked to that engagement and only for an authorized coach.",
      },
    ],
  },
  next: {
    eyebrow: "Shaped by coaches",
    title: "What we are working on next.",
    body: "These ideas come from coaches who asked for them. They are not available yet. Tell us which one matters most to your practice.",
    badge: "Not available yet",
    items: [
      {
        title: "Programmes over many sessions",
        description:
          "One agreement for a long programme, such as a weekly course over twelve months, with repeated preparation and debriefs.",
      },
      {
        title: "AI for your clients",
        description:
          "Today AI helps the authorized coach summarize a client's linked documents. A client-side assistant that answers questions about their own history is being explored.",
      },
      {
        title: "Community translations",
        description:
          "A way for coaches and their communities to complete and review translations of the app and client-facing pages.",
      },
    ],
  },
  faq: {
    title: "Questions coaches ask.",
    items: [
      [
        "Is this available today?",
        "The coaching workflow is built and is being prepared for its first coaches. Request early access and we will set it up with you, including your Stripe account, agreement template and questionnaires.",
      ],
      [
        "Which languages are supported?",
        "This page and Corely's app interface are available in ten languages, and translation coverage for the coaching screens is still growing. Offer names and questionnaire labels can be written for each language. If you would like to help with a translation, tell us when you request access.",
      ],
      [
        "Who can see a client's documents?",
        "The coaching record is scoped to your workspace and the assigned coach. Private session notes never leave the coach's view and are not part of the client's download bundle.",
      ],
      [
        "Do I need Corely's accounting apps?",
        "No. Invoices are issued as part of the booking, and the rest of the finance apps stay optional. Start with coaching and add other apps when your work calls for them.",
      ],
      [
        "Can the team work from one place?",
        "Yes. Coaches share one workspace and CRM, while each client's coaching history stays with the coach assigned to it.",
      ],
    ],
  },
  closing: {
    title: "Spend your time coaching.",
    body: "Tell us how you work today. We will set up the first coaching flow with you.",
    cta: "Request early access",
  },
};

export default coachingEn;
