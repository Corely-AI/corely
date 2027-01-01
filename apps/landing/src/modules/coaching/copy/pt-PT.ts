import type { CoachingCopy } from "../coaching-copy";

const copy: CoachingCopy = {
  meta: {
    title: "Corely para coaches — Pago, assinado e preparado.",
    description:
      "Sessões de coaching pagas, assinadas e preparadas antes de se encontrarem. Reservas com Stripe, assinatura do contrato, questionários de preparação e de balanço, e um processo por cliente.",
  },
  hero: {
    eyebrow: "Corely para coaches",
    titleLine1: "Pago, assinado e preparado.",
    titleLine2: "Antes de se encontrarem.",
    lead: "O seu cliente reserva e paga, assina o acordo e preenche a preparação. Chega com contexto. O balanço segue automaticamente e cada documento fica no processo do cliente.",
    primaryCta: "Pedir acesso antecipado",
    secondaryCta: "Ver o fluxo",
    audience:
      "Para coaches, consultores e especialistas que trabalham com clientes em sessões avulsas ou programas longos.",
  },
  preview: {
    label: "Acompanhamento de coaching ilustrativo, não é uma captura real do produto",
    kicker: "Acompanhamento de coaching",
    title: "Coaching de liderança · Sessão 1",
    time: "Quinta-feira, 10:00 · 60 minutos",
    status: "Pronto para a sessão",
    timeline: [
      "Pago via Stripe",
      "Acordo assinado",
      "Preparação enviada",
      "Ligação da reunião enviada",
      "Balanço previsto 20 min após a sessão",
    ],
    done: "concluído",
    next: "a seguir",
    aiLead: "Antes de começar:",
    aiText: "o cliente quer trabalhar a delegação e referiu um compromisso do mês passado.",
    caption: "Exemplo ilustrativo. Nomes e horários são fictícios.",
  },
  workflow: {
    eyebrow: "Um só fluxo, da reserva ao balanço",
    titleLine1: "A burocracia à volta de uma sessão,",
    titleLine2: "tratada pela ordem certa.",
    body: [
      "Cada passo espera pelo anterior. Sem ligação da reunião antes do pagamento e da assinatura. Sem data acordada até o contrato estar assinado.",
      "Escolha uma vez o acordo, os questionários, os prazos e a ligação da reunião. O Corely aplica a mesma sequência a cada reserva.",
    ],
    stepLabel: "Passo {n}",
    steps: [
      {
        title: "O cliente reserva e paga.",
        description:
          "O cliente escolhe um horário livre e paga com Stripe Checkout. O horário fica reservado enquanto a reserva é concluída, para que ninguém ocupe a mesma sessão.",
        detail: "Reservas · Stripe Checkout",
      },
      {
        title: "Seguem-se a fatura e o contrato.",
        description:
          "O pagamento emite a fatura e envia o seu acordo para assinatura. A sessão só é confirmada depois de o cliente assinar. Se o prazo de assinatura terminar, o horário é libertado e o pagamento reembolsado.",
        detail: "Faturas · Corely Sign",
      },
      {
        title: "A preparação chega a tempo.",
        description:
          "O questionário de preparação é enviado com a antecedência que escolher, por exemplo na véspera. As respostas ficam guardadas em PDF para o coach responsável.",
        detail: "As suas perguntas · Os seus prazos",
      },
      {
        title: "A ligação da reunião chega no fim.",
        description:
          "Pago, assinado e preparado: depois de enviado o questionário, o cliente recebe a ligação para a reunião online.",
        detail: "A sua ligação de reunião",
      },
      {
        title: "O balanço segue-se à sessão.",
        description:
          "Marque a sessão como concluída e guarde uma nota privada. O questionário de balanço é enviado após o intervalo que definir, por exemplo 20 minutos.",
        detail: "Notas privadas · Intervalo configurável",
      },
      {
        title: "Tudo fica com o cliente.",
        description:
          "Cada cliente tem um processo de coaching no CRM, visível para o coach responsável. O cliente pode descarregar a fatura, o acordo assinado, a preparação e o balanço num único PDF.",
        detail: "Processo no CRM · Pacote PDF",
      },
    ],
  },
  privacy: {
    eyebrow: "Pensado para a confiança do cliente",
    title: "Privado por predefinição.",
    items: [
      {
        title: "Apenas o coach responsável.",
        description:
          "O histórico de coaching e as respostas de preparação e balanço de um cliente ficam limitados ao seu espaço de trabalho e ao coach responsável.",
      },
      {
        title: "IA que se baseia no processo.",
        description:
          "Peça um resumo do que um cliente discutiu ou prometeu. O resumo lê apenas os documentos ligados a esse acompanhamento e apenas para um coach autorizado.",
      },
    ],
  },
  requested: {
    eyebrow: "Construído com coaches",
    title: "Para além de uma só sessão.",
    body: "Estas três funções foram pedidas por coaches. Assentam no mesmo fluxo de coaching e é você quem escolhe quais usar.",
    items: [
      {
        title: "Programas com muitas sessões",
        description:
          "Um pagamento e um acordo cobrem um programa até 52 sessões. Depois da assinatura, as sessões são reservadas à mesma hora, a cada uma a quatro semanas. A preparação e o balanço repetem-se em cada uma.",
      },
      {
        title: "IA para os seus clientes",
        description:
          "Os clientes podem perguntar sobre o seu próprio histórico de coaching. As respostas usam apenas as datas das sessões e as suas próprias respostas aos questionários, e indicam de que sessões vieram. As notas privadas do coach nunca são incluídas.",
      },
      {
        title: "Traduções da comunidade",
        description:
          "Partilhe um link para que a sua comunidade sugira traduções dos ecrãs de coaching e das páginas para clientes. Nada aparece no seu espaço de trabalho até que o aprove.",
      },
    ],
  },
  faq: {
    title: "Perguntas dos coaches.",
    items: [
      [
        "Já está disponível?",
        "O fluxo de coaching está desenvolvido e a ser preparado para os primeiros coaches. Peça acesso antecipado e configuramo-lo consigo, incluindo a sua conta Stripe, o modelo de acordo e os questionários.",
      ],
      [
        "Que idiomas são suportados?",
        "Esta página e a interface da aplicação Corely estão disponíveis em dez idiomas. Alguns ecrãs de coaching ainda não estão totalmente traduzidos, e pode completá-los para o seu espaço de trabalho com a sua comunidade. Os nomes das ofertas e os textos dos questionários podem ser escritos para cada idioma.",
      ],
      [
        "Quem pode ver os documentos de um cliente?",
        "O processo de coaching fica limitado ao seu espaço de trabalho e ao coach responsável. As notas privadas da sessão nunca saem da vista do coach e não fazem parte do pacote de descarga do cliente.",
      ],
      [
        "Preciso das aplicações de contabilidade do Corely?",
        "Não. As faturas são emitidas como parte da reserva e as restantes aplicações financeiras são opcionais. Comece pelo coaching e acrescente outras aplicações quando o seu trabalho o pedir.",
      ],
      [
        "A equipa pode trabalhar a partir de um só lugar?",
        "Sim. Os coaches partilham um espaço de trabalho e um CRM, enquanto o histórico de cada cliente fica com o coach responsável.",
      ],
    ],
  },
  closing: {
    title: "Dedique o seu tempo ao coaching.",
    body: "Conte-nos como trabalha hoje. Configuramos consigo o primeiro fluxo de coaching.",
    cta: "Pedir acesso antecipado",
  },
};

export default copy;
