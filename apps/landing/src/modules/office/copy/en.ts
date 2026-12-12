import type { OfficeCopy } from "../office-content";

export const en: OfficeCopy = {
  meta: {
    title: "Vietnamese paperwork support in Germany – Corely Office",
    description:
      "See how Corely Office follows up on missing documents in Vietnamese and prepares a German summary for your tax adviser. Explore the Berlin pilot.",
    imageAlt:
      "Corely Office: monthly paperwork help in Vietnamese for small businesses in Germany, with an illustrative German handover summary.",
  },
  chrome: {
    skipLink: "Skip to content",
    homeLabel: "Corely home",
    languageNav: "Choose language",
  },
  hero: {
    eyebrow: "Corely Office · Berlin pilot",
    heading: "Monthly paperwork help in Vietnamese for businesses in Germany",
    lead: "Corely Office checks your documents against your tax adviser’s list, follows up in Vietnamese and prepares a German handover summary for your approval. Keep your current adviser and tools.",
    primaryCta: "Request a 15-minute call",
    secondaryCta: "See a sample handover",
    ctaNote:
      "A call request is not a confirmed appointment. We reply by email or phone to agree on a time.",
    facts: [
      "A service run by people, not another app",
      "Follow-ups in Vietnamese, summary in German",
      "You approve before anything is sent",
    ],
  },
  who: {
    eyebrow: "Who it helps",
    heading: "For owners who already have a tax adviser",
    problem:
      "A nail salon owner has supplier invoices in email, a card-payment report in the POS and receipts in a drawer — but no single list of what the tax adviser is still missing. Requests arrive in German and get read late in the evening.",
    pilot:
      "We are starting with a small pilot for shop owners in Berlin, beginning with nail salons. Restaurants and other small businesses in Germany are welcome to ask whether it fits. If we cannot help yet, we will say so.",
    takeover:
      "Taking over a shop? We can help organize the paperwork from the start and agree on a checklist with your adviser.",
    remote: "We work with you by phone, messages and email.",
  },
  how: {
    eyebrow: "How it works",
    heading: "Four steps, every month",
    steps: [
      {
        title: "Agree on the checklist",
        text: "We start with your tax adviser’s list of documents and the channel you prefer: phone, email or a messaging app.",
      },
      {
        title: "Compare and follow up",
        text: "We compare what you have sent with the list and remind you in Vietnamese about anything missing.",
      },
      {
        title: "Prepare a German summary",
        text: "We prepare a short handover summary in German: what is complete and what is still open.",
      },
      {
        title: "You approve",
        text: "You review it and send it to your adviser yourself, or explicitly authorize us to coordinate with them.",
      },
    ],
    note: "Your originals stay in the system you and your adviser already use. The pilot does not require buying new Corely software.",
  },
  example: {
    eyebrow: "The deliverable",
    heading: "What you receive each month",
    label: "Illustrative example",
    intro: "Fictional data. Not a real business, a live workflow or a customer testimonial.",
    ownerLabel: "For you, in Vietnamese",
    adviserLabel: "For your tax adviser, in German",
    statusHeading: "Status for November",
    statuses: [
      { label: "Received by Corely Office", value: "22 of 24 documents", state: "open" },
      { label: "Approved by you", value: "Not yet", state: "open" },
      { label: "Sent to your adviser", value: "No", state: "open" },
      { label: "Acknowledged by your adviser", value: "No", state: "open" },
    ],
    note: "We only count a document as received after we have checked it. An upload alone does not count. Each status is recorded separately.",
  },
  offer: {
    eyebrow: "What’s included",
    heading: "What’s included and cost",
    intro:
      "Pilot pricing is shared on request. We confirm scope and price in writing before anything starts. No checkout, no automatic subscription.",
    priceOnRequest: "Request pilot pricing",
    monthly: {
      name: "Monthly paperwork assistance",
      tag: "Main offer",
      items: [
        "One location and one tax adviser",
        "An agreed monthly number of digital documents",
        "Follow-ups in Vietnamese about missing items",
        "One German handover summary each month for your approval",
      ],
      cta: "Ask about monthly help",
    },
    setup: {
      name: "Shop takeover setup",
      tag: "One-time",
      items: [
        "Organize your folders",
        "Agree on the checklist with your adviser",
        "Walk through the first handover together",
        "No automatic subscription afterwards",
      ],
      cta: "Ask about setup",
    },
    volumeNote:
      "More documents than agreed? We talk first and agree on any change in writing. There are no automatic extra fees.",
  },
  scope: {
    eyebrow: "Who does what",
    heading: "Clear roles. You stay in control.",
    intro: "Corely Office covers administrative organization and coordination.",
    columns: [
      {
        title: "Corely Office",
        items: [
          "Collect and organize documents against your adviser’s checklist",
          "Follow up about missing items in Vietnamese",
          "Prepare a German handover summary",
        ],
      },
      {
        title: "You, the owner",
        items: [
          "Decide what is shared",
          "Approve every handover before it is sent",
          "Keep your originals",
        ],
      },
      {
        title: "Your tax adviser",
        items: [
          "Bookkeeping and transaction coding",
          "Payroll",
          "Tax returns",
          "Tax and legal advice",
        ],
      },
    ],
    excluded:
      "Not included: transaction coding, bookkeeping decisions, payroll calculations, tax returns and individual tax or legal advice. These stay with your tax adviser.",
  },
  faq: {
    eyebrow: "Practical questions",
    heading: "Questions and answers",
    items: [
      {
        question: "What is Corely Office?",
        answer: [
          "A paperwork service run by people. We organize your monthly documents against your tax adviser’s checklist, follow up in Vietnamese and prepare a German summary for you to approve.",
        ],
      },
      {
        question: "Is it an app or a person?",
        answer: [
          "A person. Corely Office is a human-run service, not another app to install. You keep using the tools you already have.",
        ],
      },
      {
        question: "Who can join the pilot?",
        answer: [
          "Small business owners in Berlin, starting with nail salons. Restaurants and other small businesses in Germany can ask whether it fits. Availability depends on our capacity, and we will tell you openly.",
        ],
      },
      {
        question: "Does Corely Office replace my Steuerberater? Can I keep my POS?",
        answer: [
          "No, it does not replace your Steuerberater. Corely Office helps you organize documents according to your tax office’s list and reminds you about missing paperwork. You keep working with your Steuerberater on tax matters, and you keep your current POS and tools.",
        ],
      },
      {
        question: "What will I receive each month?",
        answer: [
          "Reminders in Vietnamese about missing documents and one German handover summary for your approval. ",
          { text: "See the sample handover", href: "#example" },
          ".",
        ],
      },
      {
        question: "What does it cost and what happens above the limit?",
        answer: [
          "Pilot pricing is shared on request and confirmed in writing before we start. If you have more documents than agreed, we talk first. There are no automatic extra fees. ",
          { text: "Request a call", href: "#contact" },
          ".",
        ],
      },
      {
        question: "Is tax advice included?",
        answer: [
          "No. Corely Office does not give tax or legal advice and does not do bookkeeping, payroll or tax returns. Your tax adviser remains responsible for those.",
        ],
      },
      {
        question: "Where do I send documents?",
        answer: [
          "Not through this website. After the introductory call we agree on how documents are shared. Originals stay in the system you and your adviser already use. Please do not send invoices or personnel documents by email or WhatsApp before then.",
        ],
      },
      {
        question: "Can you help when I take over a shop?",
        answer: [
          "Yes. The one-time setup helps you organize folders, agree on the checklist with your adviser and go through the first handover together.",
        ],
      },
    ],
  },
  contact: {
    eyebrow: "Contact",
    heading: "Request a 15-minute call",
    intro:
      "Email us or send a WhatsApp message with one way to reach you, your preferred language and, if you like, a good time to call. We reply to agree on a time.",
    warning: "Please share contact details only. Do not send invoices or personnel documents.",
    emailButton: "Email Corely Office",
    copyLabel: "Or copy the address:",
    copyButton: "Copy",
    copied: "Email address copied.",
    copyFailed: "Copying did not work. Please select the address and copy it.",
    noBooking: "Sending a message does not book a call. We reply to confirm a time.",
    whatsappButton: "Message us on WhatsApp",
    whatsappLabel: "WhatsApp:",
    whatsappText:
      "Hello Corely Office, I would like to request a 15-minute call.\nPreferred language:\nGood time to call (optional):",
    whatsappNote: "WhatsApp is run by Meta. Meta’s privacy terms apply to messages you send there.",
    privacy: [
      "We use your contact details only to reply to your request. Read the ",
      { text: "privacy notice", href: "/privacy" },
      ".",
    ],
    mail: {
      subject: {
        unsure: "Corely Office – call request",
        monthly: "Corely Office – call request (monthly help)",
        setup: "Corely Office – call request (shop takeover setup)",
      },
      body: "How to reach me (phone or email):\nPreferred language:\nGood time to call (optional):\n\nPlease do not attach invoices or personnel documents.",
    },
  },
  footer: {
    about:
      "Corely Office is a paperwork service from Corely, the connected open-source business apps.",
    home: "Corely home",
    privacy: "Privacy",
    terms: "Terms",
  },
};
