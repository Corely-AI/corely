import type { CoachingCopy } from "../coaching-copy";

const copy: CoachingCopy = {
  meta: {
    title: "Corely para coaches — Pagado, firmado y preparado.",
    description:
      "Sesiones de coaching pagadas, firmadas y preparadas antes de reunirse. Reservas con Stripe, firma del contrato, cuestionarios de preparación y de cierre, y un expediente por cliente.",
  },
  hero: {
    eyebrow: "Corely para coaches",
    titleLine1: "Pagado, firmado y preparado.",
    titleLine2: "Antes de reunirse.",
    lead: "Su cliente reserva y paga, firma el acuerdo y completa la preparación. Usted llega con contexto. El cierre llega solo, y cada documento queda en el expediente del cliente.",
    primaryCta: "Solicitar acceso anticipado",
    secondaryCta: "Ver el flujo",
    audience:
      "Para coaches, consultores y expertos que trabajan con clientes en sesiones sueltas o programas largos.",
  },
  preview: {
    label: "Proceso de coaching ilustrativo, no es una captura real del producto",
    kicker: "Proceso de coaching",
    title: "Coaching de liderazgo · Sesión 1",
    time: "Jueves, 10:00 · 60 minutos",
    status: "Listo para la sesión",
    timeline: [
      "Pagado con Stripe",
      "Acuerdo firmado",
      "Preparación enviada",
      "Enlace de reunión enviado",
      "Cierre previsto 20 min después de la sesión",
    ],
    done: "hecho",
    next: "siguiente",
    aiLead: "Antes de empezar:",
    aiText: "el cliente quiere trabajar la delegación y mencionó un compromiso del mes pasado.",
    caption: "Ejemplo ilustrativo. Los nombres y horarios son ficticios.",
  },
  workflow: {
    eyebrow: "Un solo flujo, de la reserva al cierre",
    titleLine1: "La gestión en torno a una sesión,",
    titleLine2: "resuelta en orden.",
    body: [
      "Cada paso espera al anterior. Sin enlace de reunión antes del pago y la firma. Sin fecha acordada hasta que el contrato esté firmado.",
      "Elija una vez el acuerdo, los cuestionarios, los plazos y el enlace de reunión. Corely aplica la misma secuencia a cada reserva.",
    ],
    stepLabel: "Paso {n}",
    steps: [
      {
        title: "El cliente reserva y paga.",
        description:
          "El cliente elige un horario libre y paga con Stripe Checkout. El horario queda retenido mientras se completa la reserva, así nadie puede ocupar la misma sesión.",
        detail: "Reservas · Stripe Checkout",
      },
      {
        title: "Llegan la factura y el contrato.",
        description:
          "El pago emite la factura y envía su acuerdo para firmar. La sesión solo se confirma cuando el cliente firma. Si vence el plazo de firma, el horario se libera y se reembolsa el pago.",
        detail: "Facturas · Corely Sign",
      },
      {
        title: "La preparación llega a tiempo.",
        description:
          "Su cuestionario de preparación se envía con la antelación que elija, por ejemplo el día anterior. Las respuestas se guardan en PDF para el coach asignado.",
        detail: "Sus preguntas · Sus tiempos",
      },
      {
        title: "El enlace de la reunión llega al final.",
        description:
          "Pagado, firmado y preparado: cuando se envía el cuestionario, el cliente recibe el enlace a la reunión en línea.",
        detail: "Su enlace de reunión",
      },
      {
        title: "El cierre sigue a la sesión.",
        description:
          "Marque la sesión como completada y guarde una nota privada. El cuestionario de cierre se envía tras el tiempo que usted defina, por ejemplo 20 minutos.",
        detail: "Notas privadas · Espera configurable",
      },
      {
        title: "Todo queda con el cliente.",
        description:
          "Cada cliente tiene un expediente de coaching en el CRM, visible para el coach asignado. El cliente puede descargar la factura, el acuerdo firmado, la preparación y el cierre en un solo PDF.",
        detail: "Expediente CRM · Paquete PDF",
      },
    ],
  },
  privacy: {
    eyebrow: "Pensado para la confianza del cliente",
    title: "Privado por defecto.",
    items: [
      {
        title: "Solo el coach asignado.",
        description:
          "El historial de coaching y las respuestas de preparación y cierre de un cliente se limitan a su espacio de trabajo y al coach asignado.",
      },
      {
        title: "IA que se basa en el expediente.",
        description:
          "Pida un resumen de lo que un cliente habló o se comprometió a hacer. El resumen solo lee los documentos vinculados a ese proceso y solo para un coach autorizado.",
      },
    ],
  },
  requested: {
    eyebrow: "Diseñado con coaches",
    title: "Más allá de una sola sesión.",
    body: "Los coaches pidieron estas tres funciones. Se apoyan en el mismo flujo de coaching y usted elige cuáles usar.",
    items: [
      {
        title: "Programas de muchas sesiones",
        description:
          "Un pago y un acuerdo cubren un programa de hasta 52 sesiones. Tras la firma, las sesiones se reservan a la misma hora, cada una a cuatro semanas. La preparación y el cierre se repiten en cada una.",
      },
      {
        title: "IA para sus clientes",
        description:
          "Los clientes pueden preguntar por su propio historial de coaching. Las respuestas solo usan las fechas de sus sesiones y sus propias respuestas a los cuestionarios, e indican de qué sesiones provienen. Sus notas privadas nunca se incluyen.",
      },
      {
        title: "Traducciones de la comunidad",
        description:
          "Comparta un enlace para que su comunidad sugiera traducciones de las pantallas de coaching y las páginas para clientes. Nada aparece en su espacio de trabajo hasta que usted lo aprueba.",
      },
    ],
  },
  faq: {
    title: "Preguntas de coaches.",
    items: [
      [
        "¿Está disponible hoy?",
        "El flujo de coaching está desarrollado y se prepara para sus primeros coaches. Solicite acceso anticipado y lo configuraremos con usted, incluida su cuenta de Stripe, su plantilla de acuerdo y sus cuestionarios.",
      ],
      [
        "¿Qué idiomas se admiten?",
        "Esta página y la interfaz de la aplicación Corely están en diez idiomas. Algunas pantallas de coaching aún no están traducidas por completo, y puede completarlas para su espacio de trabajo junto con su comunidad. Los nombres de las ofertas y los textos de los cuestionarios pueden escribirse para cada idioma.",
      ],
      [
        "¿Quién puede ver los documentos de un cliente?",
        "El expediente de coaching se limita a su espacio de trabajo y al coach asignado. Las notas privadas de la sesión nunca salen de la vista del coach y no forman parte del paquete de descarga del cliente.",
      ],
      [
        "¿Necesito las aplicaciones contables de Corely?",
        "No. Las facturas se emiten como parte de la reserva y el resto de aplicaciones financieras es opcional. Empiece con coaching y añada otras aplicaciones cuando su trabajo lo requiera.",
      ],
      [
        "¿Puede el equipo trabajar desde un solo lugar?",
        "Sí. Los coaches comparten un espacio de trabajo y un CRM, mientras el historial de cada cliente queda con el coach asignado.",
      ],
    ],
  },
  closing: {
    title: "Dedique su tiempo al coaching.",
    body: "Cuéntenos cómo trabaja hoy. Configuraremos con usted el primer flujo de coaching.",
    cta: "Solicitar acceso anticipado",
  },
};

export default copy;
