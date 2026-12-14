import { createHash } from "node:crypto";
import { type CalendarProvider } from "@shared/schema";
import { storage } from "./storage";
import { resolveUserOAuthToken } from "./connector-service";

export type PublicCalendarProvider = Pick<CalendarProvider, "id" | "provider" | "label" | "enabled" | "createdAt">;

export function toPublicCalendarProvider(provider: CalendarProvider): PublicCalendarProvider {
  return {
    id: provider.id,
    provider: provider.provider,
    label: provider.label,
    enabled: provider.enabled,
    createdAt: provider.createdAt,
  };
}

export type CalendarProviderType = "google_calendar" | "outlook" | "ical_download" | "custom_api" | "caldav_nextcloud";

export interface ParsedEvent {
  title: string;
  description?: string;
  location?: string;
  startDate: string;
  startTime?: string;
  endDate?: string;
  endTime?: string;
  allDay?: boolean;
  recurrence?: string;
  attendees?: string[];
}

const MONTH_NAME_TO_NUMBER: Record<string, string> = {
  jan: "01",
  january: "01",
  feb: "02",
  february: "02",
  mar: "03",
  march: "03",
  apr: "04",
  april: "04",
  may: "05",
  jun: "06",
  june: "06",
  jul: "07",
  july: "07",
  aug: "08",
  august: "08",
  sep: "09",
  sept: "09",
  september: "09",
  oct: "10",
  october: "10",
  nov: "11",
  november: "11",
  dec: "12",
  december: "12",
};

function isPlaceholderEmpty(raw?: string): boolean {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return true;
  return /^(?:\(?\s*(?:none|n\/a|null|empty|not specified|not stated|not provided|no [^)]*)\s*\)?|[-—–]+|""|'')$/i.test(
    trimmed,
  );
}

function cleanOptionalField(raw?: string): string {
  const trimmed = String(raw || "").trim();
  return isPlaceholderEmpty(trimmed) ? "" : trimmed;
}

function normalizeIsoDate(raw?: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  const isoMatch = trimmed.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) return isoMatch[1];

  // Natural English date: e.g. "Friday, December 25, 2026" or "Dec 25th, 2026"
  const naturalMatch = trimmed.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i,
  );
  if (naturalMatch) {
    const month = MONTH_NAME_TO_NUMBER[naturalMatch[1].toLowerCase()];
    const day = String(parseInt(naturalMatch[2], 10)).padStart(2, "0");
    const year = naturalMatch[3];
    if (month) return `${year}-${month}-${day}`;
  }
  return "";
}

function normalizeTime24(raw?: string): string {
  const trimmed = String(raw || "").trim();
  if (isPlaceholderEmpty(trimmed) || /\ball[\s-]?day\b/i.test(trimmed)) return "";

  const hmMatch = trimmed.match(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?\b/i);
  if (hmMatch) {
    let hours = parseInt(hmMatch[1], 10);
    const mins = parseInt(hmMatch[2], 10);
    const ampm = hmMatch[4]?.toUpperCase();
    if (ampm === "PM" && hours < 12) hours += 12;
    if (ampm === "AM" && hours === 12) hours = 0;
    if (hours >= 0 && hours <= 23 && mins >= 0 && mins <= 59) {
      return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
    }
  }

  const hOnlyMatch = trimmed.match(/\b(\d{1,2})\s*(AM|PM)\b/i);
  if (hOnlyMatch) {
    let hours = parseInt(hOnlyMatch[1], 10);
    const ampm = hOnlyMatch[2].toUpperCase();
    if (ampm === "PM" && hours < 12) hours += 12;
    if (ampm === "AM" && hours === 12) hours = 0;
    if (hours >= 0 && hours <= 23) {
      return `${String(hours).padStart(2, "0")}:00`;
    }
  }

  return "";
}

function parseAttendeesValue(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item || "").trim()).filter((item) => !isPlaceholderEmpty(item));
  }
  const str = String(raw || "").trim();
  if (isPlaceholderEmpty(str)) return [];
  if (str.startsWith("[")) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item || "").trim()).filter((item) => !isPlaceholderEmpty(item));
      }
    } catch {}
  }
  return str
    .split(/[,;]/)
    .map((item) => item.trim())
    .filter((item) => !isPlaceholderEmpty(item));
}

function normalizeParsedEvent(raw: Record<string, any>): ParsedEvent | null {
  const title = cleanOptionalField(raw.title);
  const startDate = normalizeIsoDate(raw.startDate);
  if (!title || !startDate) return null;

  const endDate = normalizeIsoDate(raw.endDate) || startDate;
  const startTime = normalizeTime24(raw.startTime);
  const endTime = normalizeTime24(raw.endTime);
  const rawAllDay = raw.allDay;
  const allDay =
    typeof rawAllDay === "boolean"
      ? rawAllDay || !startTime
      : typeof rawAllDay === "string"
        ? /^true$/i.test(rawAllDay.trim()) || !startTime
        : !startTime;

  return {
    title,
    description: cleanOptionalField(raw.description),
    location: cleanOptionalField(raw.location),
    startDate,
    startTime: allDay ? "" : startTime,
    endDate,
    endTime: allDay ? "" : endTime,
    allDay,
    recurrence: cleanOptionalField(raw.recurrence),
    attendees: parseAttendeesValue(raw.attendees),
  };
}

function parseKeyValueEventSection(sectionText: string): ParsedEvent[] {
  const results: ParsedEvent[] = [];
  let draft: Record<string, any> = {};

  const flushDraft = () => {
    const normalized = normalizeParsedEvent(draft);
    if (normalized) results.push(normalized);
    draft = {};
  };

  const lines = sectionText.split(/\r?\n/);
  for (const rawLine of lines) {
    const stripped = rawLine
      .trim()
      .replace(/^[-*•]\s+/, "")
      .replace(/^\*\*([^*]+)\*\*\s*:/, "$1:")
      .replace(/^__([^_]+)__\s*:/, "$1:");
    if (!stripped) continue;

    const kvMatch = stripped.match(/^([a-zA-Z][a-zA-Z0-9 _-]{1,24})\s*:\s*(.*)$/);
    if (!kvMatch) continue;

    const key = kvMatch[1].toLowerCase().replace(/[\s_-]+/g, "");
    const value = kvMatch[2].trim();

    if (key === "title" || key === "event" || key === "summary") {
      if (draft.title && draft.startDate) {
        flushDraft();
      }
      if (value) draft.title = value;
      continue;
    }
    if (key === "description" || key === "notes") {
      if (value) draft.description = value;
      continue;
    }
    if (key === "location" || key === "where") {
      if (value) draft.location = value;
      continue;
    }
    if (key === "startdate" || key === "date") {
      const iso = normalizeIsoDate(value);
      if (iso) draft.startDate = iso;
      continue;
    }
    if (key === "enddate") {
      const iso = normalizeIsoDate(value);
      if (iso) draft.endDate = iso;
      continue;
    }
    if (key === "starttime" || key === "time") {
      const rangeParts = value.split(/\s*(?:-|–|—|\bto\b)\s*/i);
      if (rangeParts.length === 2 && normalizeTime24(rangeParts[0]) && normalizeTime24(rangeParts[1])) {
        draft.startTime = normalizeTime24(rangeParts[0]);
        draft.endTime = normalizeTime24(rangeParts[1]);
        draft.allDay = false;
      } else {
        draft.startTime = value;
        if (/\ball[\s-]?day\b/i.test(value)) draft.allDay = true;
      }
      continue;
    }
    if (key === "endtime") {
      draft.endTime = value;
      continue;
    }
    if (key === "allday") {
      if (/^(true|yes)$/i.test(value)) draft.allDay = true;
      else if (/^(false|no)$/i.test(value)) draft.allDay = false;
      continue;
    }
    if (key === "recurrence") {
      draft.recurrence = value;
      continue;
    }
    if (key === "attendees") {
      if (value) draft.attendees = parseAttendeesValue(value);
      continue;
    }
  }

  flushDraft();
  return results;
}

export function parseEventJson(content: string): ParsedEvent[] {
  const events: ParsedEvent[] = [];

  const jsonMatch = content.match(/```json\s*([\s\S]*?)```/i);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1]);
      const arr = Array.isArray(parsed) ? parsed : parsed.events || [parsed];
      for (const e of arr) {
        const normalized = e && typeof e === "object" ? normalizeParsedEvent(e) : null;
        if (normalized) events.push(normalized);
      }
    } catch {}
  }

  if (events.length === 0) {
    const candidates: string[] = [content.trim()];
    const strippedLabel = content.trim().replace(/^json\s+/i, "").trim();
    if (strippedLabel !== candidates[0]) candidates.push(strippedLabel);
    const arrayMatch = content.match(/\[\s*\{[\s\S]*\}\s*\]/);
    if (arrayMatch) candidates.push(arrayMatch[0]);

    for (const candidate of candidates) {
      if (events.length > 0) break;
      try {
        const parsed = JSON.parse(candidate);
        const arr = Array.isArray(parsed) ? parsed : parsed.events || [parsed];
        for (const e of arr) {
          const normalized = e && typeof e === "object" ? normalizeParsedEvent(e) : null;
          if (normalized) events.push(normalized);
        }
      } catch {}
    }
  }

  if (events.length === 0) {
    // Plain-text / non-markdown conversions often emit a "CALENDAR FIELDS" key-value
    // section instead of fenced JSON. Prefer that dedicated section first so we don't
    // duplicate an earlier prose SUMMARY section.
    const fieldsHeaderMatch = content.match(/(?:^|\n)\s*(?:#{1,6}\s*)?CALENDAR FIELDS[^\n]*\n([\s\S]*)$/i);
    if (fieldsHeaderMatch) {
      const parsedFields = parseKeyValueEventSection(fieldsHeaderMatch[1]);
      if (parsedFields.length > 0) {
        return parsedFields;
      }
    }

    const fallbackParsed = parseKeyValueEventSection(content);
    if (fallbackParsed.length > 0) {
      return fallbackParsed;
    }
  }

  return events;
}

function padZero(n: number): string {
  return n.toString().padStart(2, "0");
}

function formatIcsDate(dateStr: string, timeStr?: string): string {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) {
    const today = new Date();
    return `${today.getFullYear()}${padZero(today.getMonth() + 1)}${padZero(today.getDate())}`;
  }

  const year = d.getFullYear();
  const month = padZero(d.getMonth() + 1);
  const day = padZero(d.getDate());

  if (timeStr) {
    const timeParts = timeStr.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
    if (timeParts) {
      let hours = parseInt(timeParts[1]);
      const mins = parseInt(timeParts[2]);
      const secs = timeParts[3] ? parseInt(timeParts[3]) : 0;
      const ampm = timeParts[4];
      if (ampm) {
        if (ampm.toUpperCase() === "PM" && hours < 12) hours += 12;
        if (ampm.toUpperCase() === "AM" && hours === 12) hours = 0;
      }
      return `${year}${month}${day}T${padZero(hours)}${padZero(mins)}${padZero(secs)}`;
    }
  }

  return `${year}${month}${day}`;
}

function escapeIcsText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

function generateUid(): string {
  return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}@promptforms.ai`;
}

export function generateIcsContent(events: ParsedEvent[]): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//promptforms//Calendar Event//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];

  for (const event of events) {
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${generateUid()}`);
    lines.push(`DTSTAMP:${formatIcsDate(new Date().toISOString())}T000000Z`);

    if (event.allDay || !event.startTime) {
      lines.push(`DTSTART;VALUE=DATE:${formatIcsDate(event.startDate)}`);
      if (event.endDate) {
        const end = new Date(event.endDate);
        end.setDate(end.getDate() + 1);
        lines.push(`DTEND;VALUE=DATE:${formatIcsDate(end.toISOString())}`);
      }
    } else {
      lines.push(`DTSTART:${formatIcsDate(event.startDate, event.startTime)}`);
      if (event.endDate && event.endTime) {
        lines.push(`DTEND:${formatIcsDate(event.endDate, event.endTime)}`);
      } else if (event.endTime) {
        lines.push(`DTEND:${formatIcsDate(event.startDate, event.endTime)}`);
      }
    }

    lines.push(`SUMMARY:${escapeIcsText(event.title)}`);
    if (event.description) {
      lines.push(`DESCRIPTION:${escapeIcsText(event.description)}`);
    }
    if (event.location) {
      lines.push(`LOCATION:${escapeIcsText(event.location)}`);
    }
    if (event.attendees) {
      for (const attendee of event.attendees) {
        if (attendee.includes("@")) {
          lines.push(`ATTENDEE;CN=${attendee}:mailto:${attendee}`);
        }
      }
    }
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

export function generateGoogleCalendarUrl(event: ParsedEvent): string {
  const base = "https://calendar.google.com/calendar/r/eventedit";
  const params = new URLSearchParams();

  params.set("text", event.title);

  if (event.allDay || !event.startTime) {
    const start = formatIcsDate(event.startDate).replace(/T.*/, "");
    let end = start;
    if (event.endDate) {
      const endD = new Date(event.endDate);
      endD.setDate(endD.getDate() + 1);
      end = formatIcsDate(endD.toISOString()).replace(/T.*/, "");
    }
    params.set("dates", `${start}/${end}`);
  } else {
    const start = formatIcsDate(event.startDate, event.startTime);
    let end = start;
    if (event.endTime) {
      end = formatIcsDate(event.endDate || event.startDate, event.endTime);
    }
    params.set("dates", `${start}/${end}`);
  }

  if (event.description) params.set("details", event.description);
  if (event.location) params.set("location", event.location);

  return `${base}?${params.toString()}`;
}

export function generateOutlookCalendarUrl(event: ParsedEvent): string {
  const base = "https://outlook.live.com/calendar/0/action/compose";
  const params = new URLSearchParams();

  params.set("subject", event.title);
  params.set("rru", "addevent");

  if (event.startDate) {
    const d = new Date(event.startDate);
    if (event.startTime) {
      const tp = event.startTime.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
      if (tp) {
        let h = parseInt(tp[1]);
        const ampm = tp[4];
        if (ampm?.toUpperCase() === "PM" && h < 12) h += 12;
        if (ampm?.toUpperCase() === "AM" && h === 12) h = 0;
        d.setHours(h, parseInt(tp[2]), 0);
      }
    }
    params.set("startdt", d.toISOString());
    if (event.endDate && event.endTime) {
      const e = new Date(event.endDate);
      const tp2 = event.endTime.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
      if (tp2) {
        let h = parseInt(tp2[1]);
        const ampm = tp2[4];
        if (ampm?.toUpperCase() === "PM" && h < 12) h += 12;
        if (ampm?.toUpperCase() === "AM" && h === 12) h = 0;
        e.setHours(h, parseInt(tp2[2]), 0);
      }
      params.set("enddt", e.toISOString());
    }
  }

  if (event.allDay) params.set("allday", "true");
  if (event.description) params.set("body", event.description);
  if (event.location) params.set("location", event.location);

  return `${base}?${params.toString()}`;
}

export async function getAllCalendarProviders(userId: string): Promise<CalendarProvider[]> {
  const providers = await storage.calendarProviders.getByUser(userId);
  providers.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return providers;
}

export async function addCalendarProvider(userId: string, provider: CalendarProviderType, label: string, config: any): Promise<CalendarProvider> {
  return await storage.calendarProviders.create({
    id: "",
    userId,
    provider,
    label,
    config,
    enabled: 1,
    createdAt: new Date().toISOString()
  });
}

export async function updateCalendarProvider(id: string, userId: string, updates: { enabled?: number; label?: string; config?: any }): Promise<CalendarProvider | null> {
  const existing = await storage.calendarProviders.get(id);
  if (!existing || existing.userId !== userId) return null;

  return await storage.calendarProviders.update(id, updates);
}

export async function removeCalendarProvider(id: string, userId: string): Promise<boolean> {
  const existing = await storage.calendarProviders.get(id);
  if (!existing || existing.userId !== userId) return false;

  return await storage.calendarProviders.delete(id);
}

export function buildGoogleEventBody(event: ParsedEvent, requestedTimeZone?: string): Record<string, unknown> {
  const timeZone = normalizeTimeZone(requestedTimeZone);
  const body: Record<string, unknown> = { summary: event.title };
  if (event.description) body.description = event.description;
  if (event.location) body.location = event.location;

  if (event.allDay || !event.startTime) {
    const startDate = event.startDate;
    const exclusiveEnd = new Date(`${event.endDate || startDate}T00:00:00`);
    exclusiveEnd.setDate(exclusiveEnd.getDate() + 1);
    body.start = { date: startDate };
    body.end = { date: exclusiveEnd.toISOString().slice(0, 10) };
  } else {
    const start = parseLocalEventDateTime(event.startDate, event.startTime);
    const end = event.endTime
      ? parseLocalEventDateTime(event.endDate || event.startDate, event.endTime)
      : addMinutesToLocalDateTime(start, 60);
    body.start = { dateTime: start, timeZone };
    body.end = { dateTime: end, timeZone };
  }

  if (event.attendees?.length) {
    body.attendees = event.attendees
      .filter((email) => email.includes("@"))
      .map((email) => ({ email }));
  }
  if (event.recurrence) body.recurrence = [event.recurrence];

  // Google accepts lowercase base32hex IDs. A deterministic ID makes a retry
  // idempotent, so an interrupted request cannot create the same event twice.
  const digest = createHash("sha256")
    .update(JSON.stringify(body))
    .digest("hex");
  body.id = digest.slice(0, 32);
  return body;
}

function parseLocalEventDateTime(date: string, time: string): string {
  const match = String(time).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!match) throw new Error("Invalid event time.");
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] || 0);
  const meridiem = match[4]?.toUpperCase();
  if (meridiem === "PM" && hours < 12) hours += 12;
  if (meridiem === "AM" && hours === 12) hours = 0;
  if (hours > 23 || minutes > 59 || seconds > 59) throw new Error("Invalid event time.");

  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) throw new Error("Invalid event date.");
  return `${date}T${padZero(hours)}:${padZero(minutes)}:${padZero(seconds)}`;
}

function addMinutesToLocalDateTime(value: string, minutes: number): string {
  const parsed = new Date(`${value}Z`);
  if (Number.isNaN(parsed.getTime())) throw new Error("Invalid event date.");
  parsed.setUTCMinutes(parsed.getUTCMinutes() + minutes);
  return parsed.toISOString().slice(0, 19);
}

function normalizeTimeZone(value?: string): string {
  const candidate = String(value || "UTC").trim();
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format();
    return candidate;
  } catch {
    return "UTC";
  }
}

async function createGoogleCalendarEvent(event: ParsedEvent, accessToken: string): Promise<boolean> {
  try {
    const body: any = {
      summary: event.title,
    };
    if (event.description) body.description = event.description;
    if (event.location) body.location = event.location;

    if (event.allDay || !event.startTime) {
      body.start = { date: event.startDate };
      body.end = { date: event.endDate || event.startDate };
    } else {
      const startDt = new Date(`${event.startDate}T${event.startTime}`);
      body.start = { dateTime: startDt.toISOString() };
      if (event.endTime) {
        const endDt = new Date(`${event.endDate || event.startDate}T${event.endTime}`);
        body.end = { dateTime: endDt.toISOString() };
      } else {
        const endDt = new Date(startDt.getTime() + 60 * 60 * 1000);
        body.end = { dateTime: endDt.toISOString() };
      }
    }

    if (event.attendees?.length) {
      body.attendees = event.attendees.filter(a => a.includes('@')).map(email => ({ email }));
    }

    const res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function createCalDAVEvent(event: ParsedEvent, config: { caldavUrl: string; username: string; password: string }): Promise<boolean> {
  try {
    const uid = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}@proset`;
    const icsContent = generateIcsContent([event]);
    const singleEvent = icsContent.replace(/UID:.*\r?\n/, `UID:${uid}\r\n`);
    const calUrl = config.caldavUrl.replace(/\/$/, "");
    const eventUrl = `${calUrl}/${uid}.ics`;

    const res = await fetch(eventUrl, {
      method: "PUT",
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        Authorization: "Basic " + Buffer.from(`${config.username}:${config.password}`).toString("base64"),
      },
      body: singleEvent,
    });
    return res.ok || res.status === 201;
  } catch {
    return false;
  }
}

export async function exportToCalendarProvider(provider: CalendarProvider, events: ParsedEvent[], userId: string, timeZone?: string): Promise<{ success: boolean; error?: string; urls?: string[]; created?: number }> {
  const config = provider.config as any;

  switch (provider.provider) {
    case "google_calendar": {
      if (config.useOAuth) {
        try {
          const { token } = await resolveUserOAuthToken(userId, "google_calendar");
          let created = 0;
          for (const event of events) {
            if (await createGoogleCalendarEvent(event, token)) created++;
          }
          return { success: true, created };
        } catch (err: any) {
          return { success: false, error: `Google Calendar error: ${err.message}` };
        }
      }
      const urls = events.map(e => generateGoogleCalendarUrl(e));
      return { success: true, urls };
    }
    case "outlook": {
      const urls = events.map(e => generateOutlookCalendarUrl(e));
      return { success: true, urls };
    }
    case "caldav_nextcloud": {
      if (!config?.caldavUrl || !config?.username || !config?.password) {
        return { success: false, error: "CalDAV URL, username, and password are required" };
      }
      try {
        let created = 0;
        for (const event of events) {
          if (await createCalDAVEvent(event, config)) created++;
        }
        return { success: true, created };
      } catch (err: any) {
        return { success: false, error: err.message };
      }
    }
    case "custom_api": {
      if (!config?.webhookUrl) {
        return { success: false, error: "Webhook URL not configured" };
      }
      try {
        const res = await fetch(config.webhookUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
          },
          body: JSON.stringify({ events }),
        });
        if (!res.ok) {
          return { success: false, error: `API returned ${res.status}` };
        }
        return { success: true };
      } catch (err: any) {
        return { success: false, error: err.message };
      }
    }
    default:
      return { success: false, error: "Unknown provider type" };
  }
}
