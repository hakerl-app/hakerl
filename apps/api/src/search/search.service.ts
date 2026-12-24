import {
  SEARCH_FIELDS,
  SEARCH_LIMIT,
  SEARCH_MARK_END,
  SEARCH_MARK_START,
  SEARCH_MIN_LENGTH,
  SEARCH_NOTE_LIMIT,
  type NoteHit,
  type SearchField,
  type SearchHit,
  type SearchResult,
  searchTerms,
  searchWords,
  strongestRole,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { ProjectsService } from "../projects/projects.service.js";
import { type Actor, forSummary, toSummary } from "../tasks/tasks.service.js";

type Snippet = NonNullable<SearchHit["snippet"]>;

const MARKS = `StartSel=${SEARCH_MARK_START}, StopSel=${SEARCH_MARK_END}`;
/** How ts_headline cuts and marks a snippet: a stretch of words around the hit. */
const HEADLINE = `MaxWords=18, MinWords=8, ${MARKS}`;
/** A short text is shown whole. */
const HEADLINE_WHOLE = `HighlightAll=true, ${MARKS}`;
const SHORT_TEXT = 160;
/** Characters shown before and after a hit that was found as typed. */
const AROUND = 60;

/** A text as a pattern for ILIKE that matches it anywhere, taken literally. */
const anywhere = (text: string) => `%${text.replace(/[\\%_]/g, (sign) => `\\${sign}`)}%`;

/**
 * Search (G1, spec 4.6): full text over the title and description of tasks, their
 * checklist items and comments, over notes, and over the names of projects and lists, with PostgreSQL's
 * German configuration.
 *
 * - The text is split at spaces into parts. Every part must be found in the task, each one
 *   anywhere: in the title, the description, a checklist item or a comment. For a project,
 *   every part must be found in its name.
 * - A part is found by full text: word forms by their stem ("Rechnungen" finds "Rechnung"),
 *   and a word also as the beginning of a longer one ("Rout" finds "Router"). PostgreSQL reads
 *   the part the way it read the stored text, so "24.12.2026" or "angebot.pdf" are found too.
 *   In addition a part counts when it stands in the text exactly as typed.
 * - Parts that are only filler words ("der", "und") are left out, unless there is nothing else.
 * - Hits come only from projects the user can see (spec 4.1): the list of those
 *   projects is built by ProjectsService and is part of the query itself. Tasks in the trash
 *   are left out; archived and done ones are found.
 * - The text is data: its parts go into the query as parameters and are never part of the
 *   SQL or of the search syntax.
 */
@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
  ) {}

  async search(actor: Actor, text: string): Promise<SearchResult> {
    const query = text.trim();
    const nothing: SearchResult = { query, projects: [], tasks: [], notes: [], more: false };
    const terms = searchTerms(query);
    if (query.length < SEARCH_MIN_LENGTH || terms.length === 0) return nothing;

    // The inbox counts: its tasks are found like those of any project.
    const visible = await this.projects.list(actor.id, { inbox: true });
    if (visible.length === 0) return nothing;
    // Compared as ids, not as text, so that the indexes on them can be used.
    const projectIds = Prisma.join(visible.map((project) => Prisma.sql`${project.id}::uuid`));

    // One row per part: its number, its full-text query and its pattern "as typed". The query
    // is the words of the part as beginnings of words, or the part as PostgreSQL itself reads it.
    const fullText = (term: string) => Prisma.sql`(
      to_tsquery('german', ${searchWords(term)
        .map((word) => `${word}:*`)
        .join(" & ")})
      || plainto_tsquery('german', ${term}))`;
    const literal = (term: string) => (term.length >= SEARCH_MIN_LENGTH ? anywhere(term) : null);
    const rows = Prisma.join(
      terms.map(
        (term, index) =>
          Prisma.sql`(${index}::int, ${fullText(term)}, ${term}::text, ${literal(term)}::text)`,
      ),
    );
    // (A single character "as typed" would stand in nearly every text: it has no pattern.)
    // Parts that are nothing but filler words have an empty query: they are dropped, unless
    // no part has a query at all; then every part is looked for as typed.
    const parts = Prisma.sql`
      typed(n, q, term, pattern) AS (VALUES ${rows}),
      parts AS (
        SELECT * FROM typed
        WHERE numnode(q) > 0 OR NOT EXISTS (SELECT 1 FROM typed WHERE numnode(q) > 0)
      )`;
    /** True when a text column holds the part: by full text or exactly as typed. */
    const holds = (column: Prisma.Sql) =>
      Prisma.sql`(to_tsvector('german', ${column}) @@ parts.q OR ${column} ILIKE parts.pattern)`;

    /**
     * The rows of a table with a part in one of their texts. Full text and "as typed" are two
     * queries: joined by OR, PostgreSQL would not use the index of the full text and would
     * take every text apart anew (seconds instead of a tenth with 20,000 tasks).
     */
    const matching = (field: SearchField, table: Prisma.Sql, column: Prisma.Sql, id: Prisma.Sql) =>
      Prisma.sql`
        SELECT parts.n, ${id} AS task_id, ${field}::text AS field
          FROM parts JOIN ${table} ON to_tsvector('german', ${column}) @@ parts.q
        UNION ALL
        SELECT parts.n, ${id}, ${field}::text
          FROM parts JOIN ${table} ON ${column} ILIKE parts.pattern`;

    const [found, named, foundNotes] = await Promise.all([
      this.prisma.$queryRaw<{ id: string; fields: SearchField[] }[]>`
        WITH ${parts},
        matches AS (
          ${matching("title", Prisma.sql`tasks t`, Prisma.sql`t.title`, Prisma.sql`t.id`)}
          UNION ALL
          ${matching("description", Prisma.sql`tasks t`, Prisma.sql`t.description`, Prisma.sql`t.id`)}
          UNION ALL
          ${matching("subtask", Prisma.sql`subtasks s`, Prisma.sql`s.title`, Prisma.sql`s.task_id`)}
          UNION ALL
          ${matching("comment", Prisma.sql`comments c`, Prisma.sql`c.body`, Prisma.sql`c.task_id`)}
        )
        SELECT t.id, array_agg(DISTINCT m.field) AS fields
        FROM matches m JOIN tasks t ON t.id = m.task_id
        WHERE t.deleted_at IS NULL
          AND (t.project_id IN (${projectIds})
            -- Also a task of another project that stands in one of these (A17).
            OR EXISTS (SELECT 1 FROM task_placements tp
                       WHERE tp.task_id = t.id AND tp.project_id IN (${projectIds})))
        GROUP BY t.id, t.done, t.updated_at
        HAVING count(DISTINCT m.n) = (SELECT count(*) FROM parts)
        ORDER BY bool_or(m.field = 'title') DESC, t.done ASC, t.updated_at DESC, t.id DESC
        LIMIT ${SEARCH_LIMIT + 1}`,
      this.prisma.$queryRaw<{ id: string }[]>`
        WITH ${parts}
        SELECT p.id
        FROM parts JOIN projects p ON ${holds(Prisma.sql`p.name`)}
        WHERE p.kind <> 'INBOX' AND p.id IN (${projectIds})
        GROUP BY p.id
        HAVING count(DISTINCT parts.n) = (SELECT count(*) FROM parts)`,
      // Notes (C19) of the same projects: every part in the title or the text.
      this.prisma.$queryRaw<{ id: string }[]>`
        WITH ${parts},
        matches AS (
          ${matching("title", Prisma.sql`notes n`, Prisma.sql`n.title`, Prisma.sql`n.id`)}
          UNION ALL
          ${matching("description", Prisma.sql`notes n`, Prisma.sql`n.body`, Prisma.sql`n.id`)}
        )
        SELECT n.id
        FROM matches m JOIN notes n ON n.id = m.task_id
        WHERE n.deleted_at IS NULL AND n.project_id IN (${projectIds})
        GROUP BY n.id, n.updated_at
        HAVING count(DISTINCT m.n) = (SELECT count(*) FROM parts)
        ORDER BY bool_or(m.field = 'title') DESC, n.updated_at DESC, n.id DESC
        LIMIT ${SEARCH_NOTE_LIMIT}`,
    ]);
    const namedIds = new Set(named.map((row) => row.id));
    // In the order of the project list: by name.
    const projects = visible.filter((project) => namedIds.has(project.id));
    const page = found.slice(0, SEARCH_LIMIT);

    // For the snippets: any of the parts, to mark every found word.
    const anyPart = Prisma.sql`(SELECT q FROM words)`;
    /**
     * A stretch of a text column around the hit, the found words between the marks, and "…"
     * at each end where the text goes on. Null when the column holds none of the parts.
     */
    const snippet = (source: Prisma.Sql) => Prisma.sql`(CASE
      WHEN to_tsvector('german', ${source}) @@ ${anyPart} THEN (
        SELECT CASE WHEN starts_with(${source}, plain) THEN '' ELSE '… ' END
            || marked
            || CASE WHEN right(${source}, length(plain)) = plain THEN '' ELSE ' …' END
        FROM (
          SELECT marked, translate(marked, ${SEARCH_MARK_START + SEARCH_MARK_END}, '') AS plain
          FROM (
            SELECT ts_headline(
              'german', ${source}, ${anyPart},
              CASE WHEN length(${source}) <= ${SHORT_TEXT} THEN ${HEADLINE_WHOLE} ELSE ${HEADLINE} END
            ) AS marked
          ) cut
        ) text
      )
      ELSE (
        SELECT CASE
          WHEN length(${source}) <= ${SHORT_TEXT} THEN
            substr(${source}, 1, at - 1)
            || ${SEARCH_MARK_START} || substr(${source}, at, len) || ${SEARCH_MARK_END}
            || substr(${source}, at + len)
          ELSE
            CASE WHEN at > ${AROUND + 1} THEN '… ' ELSE '' END
            || substr(${source}, greatest(at - ${AROUND}, 1), at - greatest(at - ${AROUND}, 1))
            || ${SEARCH_MARK_START} || substr(${source}, at, len) || ${SEARCH_MARK_END}
            || substr(${source}, at + len, ${AROUND})
            || CASE WHEN at + len + ${AROUND} <= length(${source}) THEN ' …' ELSE '' END
        END
        FROM (
          SELECT strpos(lower(${source}), lower(parts.term)) AS at, length(parts.term) AS len
          FROM parts
          WHERE parts.pattern IS NOT NULL AND strpos(lower(${source}), lower(parts.term)) > 0
          ORDER BY parts.n LIMIT 1
        ) hit
      )
    END)`;
    /** True when a text column holds any of the parts. */
    const holdsAny = (column: Prisma.Sql) => Prisma.sql`(
      to_tsvector('german', ${column}) @@ ${anyPart}
      OR EXISTS (SELECT 1 FROM parts WHERE ${column} ILIKE parts.pattern))`;

    const words = Prisma.sql`
      words AS (
        SELECT ${Prisma.join(
          terms.map((term) => fullText(term)),
          " || ",
        )} AS q
      )`;
    const noteIds = foundNotes.map((row) => row.id);
    const noteRows =
      noteIds.length === 0
        ? []
        : await this.prisma.$queryRaw<
            { id: string; project_id: string; title: string; body: string | null }[]
          >`
            WITH ${parts}, ${words}
            SELECT n.id, n.project_id, n.title,
              CASE WHEN ${holdsAny(Prisma.sql`n.body`)}
                THEN ${snippet(Prisma.sql`n.body`)} END AS body
            FROM notes n
            WHERE n.id IN (${Prisma.join(noteIds.map((id) => Prisma.sql`${id}::uuid`))})
              AND n.deleted_at IS NULL`;
    const nameOf = new Map(visible.map((project) => [project.id, project.name]));
    const notes = noteIds.flatMap((id): NoteHit[] => {
      const row = noteRows.find((entry) => entry.id === id);
      const projectName = row && nameOf.get(row.project_id);
      if (!row || projectName === undefined) return [];
      return [{ id, projectId: row.project_id, projectName, title: row.title, snippet: row.body }];
    });
    if (page.length === 0) return { ...nothing, projects, notes };

    const ids = page.map((row) => row.id);
    const [tasks, snippets] = await Promise.all([
      this.prisma.task.findMany({
        // The same rule once more, in Prisma's words: nothing leaves without it.
        where: {
          id: { in: ids },
          deletedAt: null,
          // In a further project the user sees, too (A17).
          ...this.projects.taskActiveWhere(actor.id),
        },
        include: forSummary,
      }),
      this.prisma.$queryRaw<
        { id: string; description: string | null; subtask: string | null; comment: string | null }[]
      >`
        WITH ${parts}, ${words}
        SELECT t.id,
          ${snippet(Prisma.sql`t.description`)} AS description,
          (SELECT ${snippet(Prisma.sql`s.title`)} FROM subtasks s
            WHERE s.task_id = t.id AND ${holdsAny(Prisma.sql`s.title`)}
            ORDER BY s.position, s.id LIMIT 1) AS subtask,
          (SELECT ${snippet(Prisma.sql`c.body`)} FROM comments c
            WHERE c.task_id = t.id AND ${holdsAny(Prisma.sql`c.body`)}
            ORDER BY c.created_at DESC, c.id DESC LIMIT 1) AS comment
        FROM tasks t
        WHERE t.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`,
    ]);
    // As the user sees them (A17): fields of their projects only, and a task they see only
    // through a further project stands in that one, with its column, place and customer there.
    const byId = new Map(
      (await this.projects.seenBy(actor.id, tasks.map(toSummary), { activeHomes: true })).map(
        (task) => [task.id, task],
      ),
    );
    const projectOf = new Map(visible.map((project) => [project.id, project]));
    const snippetOf = new Map(snippets.map((row) => [row.id, row]));

    const hits = page.flatMap((row): SearchHit[] => {
      const task = byId.get(row.id);
      if (!task) return [];
      const project = projectOf.get(task.projectId);
      if (!project) return [];
      // The strongest role of all the projects the user sees it in.
      const role =
        strongestRole(
          [task.projectId, ...(task.alsoIn ?? []).map((entry) => entry.id)].flatMap((id) => {
            const seen = projectOf.get(id)?.role;
            return seen ? [seen] : [];
          }),
        ) ?? project.role;
      const fields = SEARCH_FIELDS.filter((field) => row.fields.includes(field));
      const texts = snippetOf.get(row.id);
      const first = fields.flatMap((field): Snippet[] => {
        if (field === "title") return [];
        const stretch = texts?.[field];
        return stretch ? [{ field, text: stretch }] : [];
      })[0];
      return [
        {
          task: {
            ...task,
            projectName: project.name,
            projectColor: project.color ?? null,
            role,
          },
          fields,
          snippet: first ?? null,
        },
      ];
    });
    return { query, projects, tasks: hits, notes, more: found.length > SEARCH_LIMIT };
  }
}
