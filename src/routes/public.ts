// Public read-only API (students) — درس من

import { Hono } from 'hono';
import type { Env } from '../index.ts';
import type { Announcement, AttachmentMeta, Lesson, Task } from '../types.ts';
import { downloadHeaders } from '../attachments.ts';
import { tgConfig, tgFileUrl } from '../telegram.ts';

const WEEK_DAYS = 7;

const publicRoutes = new Hono<{ Bindings: Env }>();

/** lessons with subject info + rotating alt subject + latest homework + attachment counts */
// بازه‌ی نمایش تکالیف: از n روز گذشته تا n روز آینده (وقتِ تهران)
const HW_RANGE_DAYS = { past: 21, future: 45 };

function tehranDateUTC(offsetDays = 0): string {
  // تاریخِ تهران (UTC+3:30) به شکل YYYY-MM-DD
  const now = Date.now() + 3.5 * 3600_000 + offsetDays * 86_400_000;
  return new Date(now).toISOString().slice(0, 10);
}

/** بازه‌ی مرئیِ تقویم: از «۲۱ روز قبل» تا «۴۵ روز بعد» — پوشش ۲ ماه جلالی */
export function hwRange(): { from: string; to: string } {
  return { from: tehranDateUTC(-HW_RANGE_DAYS.past), to: tehranDateUTC(HW_RANGE_DAYS.future) };
}

function lessonQuery() {
  // تکالیفِ هر درس در بازه‌ی مرئی — با تاریخ. چند هفته = چند ردیف per lesson.
  const { from, to } = hwRange();
  return `
    SELECT l.id, l.day, l.period, l.start_time AS startTime, l.end_time AS endTime,
           l.updated_at AS updatedAt,
           s.id AS subjectId, s.name AS subjectName, s.color_key AS colorKey,
           a.id AS altSubjectId, a.name AS altSubjectName, a.color_key AS altColorKey,
           h.id AS hwId, h.title AS hwTitle, h.hw_date AS hwDate, h.updated_at AS hwUpdatedAt,
           (SELECT COUNT(*) FROM attachments a2 WHERE a2.parent_type='homework' AND a2.parent_id = h.id) AS hwAtt
    FROM lessons l
    JOIN subjects s ON s.id = l.subject_id
    LEFT JOIN subjects a ON a.id = l.alt_subject_id
    LEFT JOIN homework h ON h.lesson_id = l.id AND h.hw_date BETWEEN '${from}' AND '${to}'
    ORDER BY l.day, l.period
  `;
}

interface LessonRow {
  id: number; day: number; period: number; startTime: string; endTime: string; updatedAt: string; hwUpdatedAt?: string | null;
  subjectId: number; subjectName: string; colorKey: string;
  altSubjectId: number | null; altSubjectName: string | null; altColorKey: string | null;
  hwId: number | null; hwTitle: string | null; hwDate: string | null; hwAtt: number;
}

function rowToLesson(r: LessonRow): Lesson {
  return {
    id: r.id,
    day: r.day,
    period: r.period,
    subject_id: r.subjectId,
    subject_name: r.subjectName,
    color_key: r.colorKey as Lesson['color_key'],
    alt_subject_id: r.altSubjectId ?? null,
    alt_subject_name: r.altSubjectName ?? null,
    alt_color_key: (r.altColorKey ?? null) as Lesson['alt_color_key'],
    start_time: r.startTime,
    end_time: r.endTime,
    updated_at: r.updatedAt,
    homework: null,           // تکالیف جداگانه و تاریخ‌محور (hwByDate) اعمال می‌شوند
    attachment_count: 0,
  };
}

/**
 * ردیف‌های خام join شده (lesson × homework-in-range) را به روزهای هفته تبدیل می‌کند.
 * هر درس یک‌بار می‌آید؛ تکالیفش بر اساس تاریخ در hwByDate کنارش جمع می‌شود.
 */
function rowsToDays(rows: LessonRow[]): (Lesson[] | null)[] {
  const days: (Lesson[] | null)[] = Array.from({ length: WEEK_DAYS }, () => null);
  const byLesson = new Map<number, Lesson>();
  for (const r of rows) {
    let lesson = byLesson.get(r.id);
    if (!lesson) {
      lesson = rowToLesson(r);
      byLesson.set(r.id, lesson);
      (days[r.day] ??= []).push(lesson);
    }
    if (r.hwId && r.hwDate) {
      lesson.hwByDate ??= {};
      lesson.hwByDate[r.hwDate] = {
        id: r.hwId,
        lesson_id: r.id,
        title: r.hwTitle ?? '',
        description: '',      // list view: headline only
        textbook_pages: '',
        instructions: '',
        notes: '',
        due_at: null,
        created_at: '',
        updated_at: r.hwUpdatedAt ?? '',
      };
      lesson.attachment_count += r.hwAtt ?? 0;
    }
  }
  return days;
}

function bellQuery() {
  return 'SELECT day, period, start_time AS startTime, end_time AS endTime FROM bells ORDER BY day, period';
}

publicRoutes.get('/schedule', async (c) => {
  const [lessonRes, bellRes] = await Promise.all([
    c.env.DB.prepare(lessonQuery()).all<LessonRow>(),
    c.env.DB.prepare(bellQuery()).all(),
  ]);
  const days = rowsToDays(lessonRes.results ?? []);
  return c.json({ ok: true, days, bells: bellRes.results ?? [], hwRange: hwRange() });
});

// Single round-trip bootstrap for the student page (weak-network optimization):
// merges /schedule + /tasks + /announcements + /settings into one payload.
// Read-only, additive; the individual endpoints stay untouched.
// بدنه‌ی ساخت جدا شده تا رندرِ سمت سرور (ssr.ts) هم از همان استفاده کند.
export async function bootstrapPayload(db: D1Database) {
  const [lessonRows, taskRows, annRows, settingRows, handoutRows, handoutAttRows, bellRows] = await Promise.all([
    db.prepare(lessonQuery()).all<LessonRow>(),
    db.prepare(`
      SELECT t.id, t.kind, t.title, t.description, t.due_at AS dueAt, t.priority, t.archived,
             t.created_at AS createdAt, t.updated_at AS updatedAt,
             s.id AS subjectId, s.name AS subjectName, s.color_key AS colorKey,
             (SELECT COUNT(*) FROM attachments a WHERE a.parent_type='task' AND a.parent_id = t.id) AS att
      FROM tasks t
      LEFT JOIN subjects s ON s.id = t.subject_id
      ORDER BY t.archived, t.due_at
    `).all<Record<string, unknown>>(),
    db.prepare(`
      SELECT n.id, n.title, n.body, n.pinned, n.published_at AS publishedAt,
             (SELECT COUNT(*) FROM attachments a WHERE a.parent_type='announcement' AND a.parent_id = n.id) AS att
      FROM announcements n
      ORDER BY n.pinned DESC, n.published_at DESC
    `).all<Record<string, unknown>>(),
    db.prepare(
      'SELECT key, value FROM settings WHERE key IN (?,?,?,?)',
    ).bind('class_name', 'welcome_message', 'admin_note', 'rotation_anchor').all<{ key: string; value: string }>(),
    db.prepare(`
      SELECT h.id, h.title, h.description, h.created_at AS createdAt, h.updated_at AS updatedAt,
             s.id AS subjectId, s.name AS subjectName, s.color_key AS colorKey
      FROM handouts h
      LEFT JOIN subjects s ON s.id = h.subject_id
      ORDER BY h.updated_at DESC, h.id DESC
    `).all<Record<string, unknown>>(),
    db.prepare(
      `SELECT parent_id AS parentId, id, filename, mime, size FROM attachments
       WHERE parent_type='handout' ORDER BY id`,
    ).all<Record<string, unknown>>(),
    db.prepare(bellQuery()).all(),
  ]);

  const days = rowsToDays(lessonRows.results ?? []);

  // جزوات: هر جزوه با فایل‌هایش — دانلود مستقیم از /api/attachments/:id
  const handoutFiles = new Map<number, { id: number; filename: string; mime: string; size: number }[]>();
  for (const a of handoutAttRows.results ?? []) {
    const pid = a.parentId as number;
    if (!handoutFiles.has(pid)) handoutFiles.set(pid, []);
    handoutFiles.get(pid)!.push({
      id: a.id as number, filename: a.filename as string, mime: a.mime as string, size: a.size as number,
    });
  }
  const handouts = (handoutRows.results ?? []).map((h) => ({
    id: h.id as number,
    title: h.title as string,
    description: h.description as string,
    subject_id: (h.subjectId ?? null) as number | null,
    subject_name: (h.subjectName ?? null) as string | null,
    color_key: (h.colorKey ?? null) as string | null,
    created_at: h.createdAt as string,
    updated_at: h.updatedAt as string,
    attachments: handoutFiles.get(h.id as number) ?? [],
  }));

  const now = Date.now();
  const active: Task[] = [];
  const expired: Task[] = [];
  for (const r of taskRows.results ?? []) {
    const t: Task = {
      id: r.id as number,
      kind: r.kind as Task['kind'],
      title: r.title as string,
      subject_id: (r.subjectId ?? null) as number | null,
      subject_name: (r.subjectName ?? null) as string | null,
      color_key: (r.colorKey ?? null) as Task['color_key'],
      description: r.description as string,
      due_at: r.dueAt as string,
      priority: r.priority as Task['priority'],
      archived: Boolean(r.archived),
      created_at: (r.createdAt ?? '') as string,
      updated_at: (r.updatedAt ?? '') as string,
      attachment_count: (r.att ?? 0) as number,
    };
    if (t.archived || new Date(t.due_at).getTime() < now) expired.push(t);
    else active.push(t);
  }
  active.sort((a, b) => a.due_at.localeCompare(b.due_at));
  expired.sort((a, b) => b.due_at.localeCompare(a.due_at));

  const announcements: Announcement[] = (annRows.results ?? []).map((r) => ({
    id: r.id as number,
    title: r.title as string,
    body: r.body as string,
    pinned: Boolean(r.pinned),
    published_at: r.publishedAt as string,
    attachment_count: (r.att ?? 0) as number,
  }));

  const settings: Record<string, string> = {};
  for (const r of settingRows.results ?? []) settings[r.key] = r.value;

  return { ok: true, days, tasks: { active, expired }, announcements, handouts, settings, bells: bellRows.results ?? [], hwRange: hwRange() };
}

publicRoutes.get('/bootstrap', async (c) => c.json(await bootstrapPayload(c.env.DB)));

publicRoutes.get('/lessons/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) return c.json({ ok: false, error: 'شناسه نامعتبر.' }, 400);
  // تاریخِ درس (وقتِ تهران) — تکلیفِ همان روزِ همان هفته برمی‌گردد
  const dateParam = c.req.query('date');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateParam ?? '') ? (dateParam as string) : tehranDateUTC();
  const row = await c.env.DB.prepare(`
    SELECT l.*, s.name AS subjectName, s.color_key AS colorKey,
           sa.id AS altSubjectId, sa.name AS altSubjectName, sa.color_key AS altColorKey,
           h.id AS hwId, h.title AS hwTitle, h.description AS hwDescription,
           h.textbook_pages AS hwPages, h.instructions AS hwInstructions,
           h.notes AS hwNotes, h.hw_date AS hwDate, h.created_at AS hwCreated, h.updated_at AS hwUpdated
    FROM lessons l
    JOIN subjects s ON s.id = l.subject_id
    LEFT JOIN subjects sa ON sa.id = l.alt_subject_id
    LEFT JOIN homework h ON h.lesson_id = l.id AND h.hw_date = ?
    WHERE l.id = ?
  `).bind(date, id).first<Record<string, unknown>>();
  if (!row) return c.json({ ok: false, error: 'درس پیدا نشد.' }, 404);
  const hwId = row.hwId as number | null;
  const attachments = hwId
    ? await c.env.DB.prepare(
        `SELECT id, filename, mime, size, url, telegram_file_id, created_at AS createdAt FROM attachments
         WHERE parent_type='homework' AND parent_id=? ORDER BY id`,
      ).bind(hwId).all<AttachmentMeta>()
    : { results: [] };
  return c.json({
    ok: true,
    lesson: {
      id: row.id,
      day: row.day,
      period: row.period,
      start_time: row.startTime ?? row.start_time,
      end_time: row.endTime ?? row.end_time,
      subject_id: row.subjectId ?? row.subject_id,
      subject_name: row.subjectName,
      color_key: row.colorKey,
      alt_subject_id: row.altSubjectId ?? null,
      alt_subject_name: row.altSubjectName ?? null,
      alt_color_key: row.altColorKey ?? null,
      homework: hwId ? {
        id: hwId,
        lesson_id: id,
        title: row.hwTitle,
        description: row.hwDescription,
        textbook_pages: row.hwPages,
        instructions: row.hwInstructions,
        notes: row.hwNotes,
        due_at: null,
        created_at: row.hwCreated,
        updated_at: row.hwUpdated,
      } : null,
      attachments: attachments.results,
    },
  });
});

publicRoutes.get('/tasks', async (c) => {
  const { results } = await c.env.DB.prepare(`
    SELECT t.id, t.kind, t.title, t.description, t.due_at AS dueAt, t.priority, t.archived,
           t.created_at AS createdAt, t.updated_at AS updatedAt,
           s.id AS subjectId, s.name AS subjectName, s.color_key AS colorKey,
           (SELECT COUNT(*) FROM attachments a WHERE a.parent_type='task' AND a.parent_id = t.id) AS att
    FROM tasks t
    LEFT JOIN subjects s ON s.id = t.subject_id
    ORDER BY t.archived, t.due_at
  `).all<Record<string, unknown>>();
  const now = Date.now();
  const active: Task[] = [];
  const expired: Task[] = [];
  for (const r of results ?? []) {
    const t: Task = {
      id: r.id as number,
      kind: r.kind as Task['kind'],
      title: r.title as string,
      subject_id: (r.subjectId ?? null) as number | null,
      subject_name: (r.subjectName ?? null) as string | null,
      color_key: (r.colorKey ?? null) as Task['color_key'],
      description: r.description as string,
      due_at: r.dueAt as string,
      priority: r.priority as Task['priority'],
      archived: Boolean(r.archived),
      created_at: (r.createdAt ?? '') as string,
      updated_at: (r.updatedAt ?? '') as string,
      attachment_count: (r.att ?? 0) as number,
    };
    if (t.archived || new Date(t.due_at).getTime() < now) expired.push(t);
    else active.push(t);
  }
  active.sort((a, b) => a.due_at.localeCompare(b.due_at));
  expired.sort((a, b) => b.due_at.localeCompare(a.due_at));
  return c.json({ ok: true, active, expired });
});

publicRoutes.get('/tasks/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) return c.json({ ok: false, error: 'شناسه نامعتبر.' }, 400);
  const r = await c.env.DB.prepare(`
    SELECT t.*, s.name AS subjectName, s.color_key AS colorKey
    FROM tasks t LEFT JOIN subjects s ON s.id = t.subject_id WHERE t.id = ?
  `).bind(id).first<Record<string, unknown>>();
  if (!r) return c.json({ ok: false, error: 'مورد پیدا نشد.' }, 404);
  const att = await c.env.DB.prepare(
    `SELECT id, filename, mime, size, url, telegram_file_id, created_at AS createdAt FROM attachments
     WHERE parent_type='task' AND parent_id=? ORDER BY id`,
  ).bind(id).all<AttachmentMeta>();
  return c.json({
    ok: true,
    task: {
      ...r,
      subject_name: r.subjectName ?? null,
      color_key: r.colorKey ?? null,
      attachments: att.results,
    },
  });
});

publicRoutes.get('/announcements', async (c) => {
  const { results } = await c.env.DB.prepare(`
    SELECT n.id, n.title, n.body, n.pinned, n.published_at AS publishedAt,
           (SELECT COUNT(*) FROM attachments a WHERE a.parent_type='announcement' AND a.parent_id = n.id) AS att
    FROM announcements n
    ORDER BY n.pinned DESC, n.published_at DESC
  `).all<Record<string, unknown>>();
  const items: Announcement[] = (results ?? []).map((r) => ({
    id: r.id as number,
    title: r.title as string,
    body: r.body as string,
    pinned: Boolean(r.pinned),
    published_at: r.publishedAt as string,
    attachment_count: (r.att ?? 0) as number,
  }));
  return c.json({ ok: true, announcements: items });
});

publicRoutes.get('/announcements/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) return c.json({ ok: false, error: 'شناسه نامعتبر.' }, 400);
  const r = await c.env.DB.prepare(
    'SELECT id, title, body, pinned, published_at AS publishedAt FROM announcements WHERE id = ?',
  ).bind(id).first<Record<string, unknown>>();
  if (!r) return c.json({ ok: false, error: 'اطلاعیه پیدا نشد.' }, 404);
  const att = await c.env.DB.prepare(
    `SELECT id, filename, mime, size, url, telegram_file_id, created_at AS createdAt FROM attachments
     WHERE parent_type='announcement' AND parent_id=? ORDER BY id`,
  ).bind(id).all<AttachmentMeta>();
  return c.json({ ok: true, announcement: { ...r, attachments: att.results } });
});

publicRoutes.get('/subjects', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, name, color_key AS colorKey FROM subjects ORDER BY name',
  ).all();
  return c.json({ ok: true, subjects: results });
});

publicRoutes.get('/settings', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT key, value FROM settings WHERE key IN (?,?,?,?)',
  ).bind('class_name', 'welcome_message', 'admin_note', 'rotation_anchor').all<{ key: string; value: string }>();
  const out: Record<string, string> = {};
  for (const r of results ?? []) out[r.key] = r.value;
  return c.json({ ok: true, settings: out });
});

// Attachment download — public read (students need to see homework files).
// Content-Disposition: attachment prevents rendering untrusted HTML/SVG inline.
publicRoutes.get('/attachments/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) return c.json({ ok: false, error: 'شناسه نامعتبر.' }, 400);
  const row = await c.env.DB.prepare(
    'SELECT id, filename, mime, size, url, telegram_file_id, data FROM attachments WHERE id = ?',
  ).bind(id).first<{ id: number; filename: string; mime: string; size: number; url: string | null; telegram_file_id: string | null; data: unknown }>();
  if (!row) return c.json({ ok: false, error: 'فایل پیدا نشد.' }, 404);
  // پیوستِ لینکی: هدایت مستقیم به سرویس بیرونی
  if (row.url) return c.redirect(row.url, 302);
  // پیوستِ تلگرامی: getFile → استریم از سرورهای تلگرام (بدون ذخیره‌ی محلی)
  if (row.telegram_file_id) {
    const cfg = await tgConfig(c.env.DB);
    if (!cfg) return c.json({ ok: false, error: 'انبار تلگرام پیکربندی نشده است.' }, 502);
    try {
      const fileUrl = await tgFileUrl(cfg, row.telegram_file_id);
      const upstream = await fetch(fileUrl);
      if (!upstream.ok || !upstream.body) {
        return c.json({ ok: false, error: 'دریافت فایل از تلگرام ناموفق بود.' }, 502);
      }
      const headers = downloadHeaders({ filename: row.filename, mime: row.mime });
      const len = upstream.headers.get('content-length');
      if (len) headers['Content-Length'] = len;
      return new Response(upstream.body, { status: 200, headers });
    } catch (e) {
      return c.json({ ok: false, error: `تلگرام: ${(e as Error).message}` }, 502);
    }
  }
  // D1 returns BLOB columns as byte arrays (or ArrayBuffer depending on driver path)
  let bytes: ArrayBuffer;
  if (row.data instanceof ArrayBuffer) {
    bytes = row.data;
  } else if (Array.isArray(row.data)) {
    bytes = new Uint8Array(row.data as number[]).buffer;
  } else if (row.data instanceof Uint8Array) {
    bytes = row.data.buffer as ArrayBuffer;
  } else if (typeof row.data === 'string') {
    bytes = new TextEncoder().encode(row.data).buffer as ArrayBuffer;
  } else {
    return c.json({ ok: false, error: 'فایل خراب است.' }, 500);
  }
  return new Response(bytes, {
    status: 200,
    headers: downloadHeaders({ filename: row.filename, mime: row.mime }),
  });
});

export default publicRoutes;
