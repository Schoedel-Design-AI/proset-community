import {
  USE_CASE_EXAMPLE_OUTPUTS,
  USE_CASE_EXAMPLE_RUN,
} from "./use-cases-generated";
import type { LocalizedText } from "./use-cases-generated";

const output = (id: string, language: keyof LocalizedText): string =>
  USE_CASE_EXAMPLE_OUTPUTS[id]?.[language] ?? "";

/**
 * User-facing use-case copy and curated example sources.
 *
 * These are content records, not machine translations. Every card has an
 * English and Mexican-Spanish version. Example OUTPUTS live in
 * use-cases-generated.ts and are produced through the real conversion prompt
 * for the card's destination type.
 */
export const USE_CASE_CONTENT_EN: Record<string, string> = {
  "useCases.card.plan_tomorrow.title": "Plan tomorrow",
  "useCases.card.plan_tomorrow.question": "What would make tomorrow a good day?",
  "useCases.card.plan_tomorrow.why": "Say everything on your mind; get a grouped checklist back.",
  "useCases.card.plan_tomorrow.exampleSource": "Tomorrow I need to finish the budget draft, call the dentist, and pick up groceries. The budget is the important one because Mara needs it before noon.",
  "useCases.card.plan_tomorrow.exampleOutput": output("plan_tomorrow", "en"),

  "useCases.card.get_unstuck.title": "Get unstuck",
  "useCases.card.get_unstuck.question": "What feels too big to start?",
  "useCases.card.get_unstuck.why": "Turn one overwhelming task into a small first step and a short plan.",
  "useCases.card.get_unstuck.exampleSource": "I keep avoiding the garage cleanup. It feels huge, and I don't know where to start.",
  "useCases.card.get_unstuck.exampleOutput": output("get_unstuck", "en"),

  "useCases.card.think_decision.title": "Think through a decision",
  "useCases.card.think_decision.question": "What are you deciding, and what matters most?",
  "useCases.card.think_decision.why": "Get the choice, the trade-offs, and the next step out of your head.",
  "useCases.card.think_decision.exampleSource": "I'm deciding whether to take the new role. It pays more, but it means two evenings away from home each week. I want to grow without missing my kids' bedtime every night.",
  "useCases.card.think_decision.exampleOutput": output("think_decision", "en"),

  "useCases.card.difficult_message.title": "Say the difficult thing",
  "useCases.card.difficult_message.question": "Who are you texting, and what do you want to say?",
  "useCases.card.difficult_message.why": "Turn the raw version into one message you can actually send.",
  "useCases.card.difficult_message.exampleSource": "I need to text Daniel that I can't cover his Saturday shift. I already swapped once this month, and I don't want to sound like I'm letting the team down.",
  "useCases.card.difficult_message.exampleOutput": output("difficult_message", "en"),

  "useCases.card.appointment_prep.title": "Prepare for an appointment",
  "useCases.card.appointment_prep.question": "What do you need to ask and remember?",
  "useCases.card.appointment_prep.why": "Walk in with a short checklist instead of trying to remember everything.",
  "useCases.card.appointment_prep.exampleSource": "At Thursday's appointment I want to ask about the dizziness, whether the new prescription could cause it, and what tests are actually necessary.",
  "useCases.card.appointment_prep.exampleOutput": output("appointment_prep", "en"),

  "useCases.card.family_story.title": "Capture a family story",
  "useCases.card.family_story.question": "What story do you want your family to keep?",
  "useCases.card.family_story.why": "Speak a memory now; keep it as organized notes you can export.",
  "useCases.card.family_story.exampleSource": "My grandmother made tortillas every Sunday. She never measured anything. She'd press the dough between her hands while the radio played, and the whole kitchen smelled like toasted corn. I want my kids to remember that she taught me to cook by feel, not by recipe.",
  "useCases.card.family_story.exampleOutput": output("family_story", "en"),

  "useCases.card.weekly_review.title": "Review the week",
  "useCases.card.weekly_review.question": "What happened this week that you want to keep?",
  "useCases.card.weekly_review.why": "A two-minute review becomes a summary you can revisit next week.",
  "useCases.card.weekly_review.exampleSource": "This week we shipped the billing fix, I finally cleared the old paperwork, and I had a good conversation with Mom. I didn't exercise as much as I planned. Next week I want to protect two mornings for focused work.",
  "useCases.card.weekly_review.exampleOutput": output("weekly_review", "en"),

  "useCases.card.meeting_debrief.title": "Debrief a meeting",
  "useCases.card.meeting_debrief.question": "What was decided, who owns what, and what is still open?",
  "useCases.card.meeting_debrief.why": "Get owners, deadlines, decisions, and open questions in one pass.",
  "useCases.card.meeting_debrief.exampleSource": "In today's product meeting, Ana agreed to update the onboarding copy by Friday. I'll test the new signup flow next Tuesday. We still don't know whether legal needs to review the privacy wording, and the launch date depends on that.",
  "useCases.card.meeting_debrief.exampleOutput": output("meeting_debrief", "en"),

  "useCases.card.project_plan.title": "Plan a project",
  "useCases.card.project_plan.question": "What are you trying to finish, and by when?",
  "useCases.card.project_plan.why": "Turn a rough brief into phases, milestones, and the next action.",
  "useCases.card.project_plan.exampleSource": "I want to launch a small community workshop in six weeks. We need a venue, three facilitators, printed materials, and a signup page. The biggest risk is that we haven't confirmed the venue yet.",
  "useCases.card.project_plan.exampleOutput": output("project_plan", "en"),

  "useCases.card.study_lesson.title": "Study a lesson",
  "useCases.card.study_lesson.question": "What topic are you studying?",
  "useCases.card.study_lesson.why": "Turn a lecture, document, or notes into a study guide you can review.",
  "useCases.card.study_lesson.exampleSource": "Photosynthesis converts light energy into chemical energy in plants. Chlorophyll in the chloroplasts absorbs mostly red and blue light. In the light-dependent reactions, water is split and oxygen is released. The Calvin cycle then uses ATP and NADPH to fix carbon dioxide into sugars. C4 plants reduce photorespiration by concentrating carbon dioxide around rubisco.",
  "useCases.card.study_lesson.exampleOutput": output("study_lesson", "en"),

  "useCases.card.anki_cards.title": "Make Anki cards",
  "useCases.card.anki_cards.question": "What material do you need to memorize?",
  "useCases.card.anki_cards.why": "Turn existing notes into a CSV deck for Anki, Quizlet, or another review tool.",
  "useCases.card.anki_cards.exampleSource": "The Moon is Earth's only natural satellite. It is about 384,400 kilometers away on average. The same side generally faces Earth because the Moon is tidally locked. Lunar maria are dark plains formed by ancient basaltic lava. The Moon has no substantial atmosphere, so its surface temperature swings sharply.",
  "useCases.card.anki_cards.exampleOutput": output("anki_cards", "en"),

  "useCases.card.idea_to_post.title": "Turn an idea into a post",
  "useCases.card.idea_to_post.question": "What do you want to say, and to whom?",
  "useCases.card.idea_to_post.why": "Shape a rough thought into a LinkedIn post while keeping your voice.",
  "useCases.card.idea_to_post.exampleSource": "I've noticed small teams adopt AI faster when they start with one repeated task instead of a giant strategy. We helped a three-person nonprofit automate their meeting follow-up first. They saved a few hours a week, then started finding other tasks to improve on their own.",
  "useCases.card.idea_to_post.exampleOutput": output("idea_to_post", "en"),
};

export const USE_CASE_CONTENT_ES: Record<string, string> = {
  "useCases.card.plan_tomorrow.title": "Planea tu mañana",
  "useCases.card.plan_tomorrow.question": "¿Qué haría que mañana fuera un buen día?",
  "useCases.card.plan_tomorrow.why": "Di todo lo que tienes en mente y recibe una lista organizada.",
  "useCases.card.plan_tomorrow.exampleSource": "Mañana tengo que terminar el borrador del presupuesto, llamar al dentista y comprar el mandado. El presupuesto es lo más importante porque Mara lo necesita antes del mediodía.",
  "useCases.card.plan_tomorrow.exampleOutput": output("plan_tomorrow", "es"),

  "useCases.card.get_unstuck.title": "Sal del bloqueo",
  "useCases.card.get_unstuck.question": "¿Qué se te hace demasiado grande para empezar?",
  "useCases.card.get_unstuck.why": "Convierte una tarea abrumadora en un primer paso pequeño y un plan breve.",
  "useCases.card.get_unstuck.exampleSource": "Sigo evitando limpiar la cochera. Se me hace enorme y no sé por dónde empezar.",
  "useCases.card.get_unstuck.exampleOutput": output("get_unstuck", "es"),

  "useCases.card.think_decision.title": "Piensa una decisión",
  "useCases.card.think_decision.question": "¿Qué estás decidiendo y qué es lo que más importa?",
  "useCases.card.think_decision.why": "Saca de tu cabeza la decisión, las ventajas, las desventajas y el siguiente paso.",
  "useCases.card.think_decision.exampleSource": "Estoy decidiendo si acepto el nuevo puesto. Paga más, pero significa dos tardes fuera de casa cada semana. Quiero crecer sin perderme la hora de dormir de mis hijos todas las noches.",
  "useCases.card.think_decision.exampleOutput": output("think_decision", "es"),

  "useCases.card.difficult_message.title": "Di lo difícil",
  "useCases.card.difficult_message.question": "¿A quién le escribes y qué quieres decirle?",
  "useCases.card.difficult_message.why": "Convierte la versión sin filtro en un mensaje que sí puedas enviar.",
  "useCases.card.difficult_message.exampleSource": "Necesito escribirle a Daniel que no puedo cubrir su turno del sábado. Ya cambié uno este mes y no quiero que parezca que estoy fallándole al equipo.",
  "useCases.card.difficult_message.exampleOutput": output("difficult_message", "es"),

  "useCases.card.appointment_prep.title": "Prepara una cita",
  "useCases.card.appointment_prep.question": "¿Qué necesitas preguntar y recordar?",
  "useCases.card.appointment_prep.why": "Llega con una lista breve en lugar de intentar recordarlo todo.",
  "useCases.card.appointment_prep.exampleSource": "En la cita del jueves quiero preguntar por el mareo, si el nuevo medicamento podría causarlo y qué estudios son realmente necesarios.",
  "useCases.card.appointment_prep.exampleOutput": output("appointment_prep", "es"),

  "useCases.card.family_story.title": "Guarda una historia familiar",
  "useCases.card.family_story.question": "¿Qué historia quieres que conserve tu familia?",
  "useCases.card.family_story.why": "Cuenta un recuerdo ahora y consérvalo como notas organizadas para exportar.",
  "useCases.card.family_story.exampleSource": "Mi abuela hacía tortillas todos los domingos. Nunca medía nada. Aplastaba la masa entre las manos mientras sonaba el radio y toda la cocina olía a maíz tostado. Quiero que mis hijos recuerden que me enseñó a cocinar al tanteo, no con receta.",
  "useCases.card.family_story.exampleOutput": output("family_story", "es"),

  "useCases.card.weekly_review.title": "Revisa tu semana",
  "useCases.card.weekly_review.question": "¿Qué pasó esta semana que quieres conservar?",
  "useCases.card.weekly_review.why": "Una revisión de dos minutos se vuelve un resumen para retomar la próxima semana.",
  "useCases.card.weekly_review.exampleSource": "Esta semana lanzamos la corrección de facturación, por fin ordené el papeleo viejo y tuve una buena plática con mamá. No hice tanto ejercicio como planeaba. La próxima semana quiero proteger dos mañanas para trabajo concentrado.",
  "useCases.card.weekly_review.exampleOutput": output("weekly_review", "es"),

  "useCases.card.meeting_debrief.title": "Resume una reunión",
  "useCases.card.meeting_debrief.question": "¿Qué se decidió, quién es responsable y qué sigue abierto?",
  "useCases.card.meeting_debrief.why": "Obtén responsables, fechas, decisiones y preguntas abiertas en una sola pasada.",
  "useCases.card.meeting_debrief.exampleSource": "En la reunión de producto de hoy, Ana quedó en actualizar el texto de bienvenida para el viernes. Yo voy a probar el nuevo registro el martes. Todavía no sabemos si legal tiene que revisar el aviso de privacidad y de eso depende la fecha de lanzamiento.",
  "useCases.card.meeting_debrief.exampleOutput": output("meeting_debrief", "es"),

  "useCases.card.project_plan.title": "Planea un proyecto",
  "useCases.card.project_plan.question": "¿Qué quieres terminar y para cuándo?",
  "useCases.card.project_plan.why": "Convierte una idea general en etapas, hitos y la siguiente acción.",
  "useCases.card.project_plan.exampleSource": "Quiero lanzar un taller comunitario pequeño en seis semanas. Necesitamos un lugar, tres facilitadores, materiales impresos y una página de registro. El mayor riesgo es que todavía no confirmamos el lugar.",
  "useCases.card.project_plan.exampleOutput": output("project_plan", "es"),

  "useCases.card.study_lesson.title": "Estudia una lección",
  "useCases.card.study_lesson.question": "¿Qué tema estás estudiando?",
  "useCases.card.study_lesson.why": "Convierte una clase, un documento o tus notas en una guía de estudio.",
  "useCases.card.study_lesson.exampleSource": "La fotosíntesis convierte la energía luminosa en energía química en las plantas. La clorofila de los cloroplastos absorbe sobre todo luz roja y azul. En las reacciones dependientes de la luz se divide el agua y se libera oxígeno. Después, el ciclo de Calvin usa ATP y NADPH para fijar dióxido de carbono en azúcares. Las plantas C4 reducen la fotorrespiración al concentrar dióxido de carbono alrededor de la rubisco.",
  "useCases.card.study_lesson.exampleOutput": output("study_lesson", "es"),

  "useCases.card.anki_cards.title": "Crea tarjetas Anki",
  "useCases.card.anki_cards.question": "¿Qué material necesitas memorizar?",
  "useCases.card.anki_cards.why": "Convierte notas existentes en un CSV para Anki, Quizlet u otra herramienta de repaso.",
  "useCases.card.anki_cards.exampleSource": "La Luna es el único satélite natural de la Tierra. Está a unos 384,400 kilómetros de distancia en promedio. Siempre vemos casi la misma cara porque está acoplada por marea. Los mares lunares son llanuras oscuras formadas por lava basáltica antigua. La Luna no tiene una atmósfera sustancial, así que su temperatura cambia bruscamente.",
  "useCases.card.anki_cards.exampleOutput": output("anki_cards", "es"),

  "useCases.card.idea_to_post.title": "Convierte una idea en publicación",
  "useCases.card.idea_to_post.question": "¿Qué quieres decir y a quién?",
  "useCases.card.idea_to_post.why": "Da forma a una idea en una publicación de LinkedIn sin perder tu voz.",
  "useCases.card.idea_to_post.exampleSource": "He notado que los equipos pequeños adoptan IA más rápido cuando empiezan con una tarea repetida en lugar de una gran estrategia. Ayudamos a una organización de tres personas a automatizar primero el seguimiento de reuniones. Ahorraron unas horas por semana y después encontraron el siguiente uso por su cuenta.",
  "useCases.card.idea_to_post.exampleOutput": output("idea_to_post", "es"),
};

export const USE_CASE_EXAMPLE_META = USE_CASE_EXAMPLE_RUN;
