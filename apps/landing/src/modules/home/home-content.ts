interface AppPreview {
  name: string;
  icon: string;
  lead: string;
  items: string[];
  workflow: string;
}

interface Workflow {
  label: string;
  steps: [icon: string, title: string, description: string][];
}

interface TeamPreview {
  title: string;
  items: string[];
}

export const appDetails: Readonly<Record<string, AppPreview | undefined>> = {
  customers: {
    name: "Customers",
    icon: "users",
    lead: "Keep your customer context close to the work.",
    items: [
      "Bring customer and contact information into one working context.",
      "Link the people you work with to relevant documents and invoices.",
      "Start with the details your team actually needs.",
    ],
    workflow: "Customer details → prepare an invoice → review the draft",
  },
  invoices: {
    name: "Invoices",
    icon: "invoice",
    lead: "Make invoicing part of a connected workflow.",
    items: [
      "Prepare invoice information using the relevant customer context.",
      "Keep draft, issued, and payment-related work understandable.",
      "Discuss numbering, document templates, and local requirements during setup.",
    ],
    workflow: "Customer → invoice draft → review and issue",
  },
  expenses: {
    name: "Expenses",
    icon: "receipt",
    lead: "Give receipts and expense information a clearer home.",
    items: [
      "Bring expense records and their supporting documents together.",
      "Agree on the information your team needs to capture.",
      "Define approval rules and exceptions before connecting the process.",
    ],
    workflow: "Receipt → expense record → review",
  },
  booking: {
    name: "Booking",
    icon: "calendar",
    lead: "Connect the appointment to the rest of the work.",
    items: [
      "Organize bookings around the people and resources involved.",
      "Keep useful customer context close to the appointment.",
      "Choose the follow-up steps that fit your service business.",
    ],
    workflow: "Booking request → confirm availability → prepare the visit",
  },
  approvals: {
    name: "Approvals",
    icon: "check-square",
    lead: "Make the next decision clear.",
    items: [
      "Define who should review a request and what information they need.",
      "Agree on exceptions and escalation before introducing automation.",
      "Keep human review for decisions that need it.",
    ],
    workflow: "Request → prepare supporting information → authorized review",
  },
  documents: {
    name: "Documents",
    icon: "folder",
    lead: "Keep documents with the work they support.",
    items: [
      "Connect supporting files to the relevant business records.",
      "Agree on document ownership, access, and retention during setup.",
      "Plan templates and document workflows around your actual process.",
    ],
    workflow: "Business record → supporting document → next action",
  },
};

export const workflows: Readonly<Record<string, Workflow | undefined>> = {
  client: {
    label: "Customer to invoice",
    steps: [
      ["users", "Start with the customer", "Use the relevant customer details."],
      ["sparkles", "Prepare the invoice draft", "Bring the information together."],
      ["check-square", "Review before sending", "You approve the next step."],
    ],
  },
  requests: {
    label: "Request to decision",
    steps: [
      ["clipboard", "Capture the request", "Collect the details in one place."],
      ["sparkles", "Prepare the review", "Summarize what the reviewer needs."],
      ["check-square", "Make the decision", "An authorized person approves."],
    ],
  },
  booking: {
    label: "Booking to follow-up",
    steps: [
      ["calendar", "Start with the booking", "Keep the appointment context."],
      ["folder", "Prepare for the visit", "Connect the relevant information."],
      ["check-square", "Review the follow-up", "Choose what happens next."],
    ],
  },
};

export const growth: Readonly<Record<string, TeamPreview | undefined>> = {
  solo: {
    title: "One person. One useful starting point.",
    items: [
      "Start with customers, invoices, or bookings.",
      "Choose the setup that fits your technical comfort.",
      "Add collaborators when your business needs them.",
    ],
  },
  small: {
    title: "Connect the work, not more subscriptions.",
    items: [
      "Bring a recurring team workflow into one place.",
      "Agree on responsibilities and review steps.",
      "Get practical help with setup and migration.",
    ],
  },
  growing: {
    title: "A better fit for a more complex team.",
    items: [
      "Plan roles, integrations, and workflow exceptions.",
      "Adapt Corely around your internal processes.",
      "Choose who runs the system and supports your team.",
    ],
  },
};
