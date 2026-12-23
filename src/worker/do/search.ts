import { FORWARDED } from '../../shared/forward';
import { SEARCH_PAGE } from '../../shared/limits';

/**
 * The read behind a room search, newest first, one row more than a page to tell whether there is more. It walks
 * the messages with `instr` (no index, so a search writes nothing). Only the fields a bubble shows are looked
 * at: `LIKE` would give `%` and `_` a meaning, and the whole JSON holds base64 placeholders that match by chance.
 * `gone` are deleted accounts: the names of files they sent directly are not shown, so they are not found.
 */
export function searchQuery(words: string[], o: { before?: number; gone: string[] }): { sql: string; params: (string | number)[] } {
  const params: (string | number)[] = [...words];
  // Numbered, so a word is bound once however often it is read.
  const bind = (value: string | number): string => `?${params.push(value)}`;
  const where = ["deleted_at IS NULL AND type <> 'system'"];
  if (o.before !== undefined) where.push(`seq < ${bind(o.before)}`);
  const named = o.gone.length > 0 ? `AND (flags & ${FORWARDED} OR sender_id NOT IN (${o.gone.map(bind).join(',')}))` : '';
  for (let i = 1; i <= words.length; i++) {
    where.push(
      `( instr(lower(text), ?${i}) > 0
        OR (link_preview IS NOT NULL AND instr(lower(link_preview ->> '$.title'), ?${i}) > 0)
        OR (attachments <> '[]' ${named}
            AND EXISTS (SELECT 1 FROM json_each(attachments) a
                         WHERE a.value ->> '$.kind' = 'file' AND instr(lower(a.value ->> '$.name'), ?${i}) > 0)) )`,
    );
  }
  return { sql: `SELECT * FROM messages WHERE ${where.join(' AND ')} ORDER BY seq DESC LIMIT ${SEARCH_PAGE + 1}`, params };
}
