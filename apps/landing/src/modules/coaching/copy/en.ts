import { pageMetadata } from "@/shared/seo/pages";
import type { CoachingCopy } from "../coaching-copy";

const { title, description } = pageMetadata["/coaching"];

export const coachingEn: CoachingCopy = {
  meta: { title, description },
  hero: {
    eyebrow: "Corely for coaches",
    titleLine1: "Paid, signed and prepared.",
    titleLine2: "Before you meet.",
    lead: "Your client books and pays, signs the agreement and completes the preparation. You arrive with context. The debrief follows on its own, and every document stays with the client's record.",
    primaryCta: "Request early access",
    secondaryCta: "See the workflow",
    audience:
      "For coaches, consultants and experts who work with clients in single sessions or long programmes.",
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
          "Ask for a summary of what a client discussed or committed to. The summary reads only the documents linked to that engagement, and only for an authorized coach.",
      },
    ],
  },
  requested: {
    eyebrow: "Shaped by coaches",
    title: "Beyond a single session.",
    body: "Coaches asked for these three. They build on the same coaching flow, and you choose which ones to use.",
    items: [
      {
        title: "Programmes over many sessions",
        description:
          "One payment and one agreement cover a programme of up to 52 sessions. After signing, sessions are booked at the same time of day, every one to four weeks. Preparation and debriefs repeat for each one.",
      },
      {
        title: "AI for your clients",
        description:
          "Clients can ask about their own coaching history. Answers use only their session dates and their own questionnaire answers, and name the sessions they came from. Your private notes are never included.",
      },
      {
        title: "Community translations",
        description:
          "Share a link and let your community suggest translations of the coaching screens and client pages. Nothing appears in your workspace until you approve it.",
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
        "This page and Corely's app interface are available in ten languages. Some coaching screens are not fully translated yet, and you can complete them for your workspace together with your community. Offer names and questionnaire labels can be written for each language.",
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
