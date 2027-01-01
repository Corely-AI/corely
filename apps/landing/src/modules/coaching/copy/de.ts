import type { CoachingCopy } from "../coaching-copy";

const copy: CoachingCopy = {
  meta: {
    title: "Corely für Coaches – bezahlt, unterschrieben, vorbereitet.",
    description:
      "Coaching-Termine, die bezahlt, unterschrieben und vorbereitet sind, bevor Sie sich treffen. Buchung mit Stripe, Vertragsunterzeichnung, Vorbereitungs- und Nachbereitungsfragebögen und eine Akte pro Klient.",
  },
  hero: {
    eyebrow: "Corely für Coaches",
    titleLine1: "Bezahlt, unterschrieben, vorbereitet.",
    titleLine2: "Bevor Sie sich treffen.",
    lead: "Ihr Klient bucht und bezahlt, unterschreibt die Vereinbarung und füllt die Vorbereitung aus. Sie starten mit Kontext. Die Nachbereitung folgt automatisch, und jedes Dokument bleibt in der Akte des Klienten.",
    primaryCta: "Frühen Zugang anfragen",
    secondaryCta: "Ablauf ansehen",
    audience:
      "Für Coaches, Beraterinnen und Experten, die Klienten in einzelnen Terminen oder langen Programmen begleiten.",
  },
  preview: {
    label: "Illustratives Coaching-Mandat, kein Live-Produkt-Screenshot",
    kicker: "Coaching-Mandat",
    title: "Führungscoaching · Sitzung 1",
    time: "Donnerstag, 10:00 · 60 Minuten",
    status: "Bereit für die Sitzung",
    timeline: [
      "Über Stripe bezahlt",
      "Vereinbarung unterschrieben",
      "Vorbereitung eingereicht",
      "Meeting-Link versendet",
      "Nachbereitung 20 Min. nach der Sitzung fällig",
    ],
    done: "erledigt",
    next: "als Nächstes",
    aiLead: "Bevor Sie beginnen:",
    aiText:
      "Der Klient möchte am Delegieren arbeiten und hat eine Zusage vom letzten Monat erwähnt.",
    caption: "Illustratives Beispiel. Namen und Zeiten sind Platzhalter.",
  },
  workflow: {
    eyebrow: "Ein Ablauf, von der Buchung bis zur Nachbereitung",
    titleLine1: "Die Verwaltung rund um eine Sitzung,",
    titleLine2: "in der richtigen Reihenfolge erledigt.",
    body: [
      "Jeder Schritt wartet auf den vorherigen. Kein Meeting-Link vor Zahlung und Unterschrift. Kein fester Termin, bevor der Vertrag unterschrieben ist.",
      "Legen Sie Vereinbarung, Fragebögen, Zeitpunkte und Meeting-Link einmal fest. Corely führt bei jeder Buchung denselben Ablauf aus.",
    ],
    stepLabel: "Schritt {n}",
    steps: [
      {
        title: "Der Klient bucht und bezahlt.",
        description:
          "Klienten wählen einen freien Termin und bezahlen über Stripe Checkout. Der Termin wird reserviert, bis die Buchung abgeschlossen ist, sodass ihn niemand doppelt belegen kann.",
        detail: "Buchung · Stripe Checkout",
      },
      {
        title: "Rechnung und Vertrag folgen.",
        description:
          "Mit der Zahlung wird die Rechnung erstellt und Ihre Vereinbarung zur Unterschrift versendet. Die Sitzung ist erst bestätigt, wenn der Klient unterschreibt. Läuft die Frist ab, wird der Termin freigegeben und die Zahlung erstattet.",
        detail: "Rechnungen · Corely Sign",
      },
      {
        title: "Die Vorbereitung kommt rechtzeitig.",
        description:
          "Ihr Vorbereitungsfragebogen wird zu dem Zeitpunkt versendet, den Sie wählen, etwa am Vortag. Die Antworten werden als PDF für den zuständigen Coach gespeichert.",
        detail: "Ihre Fragen · Ihr Zeitplan",
      },
      {
        title: "Der Meeting-Link kommt zuletzt.",
        description:
          "Bezahlt, unterschrieben und vorbereitet: Sobald der Fragebogen eingereicht ist, erhält der Klient den Link zum Online-Meeting.",
        detail: "Ihre Meeting-URL",
      },
      {
        title: "Die Nachbereitung folgt der Sitzung.",
        description:
          "Schließen Sie die Sitzung ab und halten Sie eine private Notiz fest. Der Nachbereitungsfragebogen wird nach der von Ihnen festgelegten Wartezeit versendet, zum Beispiel nach 20 Minuten.",
        detail: "Private Notizen · Einstellbare Wartezeit",
      },
      {
        title: "Alles bleibt beim Klienten.",
        description:
          "Jeder Klient hat eine Coaching-Akte im CRM, sichtbar für den zuständigen Coach. Klienten können Rechnung, unterschriebene Vereinbarung, Vorbereitung und Nachbereitung als ein PDF-Paket herunterladen.",
        detail: "CRM-Akte · PDF-Paket",
      },
    ],
  },
  privacy: {
    eyebrow: "Für das Vertrauen Ihrer Klienten",
    title: "Standardmäßig privat.",
    items: [
      {
        title: "Nur der zuständige Coach.",
        description:
          "Coaching-Verlauf, Vorbereitungs- und Nachbereitungsantworten eines Klienten sind auf Ihren Arbeitsbereich und den zuständigen Coach beschränkt.",
      },
      {
        title: "KI, die sich auf die Akte stützt.",
        description:
          "Lassen Sie sich zusammenfassen, worüber ein Klient gesprochen oder was er zugesagt hat. Die Zusammenfassung liest nur die mit diesem Mandat verknüpften Dokumente und nur für einen berechtigten Coach.",
      },
    ],
  },
  requested: {
    eyebrow: "Von Coaches mitgestaltet",
    title: "Mehr als eine einzelne Sitzung.",
    body: "Diese drei Funktionen haben sich Coaches gewünscht. Sie bauen auf demselben Coaching-Ablauf auf, und Sie entscheiden, welche Sie nutzen.",
    items: [
      {
        title: "Programme über viele Sitzungen",
        description:
          "Eine Zahlung und eine Vereinbarung gelten für ein Programm mit bis zu 52 Sitzungen. Nach der Unterschrift werden die Sitzungen zur gleichen Uhrzeit gebucht, alle ein bis vier Wochen. Vor- und Nachbereitung wiederholen sich für jede Sitzung.",
      },
      {
        title: "KI für Ihre Klienten",
        description:
          "Klienten können Fragen zu ihrem eigenen Coaching-Verlauf stellen. Die Antworten nutzen nur ihre Termine und ihre eigenen Fragebogen-Antworten und nennen die Sitzungen, aus denen sie stammen. Ihre privaten Notizen sind nie enthalten.",
      },
      {
        title: "Übersetzungen aus der Community",
        description:
          "Teilen Sie einen Link, über den Ihre Community Übersetzungen der Coaching-Ansichten und Klientenseiten vorschlägt. In Ihrem Arbeitsbereich erscheint nichts, bevor Sie es freigeben.",
      },
    ],
  },
  faq: {
    title: "Fragen von Coaches.",
    items: [
      [
        "Ist das heute schon verfügbar?",
        "Der Coaching-Ablauf ist entwickelt und wird für die ersten Coaches vorbereitet. Fragen Sie frühen Zugang an, und wir richten ihn gemeinsam mit Ihnen ein, einschließlich Stripe-Konto, Vertragsvorlage und Fragebögen.",
      ],
      [
        "Welche Sprachen werden unterstützt?",
        "Diese Seite und die Oberfläche der Corely-App gibt es in zehn Sprachen. Einige Coaching-Ansichten sind noch nicht vollständig übersetzt; Sie können sie gemeinsam mit Ihrer Community für Ihren Arbeitsbereich ergänzen. Angebotsnamen und Fragebogen-Texte lassen sich pro Sprache hinterlegen.",
      ],
      [
        "Wer kann die Dokumente eines Klienten sehen?",
        "Die Coaching-Akte ist auf Ihren Arbeitsbereich und den zuständigen Coach beschränkt. Private Sitzungsnotizen bleiben beim Coach und sind nicht Teil des Download-Pakets für Klienten.",
      ],
      [
        "Brauche ich die Buchhaltungs-Apps von Corely?",
        "Nein. Rechnungen werden im Rahmen der Buchung erstellt, die übrigen Finanz-Apps bleiben optional. Starten Sie mit Coaching und ergänzen Sie weitere Apps, wenn Ihre Arbeit es erfordert.",
      ],
      [
        "Kann das Team an einem Ort arbeiten?",
        "Ja. Coaches teilen sich einen Arbeitsbereich und ein CRM, während der Coaching-Verlauf jedes Klienten beim zuständigen Coach bleibt.",
      ],
    ],
  },
  closing: {
    title: "Nutzen Sie Ihre Zeit fürs Coaching.",
    body: "Erzählen Sie uns, wie Sie heute arbeiten. Wir richten den ersten Coaching-Ablauf gemeinsam mit Ihnen ein.",
    cta: "Frühen Zugang anfragen",
  },
};

export default copy;
