import {
  officeAmount,
  officeService,
  type MonthlyOfficeCopy,
  type OfficeCopy,
} from "../office-content";

// Needs native German review before release.
export const de: OfficeCopy = {
  meta: {
    title: "Büroservice auf Vietnamesisch in Deutschland – Corely Office",
    description:
      "Wir ordnen Belege nach der Liste Ihrer Steuerkanzlei und fragen auf Vietnamesisch nach, was fehlt. Sehen Sie ein Beispiel für ein Berliner Nagelstudio.",
    imageAlt:
      "Corely Office: monatliche Unterstützung bei Unterlagen auf Vietnamesisch für kleine Betriebe in Deutschland, mit einer beispielhaften deutschen Übergabeübersicht.",
  },
  chrome: {
    skipLink: "Zum Inhalt springen",
    homeLabel: "Corely Startseite",
    languageNav: "Sprache wählen",
  },
  hero: {
    eyebrow: "Corely Office · Pilot in Berlin",
    heading: "Büroservice auf Vietnamesisch für kleine Betriebe in Deutschland",
    lead: "Corely Office gleicht Ihre Belege mit der Liste Ihrer Steuerkanzlei ab, erinnert Sie auf Vietnamesisch an fehlende Unterlagen und erstellt eine deutsche Übergabeübersicht. Sie entscheiden, was verschickt wird.",
    primaryCta: "15-minütiges Gespräch anfragen",
    secondaryCta: "Beispiel ansehen",
    ctaNote:
      "Eine Anfrage ist noch kein bestätigter Termin. Wir melden uns per E-Mail oder Telefon, um eine Zeit abzustimmen.",
    facts: [
      "Ein Service von Menschen, keine weitere App",
      "Nachfragen auf Vietnamesisch, Übersicht auf Deutsch",
      "Sie geben frei, bevor etwas verschickt wird",
    ],
  },
  who: {
    eyebrow: "Für wen",
    heading: "Für Betriebe, die bereits eine Steuerkanzlei haben",
    problem:
      "Wer ein Nagelstudio führt, hat Lieferantenrechnungen im E-Mail-Postfach, den Kartenumsatzbericht in der Kasse und Quittungen in der Schublade – aber keine gemeinsame Liste, was der Steuerkanzlei noch fehlt. Rückfragen kommen auf Deutsch und werden oft erst spätabends gelesen.",
    pilot:
      "Wir starten mit einem kleinen Pilot für Betriebe in Berlin, zuerst mit Nagelstudios. Restaurants und andere kleine Betriebe in Deutschland können gern anfragen, ob es passt. Wenn wir noch nicht helfen können, sagen wir das offen.",
    takeover:
      "Sie übernehmen einen Laden? Wir helfen, die Unterlagen von Anfang an zu ordnen und mit Ihrer Kanzlei eine Checkliste abzustimmen.",
    remote: "Wir arbeiten telefonisch, per Nachricht und per E-Mail mit Ihnen zusammen.",
  },
  how: {
    eyebrow: "So funktioniert es",
    heading: "Vier Schritte, jeden Monat",
    steps: [
      {
        title: "Checkliste abstimmen",
        text: "Grundlage sind die Unterlagenliste Ihrer Steuerkanzlei und der Kanal, über den Sie erreichbar sein möchten: Telefon, E-Mail oder Messenger.",
      },
      {
        title: "Abgleichen und nachfragen",
        text: "Wir gleichen Ihre Unterlagen mit der Liste ab und erinnern Sie auf Vietnamesisch an fehlende Belege.",
      },
      {
        title: "Deutsche Übersicht erstellen",
        text: "Wir erstellen eine kurze deutsche Übergabeübersicht: was vollständig ist und was noch offen ist.",
      },
      {
        title: "Sie geben frei",
        text: "Sie prüfen die Übersicht und senden sie selbst an Ihre Kanzlei oder beauftragen uns ausdrücklich mit der Abstimmung.",
      },
    ],
    note: "Ihre Originale bleiben in dem System, das Sie und Ihre Kanzlei bereits nutzen. Für den Pilot müssen Sie keine neue Corely-Software kaufen.",
  },
  example: {
    eyebrow: "Das Ergebnis",
    heading: "Was Sie jeden Monat erhalten",
    label: "Fiktives Beispiel",
    intro: "Fiktive Daten. Kein echter Betrieb, kein laufender Prozess und keine Kundenbewertung.",
    ownerLabel: "Für Sie, auf Vietnamesisch",
    adviserLabel: "Für die Kanzlei, auf Deutsch",
    statusHeading: "Status November",
    statuses: [
      { label: "Bei Corely Office eingegangen", value: "22 von 24 Unterlagen", state: "open" },
      { label: "Von Ihnen freigegeben", value: "Noch nicht", state: "open" },
      { label: "An die Kanzlei gesendet", value: "Nein", state: "open" },
      { label: "Von der Kanzlei bestätigt", value: "Nein", state: "open" },
    ],
    note: "Als „eingegangen“ zählt eine Unterlage erst, wenn wir sie geprüft haben. Ein Upload allein reicht nicht. Jeder Status wird getrennt festgehalten.",
  },
  offer: {
    eyebrow: "Leistungen",
    heading: "Leistungen und Kosten",
    intro:
      "Pilotpreise nennen wir auf Anfrage. Umfang und Preis bestätigen wir schriftlich, bevor es losgeht. Ohne Online-Kauf und ohne automatisches Abo.",
    priceOnRequest: "Pilotpreis anfragen",
    monthly: {
      name: "Monatliche Unterstützung bei Unterlagen",
      tag: "Hauptangebot",
      items: [
        "Ein Standort und eine Steuerkanzlei",
        "Eine vereinbarte Anzahl digitaler Unterlagen pro Monat",
        "Nachfragen zu fehlenden Belegen auf Vietnamesisch",
        "Eine deutsche Übergabeübersicht pro Monat zur Freigabe",
      ],
      cta: "Monatliche Unterstützung anfragen",
    },
    setup: {
      name: "Einrichtung bei Ladenübernahme",
      tag: "Einmalig",
      items: [
        "Ordner und Ablage strukturieren",
        "Checkliste mit Ihrer Kanzlei abstimmen",
        "Die erste Übergabe gemeinsam durchgehen",
        "Kein automatisches Abo im Anschluss",
      ],
      cta: "Einrichtung anfragen",
    },
    volumeNote:
      "Mehr Unterlagen als vereinbart? Wir sprechen vorher mit Ihnen und vereinbaren Änderungen schriftlich. Es gibt keine automatischen Zusatzgebühren.",
  },
  scope: {
    eyebrow: "Wer macht was",
    heading: "Klare Rollen. Sie behalten die Kontrolle.",
    intro: "Corely Office übernimmt die organisatorische Ordnung und Abstimmung Ihrer Unterlagen.",
    columns: [
      {
        title: "Corely Office",
        items: [
          "Unterlagen nach der Checkliste der Kanzlei sammeln und ordnen",
          "Auf Vietnamesisch an fehlende Belege erinnern",
          "Eine deutsche Übergabeübersicht erstellen",
        ],
      },
      {
        title: "Sie",
        items: [
          "Entscheiden, was geteilt wird",
          "Jede Übergabe vor dem Versand freigeben",
          "Ihre Originale behalten",
        ],
      },
      {
        title: "Ihre Steuerkanzlei",
        items: [
          "Buchhaltung und Kontierung",
          "Lohnabrechnung",
          "Steuererklärungen",
          "Steuer- und Rechtsberatung",
        ],
      },
    ],
    excluded:
      "Nicht enthalten: Kontierung von Buchungen, buchhalterische Entscheidungen, Lohnabrechnung, Steuererklärungen sowie individuelle Steuer- oder Rechtsberatung. Dafür bleibt Ihre Steuerkanzlei zuständig.",
  },
  faq: {
    eyebrow: "Praktische Fragen",
    heading: "Fragen und Antworten",
    items: [
      {
        question: "Was ist Corely Office?",
        answer: [
          "Ein Büroservice, den Menschen erledigen. Wir ordnen Ihre monatlichen Unterlagen nach der Checkliste Ihrer Steuerkanzlei, fragen auf Vietnamesisch nach und erstellen eine deutsche Übersicht zur Freigabe.",
        ],
      },
      {
        question: "Ist das eine App oder eine Person?",
        answer: [
          "Eine Person. Corely Office ist ein Service, keine weitere App. Sie arbeiten mit Ihren bisherigen Werkzeugen weiter.",
        ],
      },
      {
        question: "Wer kann am Pilot teilnehmen?",
        answer: [
          "Kleine Betriebe in Berlin, zunächst Nagelstudios. Restaurants und andere kleine Betriebe in Deutschland können anfragen. Ob wir helfen können, hängt von unserer Kapazität ab – das sagen wir Ihnen offen.",
        ],
      },
      {
        question: "Ersetzt Corely Office meine Steuerberatung? Kann ich meine Kasse behalten?",
        answer: [
          "Nein, Corely Office ersetzt Ihre Steuerberatung nicht. Wir helfen Ihnen, Belege nach der Liste Ihrer Steuerkanzlei zu ordnen, und erinnern an fehlende Unterlagen. Bei steuerlichen Fragen arbeiten Sie weiter mit Ihrer Steuerberatung. Auch Ihre Kasse und Ihre bisherigen Werkzeuge bleiben.",
        ],
      },
      {
        question: "Was erhalte ich jeden Monat?",
        answer: [
          "Erinnerungen auf Vietnamesisch zu fehlenden Unterlagen und eine deutsche Übergabeübersicht zur Freigabe. ",
          { text: "Zum Beispiel", href: "#example" },
          ".",
        ],
      },
      {
        question: "Was kostet es und was passiert über dem vereinbarten Umfang?",
        answer: [
          "Pilotpreise nennen wir auf Anfrage und bestätigen sie vor dem Start schriftlich. Bei mehr Unterlagen als vereinbart sprechen wir vorher mit Ihnen. Es gibt keine automatischen Zusatzgebühren. ",
          { text: "Gespräch anfragen", href: "#contact" },
          ".",
        ],
      },
      {
        question: "Ist Steuerberatung enthalten?",
        answer: [
          "Nein. Corely Office leistet keine Steuer- oder Rechtsberatung und übernimmt weder Buchhaltung noch Lohnabrechnung oder Steuererklärungen. Dafür bleibt Ihre Steuerkanzlei zuständig.",
        ],
      },
      {
        question: "Wohin schicke ich meine Unterlagen?",
        answer: [
          "Nicht über diese Website. Nach dem Kennenlerngespräch vereinbaren wir, wie Unterlagen geteilt werden. Originale bleiben in dem System, das Sie und Ihre Kanzlei bereits nutzen. Bitte senden Sie vorher keine Rechnungen oder Personalunterlagen per E-Mail oder WhatsApp.",
        ],
      },
      {
        question: "Helfen Sie auch bei einer Ladenübernahme?",
        answer: [
          "Ja. Die einmalige Einrichtung hilft beim Ordnen der Ablage, beim Abstimmen der Checkliste mit Ihrer Kanzlei und bei der ersten gemeinsamen Übergabe.",
        ],
      },
    ],
  },
  contact: {
    eyebrow: "Kontakt",
    heading: "15-minütiges Gespräch anfragen",
    intro:
      "Schreiben Sie uns per E-Mail oder WhatsApp, wie wir Sie erreichen, in welcher Sprache Sie sprechen möchten und gern eine passende Uhrzeit. Wir melden uns, um einen Termin abzustimmen.",
    warning: "Bitte nur Kontaktdaten senden. Keine Rechnungen oder Personalunterlagen.",
    emailButton: "E-Mail an Corely Office",
    copyLabel: "Oder Adresse kopieren:",
    copyButton: "Kopieren",
    copied: "E-Mail-Adresse kopiert.",
    copyFailed: "Kopieren hat nicht funktioniert. Bitte markieren und kopieren Sie die Adresse.",
    noBooking:
      "Eine Nachricht ist noch keine Terminbuchung. Wir antworten, um eine Zeit zu bestätigen.",
    whatsappButton: "Nachricht per WhatsApp",
    whatsappLabel: "WhatsApp:",
    whatsappText:
      "Hallo Corely Office, ich möchte ein 15-minütiges Gespräch anfragen.\nBevorzugte Sprache:\nPassende Uhrzeit (optional):",
    whatsappNote:
      "WhatsApp wird von Meta betrieben. Für Nachrichten dort gelten die Datenschutzbestimmungen von Meta.",
    privacy: [
      "Wir verwenden Ihre Kontaktdaten nur, um Ihre Anfrage zu beantworten. Zur ",
      { text: "Datenschutzerklärung", href: "/privacy" },
      " (auf Englisch).",
    ],
    mail: {
      subject: {
        unsure: "Corely Office – Gesprächsanfrage",
        monthly: "Corely Office – Gesprächsanfrage (monatliche Unterstützung)",
        setup: "Corely Office – Gesprächsanfrage (Ladenübernahme)",
      },
      body: "Erreichbar unter (Telefon oder E-Mail):\nBevorzugte Sprache:\nPassende Uhrzeit (optional):\n\nBitte keine Rechnungen oder Personalunterlagen anhängen.",
    },
  },
  footer: {
    about:
      "Corely Office ist ein Büroservice von Corely, den verbundenen Open-Source-Business-Apps.",
    home: "Corely Startseite",
    privacy: "Datenschutz",
    terms: "Nutzungsbedingungen",
    legalLanguageNote: "Datenschutzerklärung und Nutzungsbedingungen sind auf Englisch.",
  },
};

const { cash, card, expense, checked, documents } = officeService.monthlyExample;
const amount = (value: number) => officeAmount("de", value);
const rate = `${amount(officeService.monthlyStartingPrice)} im Monat`;
const price = `ab ${rate}`;

export const deMonthly: MonthlyOfficeCopy = {
  meta: {
    title: `Monatliche Buchhaltung in Deutschland ${price} | Corely Office`,
    description: `Monatliche Buchhaltung ${price}. Senden Sie uns Ihre Belege, prüfen Sie die Übersicht und geben Sie sie dann weiter. Für Betriebe in ganz Deutschland.`,
    imageAlt: `Corely Office · Monatliche Buchhaltung in Deutschland ${price}`,
  },
  eyebrow: "Corely Office · Hilfe auf Vietnamesisch",
  heading: "Monatliche Buchhaltung in Deutschland",
  price,
  lead: "Sie schicken uns Ihre Belege. Wir erfassen Einnahmen und Ausgaben und sagen Ihnen auf Vietnamesisch, was fehlt. Sie prüfen die Übersicht vor der Weitergabe an Ihre Steuerkanzlei.",
  priceNote: `${amount(officeService.monthlyStartingPrice)} ist der Einstiegspreis.`,
  terms:
    "Sie erhalten vor Beginn ein Angebot für den Monat. Steuererklärungen und Leistungen Ihrer Steuerkanzlei kosten extra.",
  exampleLink: "Mais Beispiel ansehen",
  location: "Betriebe in ganz Deutschland können den Service anfragen.",
  how: {
    eyebrow: "Vorschau auf den Ablauf in Corely",
    heading: "Wie hilft Ihnen Corely?",
    steps: [
      {
        title: "Belege senden",
        text: "Nach der Anmeldung öffnen Sie Corely und schicken eine Anfrage mit einem Belegfoto oder einer Verkaufsdatei. Schreiben Sie gerne auf Vietnamesisch.",
      },
      {
        title: "Corely prüft",
        text: "Corely liest die Belege und erfasst Einnahmen und Ausgaben. Eine zuständige Person prüft die Angaben und sagt Ihnen, welche Belege fehlen.",
      },
      {
        title: "Prüfen und weitergeben",
        text: "In Ihrem Corely-Konto sehen Sie die Beträge und fehlenden Belege. Wenn alles stimmt, geben Sie die deutsche Übersicht frei und schicken sie Ihrer Steuerkanzlei.",
      },
    ],
    note: "Corely gibt Ihre Unterlagen erst mit Ihrer Zustimmung weiter.",
  },
  documentChannel:
    "Im aktuellen Service vereinbaren Sie zu Beginn mit Corely, wie Sie Ihre Belege einreichen.",
  example: {
    heading: `${amount(cash + card)} Umsatz. Warum sind nur ${amount(cash - expense)} mehr in der Kasse?`,
    label: "Beispiel · Mais Geschäft",
    owner: "Mai schreibt in Corely",
    reply: "Corely antwortet",
    ownerExplanation: `Mai hat ${amount(cash)} bar und ${amount(card)} per Karte eingenommen. Sie hat ${amount(expense)} aus der Kasse für einen Einkauf genommen. Deshalb sind ${amount(cash - expense)} mehr in der Kasse.`,
    table: "Heute",
    amounts: [
      "Bar bezahlt",
      "Einkauf bar bezahlt",
      "Zusätzliches Bargeld in der Kasse",
      "Mit Karte bezahlt",
    ],
    missing: `Ein Beleg fehlt. Mai soll das Foto vom Einkauf über ${amount(expense)} in Corely nachreichen.`,
    handover: "Was sehen Sie am Monatsende?",
    snapshot: [
      `${checked} von ${documents} Belegen wurden geprüft.`,
      `Der Einkaufsbeleg über ${amount(expense)} fehlt noch.`,
      "Sie haben die Übersicht noch nicht freigegeben. Ihre Steuerkanzlei hat sie noch nicht erhalten.",
    ],
    german: "Deutsches Muster ansehen",
    details: "Details ansehen",
    statuses: [
      { label: "Eingegangen", value: `${checked} von ${documents} Belegen`, state: "open" },
      { label: "Geprüft", value: `${checked} eingegangene Belege`, state: "done" },
      { label: "Freigabe durch Sie", value: "Offen", state: "open" },
      { label: "An die Steuerkanzlei gesendet", value: "Ausstehend", state: "open" },
      { label: "Eingang bei der Kanzlei bestätigt", value: "Ausstehend", state: "open" },
    ],
  },
  offer: {
    heading: "Was kostet es im Monat?",
    intro: "Für ein kleines Geschäft mit wenigen Belegen. Den Umfang vereinbaren wir vorher.",
    items: [
      "Wir prüfen die Belege und erfassen die vereinbarten Einnahmen und Ausgaben.",
      "Wir helfen Ihnen beim Kassenbuch für die vereinbarten Bargeldeinnahmen und -ausgaben.",
      "Wir sagen Ihnen auf Vietnamesisch, welche Belege fehlen.",
      "Wir bereiten jeden Monat eine deutsche Übersicht vor, die Sie freigeben.",
    ],
    moreQuestion: "Was passiert, wenn diesen Monat mehr Belege anfallen?",
    moreAnswer:
      "Wir fragen zuerst nach. Der Preis ändert sich erst mit Ihrer schriftlichen Zustimmung.",
    quoteQuestion: "Wie erfahre ich den Preis für mein Geschäft?",
    quoteAnswer:
      "Sagen Sie uns, was Sie verkaufen, ungefähr wie viele Belege pro Monat anfallen und wie Ihre Kundschaft bezahlt. Eine Schätzung reicht. Wir beginnen erst nach Ihrer schriftlichen Zustimmung.",
    whatsapp: "Preis für mein Geschäft per WhatsApp anfragen",
    setup: "Hilfe bei einer Geschäftsübernahme",
    setupQuote: "Separates Angebot anfragen",
  },
  faq: {
    eyebrow: "",
    heading: "Häufige Fragen",
    items: [
      {
        question: "Kann ich den Service ohne Deutschkenntnisse nutzen?",
        answer: [
          "Ja. Sie können auf Vietnamesisch fragen. Wir erklären, was fehlt, und bereiten eine deutsche Übersicht für Ihre Steuerkanzlei vor.",
        ],
      },
      {
        question: "Was ist bei mehreren hundert kleinen Online-Bestellungen im Monat?",
        answer: [
          "Nennen Sie uns die Plattform, die ungefähre Anzahl der Bestellungen und ob viele zurückgehen. Wir prüfen, ob sich Ihr Verkaufsexport nutzen lässt, und nennen den Monatspreis. Für die Anfrage brauchen Sie keine einzelnen Rechnungen zu schicken.",
        ],
      },
      {
        question: "Was, wenn ich noch keine Steuerkanzlei habe?",
        answer: [
          "Sie können trotzdem nach dem Preis fragen. Wir erklären, welche Arbeit vorab möglich ist. Im ",
          {
            text: "vietnamesischen Handbuch finden Sie Tipps zur Suche und deutsche Musterbriefe",
            href: "/vi/so-tay",
          },
          ".",
        ],
      },
      {
        question: `Sind Steuererklärungen in den ${amount(officeService.monthlyStartingPrice)} enthalten?`,
        answer: [
          "Nein. Der Preis gilt für die vereinbarte Arbeit mit Corely. Ihre Steuerkanzlei berechnet Steuererklärungen und Steuerberatung separat.",
        ],
      },
      {
        question: "Wie hilft Corely beim Kassenbuch?",
        answer: [
          "Im Kassenbuch halten Sie Bargeldeinnahmen und -ausgaben täglich mit den zugehörigen Belegen fest. Beim Kassensturz vergleichen Sie den erfassten Kassenbestand mit dem tatsächlich gezählten Bargeld. Wir vereinbaren mit Ihnen, wobei Corely Sie unterstützt.",
        ],
      },
      {
        question: "Wer prüft die Beträge?",
        answer: [
          "Software hilft, die Belege zu lesen. Eine zuständige Person prüft die Angaben. Wenn etwas falsch ist, lassen Sie es vor der Weitergabe prüfen.",
        ],
      },
      {
        question: "Kann ich Belegfotos per WhatsApp schicken?",
        answer: [
          "WhatsApp und E-Mail dienen hier nur Fragen zum Service. Nach der Anmeldung erklären wir Ihnen, wo Sie Ihre Belege einreichen.",
        ],
      },
    ],
  },
  contact: {
    heading: "Fragen Sie gerne auf Vietnamesisch",
    email: "Ha eine E-Mail schreiben",
    whatsapp: "Ha auf WhatsApp schreiben",
    warning:
      "Für eine Preisanfrage brauchen Sie kein Konto. Senden Sie bitte keine Belege oder Kontoauszüge per WhatsApp oder E-Mail.",
    call: "15-minütiges Gespräch anfragen",
    inquiry: {
      subject: "Preisanfrage zur monatlichen Buchhaltung in Deutschland",
      message: `Hallo Ha, ich interessiere mich für die Buchhaltung ${price}. Was brauchen Sie von mir?`,
    },
    setupInquiry:
      "Hallo Ha, ich möchte ein Angebot für Hilfe bei einer Geschäftsübernahme. Welche Angaben brauchen Sie?",
  },
  footer: "Corely Office · Monatliche Buchhaltung für kleine Geschäfte in Deutschland. Vorschau.",
};
