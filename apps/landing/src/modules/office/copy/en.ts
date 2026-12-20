import {
  officeAmount,
  officeService,
  type MonthlyOfficeCopy,
  type OfficeCopy,
} from "../office-content";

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

const { cash, card, expense, checked, documents } = officeService.monthlyExample;
const amount = (value: number) => officeAmount("en", value);
const rate = `${amount(officeService.monthlyStartingPrice)}/month`;
const price = `from ${rate}`;

export const enMonthly: MonthlyOfficeCopy = {
  meta: {
    title: `Monthly bookkeeping in Germany ${price} | Corely Office`,
    description: `Monthly bookkeeping ${price}. Send your receipts, review the summary in Vietnamese and approve it before sharing. For shops across Germany.`,
    imageAlt: `Corely Office · Monthly bookkeeping in Germany ${price}`,
  },
  eyebrow: "Corely Office · Help in Vietnamese",
  heading: "Monthly bookkeeping in Germany",
  price,
  lead: "Send us your receipts. We record money in and money out and tell you in Vietnamese what’s missing. You check the summary before it goes to your tax adviser.",
  priceNote: `${amount(officeService.monthlyStartingPrice)} is the starting price.`,
  terms:
    "Corely quotes a monthly fee before work begins. Tax returns and your tax adviser’s fees are separate.",
  exampleLink: "See Mai’s example",
  location: "Shops anywhere in Germany can ask about the service.",
  how: {
    eyebrow: "Preview how Corely will work",
    heading: "How does Corely help?",
    steps: [
      {
        title: "Send your paperwork",
        text: "After signing up, open Corely and send a request with receipt photos or a sales file. You can write in Vietnamese.",
      },
      {
        title: "Corely checks it",
        text: "Corely reads the receipts and records money in and out. A person checks the amounts and tells you which documents are missing.",
      },
      {
        title: "Review and send",
        text: "Open your Corely account to see the amounts and missing paperwork. When everything looks right, approve the German summary and send it to your tax adviser.",
      },
    ],
    note: "Corely waits for your approval before sharing anything.",
  },
  documentChannel:
    "With the current service, you and Corely agree upfront on how to share your paperwork.",
  example: {
    heading: `Sales were ${amount(cash + card)}. Why is there only ${amount(cash - expense)} more in the till?`,
    label: "Illustrative example · Mai’s shop",
    owner: "Mai writes in Corely",
    reply: "Corely replies",
    ownerExplanation: `Mai took ${amount(cash)} in cash and ${amount(card)} by card. She spent ${amount(expense)} from the till on supplies, so the cash in the till went up by ${amount(cash - expense)}.`,
    table: "Today",
    amounts: [
      "Customers paid in cash",
      "Supplies paid for in cash",
      "Increase in cash in the till",
      "Customers paid by card",
    ],
    missing: `One document is missing. Mai needs to send a photo of the ${amount(expense)} receipt in Corely.`,
    handover: "What do you see at the end of the month?",
    snapshot: [
      `${checked} of ${documents} documents checked.`,
      `The ${amount(expense)} receipt for supplies is still missing.`,
      "You haven’t approved the summary yet. It hasn’t gone to your tax adviser.",
    ],
    german: "See the German sample",
    details: "See details",
    statuses: [
      { label: "Received", value: `${checked} of ${documents} documents`, state: "open" },
      { label: "Checked", value: `All ${checked} received documents`, state: "done" },
      { label: "Owner approval", value: "Pending", state: "open" },
      { label: "Sent to tax adviser", value: "Pending", state: "open" },
      { label: "Tax adviser acknowledged", value: "Pending", state: "open" },
    ],
  },
  offer: {
    heading: "How much does it cost each month?",
    intro: "For one small shop with a small amount of paperwork. We agree on the volume upfront.",
    items: [
      "Check receipts and record the money in and out we agreed to cover.",
      "Help with your cash book (Kassenbuch) for the cash receipts and expenses we agree to cover.",
      "Tell you in Vietnamese if paperwork is missing.",
      "Prepare a German summary each month for you to approve.",
    ],
    moreQuestion: "What if I have more receipts this month?",
    moreAnswer: "Corely asks first. The fee changes only once you agree in writing.",
    quoteQuestion: "How can I get a price for my shop?",
    quoteAnswer:
      "Tell us what you sell, roughly how many receipts you have each month and how customers usually pay. An estimate is fine. Corely starts work once you agree in writing.",
    whatsapp: "Ask for a price for my shop on WhatsApp",
    setup: "Help taking over a shop",
    setupQuote: "Ask for a separate quote",
  },
  faq: {
    eyebrow: "",
    heading: "Questions you may have",
    items: [
      {
        question: "Can I use the service if I don’t speak German?",
        answer: [
          "Yes. Ask in Vietnamese. Corely explains what’s missing and prepares a German summary for you to send.",
        ],
      },
      {
        question: "What if I sell clothes online and get hundreds of small orders a month?",
        answer: [
          "Tell us where you sell, about how many orders you get and whether you get many returns. We’ll check if we can use your sales export and quote a monthly fee. You don’t need to send individual receipts to ask for a price.",
        ],
      },
      {
        question: "What if I don’t have a tax adviser yet?",
        answer: [
          "You can still ask for a price. We’ll explain what we can do first. Our ",
          {
            text: "Vietnamese handbook explains how to look for an adviser and includes sample letters in German",
            href: "/vi/so-tay",
          },
          ".",
        ],
      },
      {
        question: `Does ${amount(officeService.monthlyStartingPrice)} include tax returns?`,
        answer: [
          "No. The price covers the work you agree on with Corely. Your tax adviser quotes separately for returns and tax advice.",
        ],
      },
      {
        question: "How does Corely help with the cash book (Kassenbuch)?",
        answer: [
          "Use the cash book to record cash in and out each day and keep the receipts with the entries. At closing, compare the recorded balance with the cash you count. We’ll agree which parts Corely will help you with.",
        ],
      },
      {
        question: "Who checks the amounts?",
        answer: [
          "Software helps read receipts. A person checks the amounts. If something looks wrong, ask for a check before you send the summary.",
        ],
      },
      {
        question: "Can I send receipt photos on WhatsApp?",
        answer: [
          "Use these WhatsApp and email links to ask about the service. After you sign up, we’ll show you where to share your paperwork.",
        ],
      },
    ],
  },
  contact: {
    heading: "Feel free to ask in Vietnamese",
    email: "Email Ha",
    whatsapp: "Message Ha on WhatsApp",
    warning:
      "You can ask for a price without an account. Please keep receipts and bank statements out of WhatsApp and email.",
    call: "Request a 15-minute call",
    inquiry: {
      subject: "Price inquiry for monthly bookkeeping in Germany",
      message: `Hi Ha, I’d like to ask about bookkeeping ${price}. What do you need to know about my shop?`,
    },
    setupInquiry: "Hi Ha, I’d like a quote for help taking over a shop. What do you need to know?",
  },
  footer: "Corely Office · Monthly bookkeeping for small shops in Germany. Preview.",
};
