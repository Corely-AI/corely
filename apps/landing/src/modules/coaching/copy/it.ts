import type { CoachingCopy } from "../coaching-copy";

const copy: CoachingCopy = {
  meta: {
    title: "Corely per coach — Pagato, firmato e preparato.",
    description:
      "Sessioni di coaching pagate, firmate e preparate prima di incontrarvi. Prenotazione con Stripe, firma del contratto, questionari di preparazione e di debriefing, e una scheda per cliente.",
  },
  hero: {
    eyebrow: "Corely per coach",
    titleLine1: "Pagato, firmato e preparato.",
    titleLine2: "Prima di incontrarvi.",
    lead: "Il cliente prenota e paga, firma l'accordo e completa la preparazione. Arrivate con il contesto. Il debriefing segue da solo e ogni documento resta nella scheda del cliente.",
    primaryCta: "Richiedi l'accesso anticipato",
    secondaryCta: "Scopri il flusso",
    audience:
      "Per coach, consulenti ed esperti che lavorano con i clienti in singole sessioni o lunghi programmi.",
  },
  preview: {
    label: "Percorso di coaching illustrativo, non uno screenshot reale del prodotto",
    kicker: "Percorso di coaching",
    title: "Leadership coaching · Sessione 1",
    time: "Giovedì, 10:00 · 60 minuti",
    status: "Pronto per la sessione",
    timeline: [
      "Pagato con Stripe",
      "Accordo firmato",
      "Preparazione inviata",
      "Link della riunione inviato",
      "Debriefing previsto 20 min dopo la sessione",
    ],
    done: "fatto",
    next: "prossimo",
    aiLead: "Prima di iniziare:",
    aiText: "il cliente vuole lavorare sulla delega e ha citato un impegno del mese scorso.",
    caption: "Esempio illustrativo. Nomi e orari sono segnaposto.",
  },
  workflow: {
    eyebrow: "Un unico flusso, dalla prenotazione al debriefing",
    titleLine1: "La parte amministrativa di una sessione,",
    titleLine2: "gestita nell'ordine giusto.",
    body: [
      "Ogni passaggio attende il precedente. Nessun link della riunione prima di pagamento e firma. Nessuna data concordata prima della firma del contratto.",
      "Scegliete una volta accordo, questionari, tempi e link della riunione. Corely applica la stessa sequenza a ogni prenotazione.",
    ],
    stepLabel: "Passo {n}",
    steps: [
      {
        title: "Il cliente prenota e paga.",
        description:
          "Il cliente sceglie un orario libero e paga con Stripe Checkout. L'orario resta bloccato mentre la prenotazione si completa, così nessuno può occupare la stessa sessione.",
        detail: "Prenotazioni · Stripe Checkout",
      },
      {
        title: "Seguono fattura e contratto.",
        description:
          "Il pagamento emette la fattura e invia il vostro accordo da firmare. La sessione è confermata solo dopo la firma del cliente. Se la scadenza passa, l'orario viene liberato e il pagamento rimborsato.",
        detail: "Fatture · Corely Sign",
      },
      {
        title: "La preparazione arriva in tempo.",
        description:
          "Il questionario di preparazione parte con l'anticipo che scegliete, ad esempio il giorno prima. Le risposte vengono salvate in PDF per il coach assegnato.",
        detail: "Le vostre domande · I vostri tempi",
      },
      {
        title: "Il link della riunione arriva per ultimo.",
        description:
          "Pagato, firmato e preparato: inviato il questionario, il cliente riceve il link alla riunione online.",
        detail: "Il vostro link della riunione",
      },
      {
        title: "Il debriefing segue la sessione.",
        description:
          "Segnate la sessione come completata e salvate una nota privata. Il questionario di debriefing viene inviato dopo l'attesa che impostate, ad esempio 20 minuti.",
        detail: "Note private · Attesa configurabile",
      },
      {
        title: "Tutto resta con il cliente.",
        description:
          "Ogni cliente ha una scheda di coaching nel CRM, visibile al coach assegnato. Il cliente può scaricare fattura, accordo firmato, preparazione e debriefing in un unico PDF.",
        detail: "Scheda CRM · Pacchetto PDF",
      },
    ],
  },
  privacy: {
    eyebrow: "Pensato per la fiducia dei clienti",
    title: "Privato per impostazione predefinita.",
    items: [
      {
        title: "Solo il coach assegnato.",
        description:
          "Lo storico di coaching e le risposte di preparazione e debriefing di un cliente sono limitati al vostro spazio di lavoro e al coach assegnato.",
      },
      {
        title: "Un'IA che si basa sulla scheda.",
        description:
          "Chiedete un riepilogo di ciò di cui un cliente ha parlato o che ha promesso. Il riepilogo legge solo i documenti collegati a quel percorso e solo per un coach autorizzato.",
      },
    ],
  },
  requested: {
    eyebrow: "Costruito con i coach",
    title: "Oltre la singola sessione.",
    body: "Queste tre funzioni sono state richieste dai coach. Si basano sullo stesso flusso di coaching e scegliete voi quali usare.",
    items: [
      {
        title: "Programmi su più sessioni",
        description:
          "Un pagamento e un accordo coprono un programma fino a 52 sessioni. Dopo la firma, le sessioni vengono prenotate alla stessa ora, ogni una-quattro settimane. Preparazione e debriefing si ripetono per ciascuna.",
      },
      {
        title: "IA per i vostri clienti",
        description:
          "I clienti possono fare domande sul proprio storico di coaching. Le risposte usano solo le date delle sessioni e le loro risposte ai questionari, e indicano da quali sessioni provengono. Le vostre note private non sono mai incluse.",
      },
      {
        title: "Traduzioni dalla community",
        description:
          "Condividete un link e lasciate che la vostra community suggerisca traduzioni delle schermate di coaching e delle pagine per i clienti. Nulla appare nel vostro spazio di lavoro finché non lo approvate.",
      },
    ],
  },
  faq: {
    title: "Le domande dei coach.",
    items: [
      [
        "È già disponibile?",
        "Il flusso di coaching è sviluppato e in preparazione per i primi coach. Richiedete l'accesso anticipato e lo configureremo con voi, inclusi account Stripe, modello di accordo e questionari.",
      ],
      [
        "Quali lingue sono supportate?",
        "Questa pagina e l'interfaccia dell'app Corely sono disponibili in dieci lingue. Alcune schermate di coaching non sono ancora tradotte del tutto e potete completarle per il vostro spazio di lavoro insieme alla community. Nomi delle offerte e testi dei questionari possono essere scritti per ogni lingua.",
      ],
      [
        "Chi può vedere i documenti di un cliente?",
        "La scheda di coaching è limitata al vostro spazio di lavoro e al coach assegnato. Le note private della sessione restano al coach e non fanno parte del pacchetto scaricabile dal cliente.",
      ],
      [
        "Mi servono le app di contabilità di Corely?",
        "No. Le fatture vengono emesse con la prenotazione e le altre app finanziarie restano facoltative. Iniziate con il coaching e aggiungete altre app quando il lavoro lo richiede.",
      ],
      [
        "Il team può lavorare da un unico posto?",
        "Sì. I coach condividono uno spazio di lavoro e un CRM, mentre lo storico di ogni cliente resta al coach assegnato.",
      ],
    ],
  },
  closing: {
    title: "Dedicate il vostro tempo al coaching.",
    body: "Raccontateci come lavorate oggi. Configureremo con voi il primo flusso di coaching.",
    cta: "Richiedi l'accesso anticipato",
  },
};

export default copy;
