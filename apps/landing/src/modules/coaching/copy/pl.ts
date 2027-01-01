import type { CoachingCopy } from "../coaching-copy";

const copy: CoachingCopy = {
  meta: {
    title: "Corely dla coachów — Opłacone, podpisane, przygotowane.",
    description:
      "Sesje coachingowe opłacone, podpisane i przygotowane, zanim się spotkacie. Rezerwacja przez Stripe, podpisanie umowy, kwestionariusze przygotowania i podsumowania oraz jedna karta dla każdego klienta.",
  },
  hero: {
    eyebrow: "Corely dla coachów",
    titleLine1: "Opłacone, podpisane, przygotowane.",
    titleLine2: "Zanim się spotkacie.",
    lead: "Klient rezerwuje i płaci, podpisuje umowę i wypełnia przygotowanie. Przychodzisz z pełnym kontekstem. Podsumowanie wysyła się samo, a każdy dokument zostaje w karcie klienta.",
    primaryCta: "Poproś o wczesny dostęp",
    secondaryCta: "Zobacz proces",
    audience:
      "Dla coachów, konsultantów i ekspertów, którzy pracują z klientami na pojedynczych sesjach lub w długich programach.",
  },
  preview: {
    label: "Przykładowa współpraca coachingowa, nie jest to zrzut ekranu produktu",
    kicker: "Współpraca coachingowa",
    title: "Coaching przywództwa · Sesja 1",
    time: "Czwartek, 10:00 · 60 minut",
    status: "Gotowe do sesji",
    timeline: [
      "Opłacono przez Stripe",
      "Umowa podpisana",
      "Przygotowanie wysłane",
      "Link do spotkania wysłany",
      "Podsumowanie 20 min po sesji",
    ],
    done: "zrobione",
    next: "następne",
    aiLead: "Zanim zaczniesz:",
    aiText: "klient chce popracować nad delegowaniem i wspomniał o obietnicy sprzed miesiąca.",
    caption: "Przykład poglądowy. Imiona i godziny są przykładowe.",
  },
  workflow: {
    eyebrow: "Jeden proces, od rezerwacji do podsumowania",
    titleLine1: "Formalności wokół sesji,",
    titleLine2: "załatwione we właściwej kolejności.",
    body: [
      "Każdy krok czeka na poprzedni. Żadnego linku do spotkania przed płatnością i podpisem. Żadnego ustalonego terminu przed podpisaniem umowy.",
      "Raz wybierz umowę, kwestionariusze, terminy i link do spotkania. Corely stosuje tę samą sekwencję przy każdej rezerwacji.",
    ],
    stepLabel: "Krok {n}",
    steps: [
      {
        title: "Klient rezerwuje i płaci.",
        description:
          "Klient wybiera wolny termin i płaci przez Stripe Checkout. Termin jest blokowany na czas rezerwacji, więc dwie osoby nie zajmą tej samej sesji.",
        detail: "Rezerwacje · Stripe Checkout",
      },
      {
        title: "Potem faktura i umowa.",
        description:
          "Płatność wystawia fakturę i wysyła umowę do podpisu. Sesja jest potwierdzona dopiero po podpisaniu przez klienta. Jeśli termin podpisu minie, termin sesji zostaje zwolniony, a płatność zwrócona.",
        detail: "Faktury · Corely Sign",
      },
      {
        title: "Przygotowanie przychodzi na czas.",
        description:
          "Kwestionariusz przygotowania jest wysyłany z wybranym wyprzedzeniem, na przykład dzień wcześniej. Odpowiedzi są zapisywane jako PDF dla przypisanego coacha.",
        detail: "Twoje pytania · Twój harmonogram",
      },
      {
        title: "Link do spotkania na końcu.",
        description:
          "Opłacone, podpisane i przygotowane: po wysłaniu kwestionariusza klient otrzymuje link do spotkania online.",
        detail: "Twój link do spotkania",
      },
      {
        title: "Podsumowanie po sesji.",
        description:
          "Oznacz sesję jako zakończoną i zapisz prywatną notatkę. Kwestionariusz podsumowania wysyła się po ustalonym czasie, na przykład po 20 minutach.",
        detail: "Prywatne notatki · Konfigurowalny czas",
      },
      {
        title: "Wszystko zostaje przy kliencie.",
        description:
          "Każdy klient ma jedną kartę coachingową w CRM, widoczną dla przypisanego coacha. Klient może pobrać fakturę, podpisaną umowę, przygotowanie i podsumowanie jako jeden plik PDF.",
        detail: "Karta w CRM · Pakiet PDF",
      },
    ],
  },
  privacy: {
    eyebrow: "Z myślą o zaufaniu klientów",
    title: "Domyślnie prywatne.",
    items: [
      {
        title: "Tylko przypisany coach.",
        description:
          "Historia coachingu oraz odpowiedzi z przygotowania i podsumowania klienta są ograniczone do Twojej przestrzeni roboczej i przypisanego coacha.",
      },
      {
        title: "AI oparta na karcie klienta.",
        description:
          "Poproś o podsumowanie tego, o czym klient mówił lub co obiecał. Podsumowanie korzysta tylko z dokumentów powiązanych z tą współpracą i tylko dla uprawnionego coacha.",
      },
    ],
  },
  requested: {
    eyebrow: "Tworzone z coachami",
    title: "Więcej niż jedna sesja.",
    body: "O te trzy funkcje prosili coachowie. Opierają się na tym samym procesie coachingowym, a Ty wybierasz, z których korzystasz.",
    items: [
      {
        title: "Programy z wieloma sesjami",
        description:
          "Jedna płatność i jedna umowa obejmują program do 52 sesji. Po podpisaniu sesje są rezerwowane o tej samej porze, co jeden do czterech tygodni. Przygotowanie i podsumowanie powtarzają się przy każdej z nich.",
      },
      {
        title: "AI dla Twoich klientów",
        description:
          "Klienci mogą pytać o własną historię coachingu. Odpowiedzi korzystają tylko z dat ich sesji i ich własnych odpowiedzi z kwestionariuszy oraz wskazują, z których sesji pochodzą. Twoje prywatne notatki nigdy nie są dołączane.",
      },
      {
        title: "Tłumaczenia od społeczności",
        description:
          "Udostępnij link, a Twoja społeczność zaproponuje tłumaczenia ekranów coachingowych i stron dla klientów. Nic nie pojawi się w Twojej przestrzeni roboczej, dopóki tego nie zatwierdzisz.",
      },
    ],
  },
  faq: {
    title: "Pytania od coachów.",
    items: [
      [
        "Czy to jest już dostępne?",
        "Proces coachingowy jest gotowy i przygotowywany dla pierwszych coachów. Poproś o wczesny dostęp, a skonfigurujemy go razem z Tobą, w tym konto Stripe, wzór umowy i kwestionariusze.",
      ],
      [
        "Jakie języki są obsługiwane?",
        "Ta strona i interfejs aplikacji Corely są dostępne w dziesięciu językach. Niektóre ekrany coachingowe nie są jeszcze w pełni przetłumaczone, ale możesz uzupełnić je w swojej przestrzeni roboczej razem ze społecznością. Nazwy ofert i treści kwestionariuszy można napisać osobno dla każdego języka.",
      ],
      [
        "Kto widzi dokumenty klienta?",
        "Karta coachingowa jest ograniczona do Twojej przestrzeni roboczej i przypisanego coacha. Prywatne notatki z sesji zostają u coacha i nie trafiają do pakietu do pobrania dla klienta.",
      ],
      [
        "Czy potrzebuję aplikacji księgowych Corely?",
        "Nie. Faktury są wystawiane w ramach rezerwacji, a pozostałe aplikacje finansowe są opcjonalne. Zacznij od coachingu i dodawaj inne aplikacje, gdy praca tego wymaga.",
      ],
      [
        "Czy zespół może pracować w jednym miejscu?",
        "Tak. Coachowie dzielą jedną przestrzeń roboczą i CRM, a historia każdego klienta zostaje u przypisanego coacha.",
      ],
    ],
  },
  closing: {
    title: "Poświęć czas na coaching.",
    body: "Opowiedz nam, jak pracujesz dziś. Razem skonfigurujemy pierwszy proces coachingowy.",
    cta: "Poproś o wczesny dostęp",
  },
};

export default copy;
