/**
 * Notes & reminders — private to the person who wrote them (even admins see only their own).
 * Every call returns the full list so the screen can just replace what it shows.
 */
import { query, one } from '../config/db.js';
import { asyncHandler, badRequest, notFound } from '../utils/http.js';

const COLS = `id, title, body, to_char(note_date, 'YYYY-MM-DD') AS date, status, priority,
  to_char(remind_at, 'YYYY-MM-DD"T"HH24:MI') AS remind_at, created_at, updated_at`;
const list = (uid) => query(`SELECT ${COLS} FROM notes WHERE user_id = ?
  ORDER BY status = 'done', CASE priority WHEN 'urgent' THEN 0 WHEN 'important' THEN 1 ELSE 2 END, remind_at NULLS LAST, id DESC LIMIT 300`, [uid]);

/** Keep only simple formatting tags; drop scripts, styles, event handlers and odd links. The screen cleans again. */
function clean(html) {
  return String(html || '').slice(0, 20000)
    .replace(/<(script|style|iframe|object|embed|svg|template)[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(?!\/?(b|strong|i|em|u|s|strike|h3|ul|ol|li|blockquote|a|br|p|div)\b)[^>]*>/gi, '')
    .replace(/\s(on\w+|style|class|id)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/href\s*=\s*("|')\s*(?!https?:|mailto:|tel:)[^"']*\1/gi, '');
}
const when = (v) => {
  if (!v) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) throw badRequest('Reminder time is not valid');
  return v.replace('T', ' ');
};

export const index = asyncHandler(async (req, res) => res.json(await list(req.user.id)));

export const save = asyncHandler(async (req, res) => {
  const b = req.body || {};
  const title = String(b.title || '').trim().slice(0, 120);
  const body = clean(b.body);
  if (!title && !body.replace(/<[^>]*>|&nbsp;/g, '').trim()) throw badRequest('Write a title or a note');
  const status = b.status === 'done' ? 'done' : 'open';
  const priority = ['important', 'urgent'].includes(b.priority) ? b.priority : 'normal';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : null;
  const vals = [title, body, date, status, priority, when(b.remind_at)];
  if (b.id) {
    const done = await one(`UPDATE notes SET title = ?, body = ?, note_date = COALESCE(?::date, note_date), status = ?, priority = ?, remind_at = ?::timestamp,
      updated_at = now() WHERE id = ? AND user_id = ? RETURNING id`, [...vals, b.id, req.user.id]);
    if (!done) throw notFound('Note not found');
  } else {
    await query(`INSERT INTO notes (title, body, note_date, status, priority, remind_at, user_id)
      VALUES (?, ?, COALESCE(?::date, current_date), ?, ?, ?::timestamp, ?)`, [...vals, req.user.id]);
  }
  res.json(await list(req.user.id));
});

export const remove = asyncHandler(async (req, res) => {
  await query('DELETE FROM notes WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  res.json(await list(req.user.id));
});
