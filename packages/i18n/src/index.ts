export type Locale = "en" | "es";

export const LOCALES: readonly Locale[] = ["en", "es"];

export const LOCALE_NAMES: Record<Locale, string> = { en: "English", es: "Español" };

/** Crew-facing text. Every key must exist in both languages (the compiler enforces it). */
const en = {
  "signin.title": "Sign in",
  "signin.phone": "Phone number",
  "signin.sendCode": "Text me a code",
  "signin.code": "6-digit code",
  "signin.verify": "Sign in",
  "signin.badCode": "That code didn't work. Check it and try again.",
  "signin.noAccess": "This phone number doesn't have access yet. Ask the office to invite you.",
  "signin.textsOff": "Text sign-in isn't turned on yet. Ask the office.",
  "sms.code": "{company}: your sign-in code is {code}. It expires in 10 minutes.",
  "jobs.today": "Today's jobs",
  "jobs.upcoming": "Coming up",
  "jobs.none": "No jobs assigned to you. The office will add you to a job.",
  "job.address": "Address",
  "job.crew": "Crew",
  "job.directions": "Directions",
  "steps.title": "Job steps",
  "steps.tearOff": "Tear-off done",
  "steps.dryIn": "Dried in",
  "steps.shingles": "Shingles installed",
  "steps.cleanup": "Cleanup done",
  "steps.finalWalk": "Final walk",
  "steps.markDone": "Mark done",
  "photos.add": "Add photos",
  "notes.add": "Add a note",
  "issues.title": "Issues and extras",
  "issues.add": "Report an issue",
  "issues.decking": "Rotten decking",
  "issues.extraSheets": "Extra sheets needed",
  "issues.other": "Other problem",
  "issues.sheetCount": "How many sheets?",
  "issues.sent": "Sent to the office.",
  "settings.language": "Language",
  "common.save": "Save",
  "common.cancel": "Cancel",
  "common.offline": "You're offline. We'll send this when you have signal.",
  "crew.signinTitle": "Sign in to your jobs",
  "crew.signinBody": "Tap the button to sign in on this phone. You'll stay signed in for 30 days.",
  "crew.signinButton": "Sign in",
  "crew.linkExpired": "This link has expired or was already used. Ask the office for a new one.",
  "crew.signOut": "Sign out",
  "crew.hello": "Hi, {name}",
  "jobs.recent": "Recent",
  "job.call": "Call homeowner",
  "job.roof": "Roof",
  "job.squares": "{n} squares",
  "job.pitch": "{p} pitch",
  "job.layers": "Layers to tear off: {n}",
  "job.decking": "Decking planned: {n} sheets",
  "job.shingle": "Shingle",
  "job.materials": "Materials ordered",
  "job.noMaterials": "The materials list shows here once the order is placed.",
  "job.back": "All jobs",
  "job.completeNote": "The office marked this job complete.",
  "job.started": "Job started. The office can see it.",
  "steps.flashing": "Flashing and vents done",
  "steps.undo": "Undo",
  "steps.doneBy": "Done by {name}",
  "steps.progress": "{done} of {total} steps done",
  "photos.title": "Photos",
  "photos.none": "No photos yet.",
  "photos.step": "Which step?",
  "photos.general": "General",
  "photos.uploading": "Uploading…",
  "photos.saved": "Photo saved.",
  "photos.tooBig": "That photo is too big. Try again.",
  "photos.notImage": "That file isn't a photo.",
  "photos.failed": "The photo didn't upload. Check your signal and try again.",
  "notes.title": "Notes for the office",
  "notes.placeholder": "What should the office know?",
  "notes.send": "Send",
  "notes.needText": "Write something first.",
  "notes.none": "Nothing sent yet.",
  "notes.seen": "Seen by office",
  "issues.kind": "What's the problem?",
  "issues.details": "Details",
  "issues.needSheets": "Enter how many sheets.",
  "stage.scheduled": "Scheduled",
  "stage.in_progress": "In progress",
  "stage.complete": "Complete",
  "common.today": "Today",
  "common.tomorrow": "Tomorrow",
} as const;

export type MessageKey = keyof typeof en;

const es: Record<MessageKey, string> = {
  "signin.title": "Iniciar sesión",
  "signin.phone": "Número de teléfono",
  "signin.sendCode": "Envíame un código",
  "signin.code": "Código de 6 dígitos",
  "signin.verify": "Entrar",
  "signin.badCode": "Ese código no funcionó. Revísalo e intenta de nuevo.",
  "signin.noAccess": "Este número todavía no tiene acceso. Pide a la oficina que te invite.",
  "signin.textsOff": "El inicio de sesión por mensaje aún no está activado. Pregunta en la oficina.",
  // Kept to letters that fit a single plain text message (no á, í, ó, ú).
  "sms.code": "{company}: tu codigo para entrar es {code}. Vence en 10 minutos.",
  "jobs.today": "Trabajos de hoy",
  "jobs.upcoming": "Próximos",
  "jobs.none": "No tienes trabajos asignados. La oficina te agregará a un trabajo.",
  "job.address": "Dirección",
  "job.crew": "Cuadrilla",
  "job.directions": "Cómo llegar",
  "steps.title": "Pasos del trabajo",
  "steps.tearOff": "Techo quitado",
  "steps.dryIn": "Techo protegido",
  "steps.shingles": "Tejas instaladas",
  "steps.cleanup": "Limpieza terminada",
  "steps.finalWalk": "Revisión final",
  "steps.markDone": "Marcar como hecho",
  "photos.add": "Agregar fotos",
  "notes.add": "Agregar una nota",
  "issues.title": "Problemas y extras",
  "issues.add": "Reportar un problema",
  "issues.decking": "Madera podrida",
  "issues.extraSheets": "Se necesitan más hojas",
  "issues.other": "Otro problema",
  "issues.sheetCount": "¿Cuántas hojas?",
  "issues.sent": "Enviado a la oficina.",
  "settings.language": "Idioma",
  "common.save": "Guardar",
  "common.cancel": "Cancelar",
  "common.offline": "No tienes señal. Lo enviaremos cuando tengas conexión.",
  "crew.signinTitle": "Entra a tus trabajos",
  "crew.signinBody": "Toca el botón para entrar en este teléfono. Te quedarás conectado por 30 días.",
  "crew.signinButton": "Entrar",
  "crew.linkExpired": "Este enlace venció o ya se usó. Pide uno nuevo a la oficina.",
  "crew.signOut": "Salir",
  "crew.hello": "Hola, {name}",
  "jobs.recent": "Recientes",
  "job.call": "Llamar al cliente",
  "job.roof": "Techo",
  "job.squares": "{n} cuadros",
  "job.pitch": "Inclinación {p}",
  "job.layers": "Capas para quitar: {n}",
  "job.decking": "Madera prevista: {n} hojas",
  "job.shingle": "Teja",
  "job.materials": "Materiales pedidos",
  "job.noMaterials": "La lista de materiales aparece aquí cuando se haga el pedido.",
  "job.back": "Todos los trabajos",
  "job.completeNote": "La oficina marcó este trabajo como terminado.",
  "job.started": "Trabajo iniciado. La oficina lo puede ver.",
  "steps.flashing": "Tapajuntas y ventilas listos",
  "steps.undo": "Deshacer",
  "steps.doneBy": "Hecho por {name}",
  "steps.progress": "{done} de {total} pasos hechos",
  "photos.title": "Fotos",
  "photos.none": "Aún no hay fotos.",
  "photos.step": "¿Qué paso?",
  "photos.general": "General",
  "photos.uploading": "Subiendo…",
  "photos.saved": "Foto guardada.",
  "photos.tooBig": "Esa foto es muy grande. Intenta de nuevo.",
  "photos.notImage": "Ese archivo no es una foto.",
  "photos.failed": "La foto no se subió. Revisa tu señal e intenta de nuevo.",
  "notes.title": "Notas para la oficina",
  "notes.placeholder": "¿Qué debe saber la oficina?",
  "notes.send": "Enviar",
  "notes.needText": "Escribe algo primero.",
  "notes.none": "Nada enviado todavía.",
  "notes.seen": "Visto por la oficina",
  "issues.kind": "¿Cuál es el problema?",
  "issues.details": "Detalles",
  "issues.needSheets": "Escribe cuántas hojas.",
  "stage.scheduled": "Programado",
  "stage.in_progress": "En progreso",
  "stage.complete": "Terminado",
  "common.today": "Hoy",
  "common.tomorrow": "Mañana",
};

const MESSAGES: Record<Locale, Record<MessageKey, string>> = { en, es };

export function isLocale(value: unknown): value is Locale {
  return value === "en" || value === "es";
}

/** Text for a key in the person's language, with {placeholders} filled in. */
export function t(locale: Locale, key: MessageKey, vars: Record<string, string | number> = {}): string {
  const template = MESSAGES[locale][key];
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : match,
  );
}

/** Placeholder names used by a message, for checks. */
export function placeholders(locale: Locale, key: MessageKey): string[] {
  return [...MESSAGES[locale][key].matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? "").sort();
}

export function allKeys(): MessageKey[] {
  return Object.keys(en) as MessageKey[];
}

// GSM-7 basic set: texts using only these letters fit 160 per message; anything else
// (for example á, í, ó, ú) switches the whole text to 70 per message and doubles cost.
const GSM7 =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";

/** Characters a single text message can hold for this text. */
export function smsSegmentLimit(text: string): 160 | 70 {
  return [...text].every((ch) => GSM7.includes(ch)) ? 160 : 70;
}
