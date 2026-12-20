import {
  atLeast,
  createFieldInput,
  createRowInput,
  pageKey,
  createTaskInput,
  currentWeek,
  weekOf,
  type TaskStateDto,
  createViewInput,
  moduleKeys,
  FormulaError,
  parseFormula,
  renameRef,
  updateFieldInput,
  updateRowInput,
  updateViewInput,
  parseViewConfig,
  parseMentionKey,
  type DatabaseDto,
  type FieldDto,
  type FieldOptions,
  type RefOptionDto,
  type RowDto,
  type SharedModuleDto,
  type ViewConfig,
  type ViewDto,
  type ViewType,
} from '@team-app/shared';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { AppContext } from '../app.js';
import type { Db } from '../db/client.js';
import {
  dbField,
  dbView,
  file,
  membership,
  page,
  pageMention,
  user,
  workspace,
} from '../db/schema.js';
import { HttpError, type CurrentUser } from '../lib/access.js';
import {
  collectMentionKeys,
  createComputer,
  loadFields,
  loadGraph,
  loadUserNames,
  normalizeValue,
} from '../lib/database.js';
import type { Events } from '../lib/events.js';
import {
  notifyAssigned,
  readers,
  resolveMentions,
  syncMentions,
  valueMentionKeys,
} from '../lib/mentions.js';
import { keepDraft } from '../lib/drafts.js';
import { newId } from '../lib/ids.js';
import { contactFromTitle, contactName, ensureModule } from '../lib/modules.js';
import { applyTaskRules } from '../lib/tasks.js';
import { jsonToText, jsonToYdoc, type PmNode } from '../lib/ydoc.js';
import * as Y from 'yjs';
import {
  databaseAccess,
  loadViewer,
  loadWorkspacePages,
  requirePage,
  resolveLevels,
  workspacesWithSharesFor,
} from '../lib/pages.js';
import { current, type Guard } from './types.js';

type DbParams = { Params: { id: string } };
type RowParams = { Params: { id: string; rowId: string } };
type FieldParams = { Params: { id: string; fieldId: string } };
type ViewParams = { Params: { id: string; viewId: string } };

const notFound = () => new HttpError(404, 'not_found', 'Datenbank nicht gefunden.');
const invalid = (msg: string) => new HttpError(400, 'invalid_input', msg);

/** Datenbank laden und Recht prüfen. */
async function requireDatabase(db: Db, me: CurrentUser, id: string, min: 'read' | 'edit') {
  const access = await requirePage(db, me, id, min);
  if (access.chain[0]!.kind !== 'database') throw notFound();
  return access;
}

async function canRead(db: Db, me: CurrentUser, id: string) {
  try {
    await requireDatabase(db, me, id, 'read');
    return true;
  } catch {
    return false;
  }
}

/** Einträge einer Datenbank, die es (noch) gibt. */
async function existingRows(db: Db, databaseId: string, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const rows = await db
    .select({ id: page.id })
    .from(page)
    .where(
      and(
        inArray(page.id, ids),
        eq(page.parentId, databaseId),
        eq(page.kind, 'row'),
        isNull(page.deletedAt),
      ),
    );
  return new Set(rows.map((r) => r.id));
}

const asIds = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

export const databaseRoutes =
  ({ db }: AppContext, guard: Guard, events: Events): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);

    /* --------------------------- Lesen --------------------------- */

    const buildDto = async (me: CurrentUser, id: string): Promise<DatabaseDto> => {
      const viewer = await loadViewer(db, me);
      const access = await databaseAccess(db, viewer, id);
      if (!access) throw notFound();
      const graph = await loadGraph(db, id, (target) => canRead(db, me, target));
      const data = graph.get(id)!;
      const names = await loadUserNames(db, graph);
      const refs = await resolveMentions(db, viewer, collectMentionKeys(graph));
      const computer = createComputer(graph, names, refs);
      const views = await db
        .select()
        .from(dbView)
        .where(eq(dbView.databaseId, id))
        .orderBy(asc(dbView.position), asc(dbView.createdAt));
      // Ohne Leserecht an der Datenbank nur die einzeln geteilten Einträge.
      const visible = atLeast(access.level, 'read')
        ? data.rows
        : data.rows.filter((r) => atLeast(access.rowLevels.get(r.id) ?? 'none', 'read'));
      const rows: RowDto[] = visible.map((r) => ({
        id: r.id,
        title: r.title,
        icon: r.icon,
        position: r.position,
        cells: Object.fromEntries(data.fields.map((f) => [f.id, computer.cell(data, r, f)])),
      }));
      const databases: DatabaseDto['databases'] = {};
      for (const [dbId, d] of graph) {
        if (!d || dbId === id) continue;
        databases[dbId] = {
          title: d.title,
          fields: d.fields.map((f) => ({ id: f.id, name: f.name, type: f.type })),
        };
      }
      return {
        id,
        workspaceId: access.chain[0]!.workspaceId,
        level: access.level,
        module: access.chain[0]!.module,
        title: data.title,
        fields: data.fields,
        views: views.map((v) => ({
          id: v.id,
          name: v.name,
          type: v.type as ViewType,
          config: parseViewConfig(v.config),
          position: v.position,
        })),
        rows,
        databases,
      };
    };

    app.get<DbParams>('/databases/:id', async (request) =>
      buildDto(current(request), request.params.id),
    );

    /** Einträge einer Datenbank zur Auswahl (Relationen). */
    app.get<DbParams>('/databases/:id/titles', async (request): Promise<RefOptionDto[]> => {
      await requireDatabase(db, current(request), request.params.id, 'read');
      const rows = await db
        .select({ id: page.id, title: page.title, icon: page.icon })
        .from(page)
        .where(
          and(eq(page.parentId, request.params.id), eq(page.kind, 'row'), isNull(page.deletedAt)),
        )
        .orderBy(asc(page.position), asc(page.createdAt));
      return rows.map((r) => ({ id: r.id, name: r.title, detail: r.icon ?? undefined }));
    });

    /** Personen zur Auswahl: Mitglieder des Workspaces der Datenbank. */
    app.get<DbParams>('/databases/:id/people', async (request): Promise<RefOptionDto[]> => {
      const access = await requireDatabase(db, current(request), request.params.id, 'read');
      const rows = await db
        .select({ id: user.id, name: user.name, email: user.email })
        .from(membership)
        .innerJoin(user, eq(user.id, membership.userId))
        .where(
          and(eq(membership.workspaceId, access.chain[0]!.workspaceId), isNull(user.disabledAt)),
        )
        .orderBy(user.name);
      return rows.map((r) => ({ id: r.id, name: r.name, detail: r.email }));
    });

    /** Datenbanken, auf die eine Relation zeigen kann (lesbar, eigene Workspaces). */
    app.get<DbParams>('/workspaces/:id/databases', async (request): Promise<RefOptionDto[]> => {
      const me = current(request);
      const viewer = await loadViewer(db, me);
      if (!viewer.roles.has(request.params.id)) throw notFound();
      const wsIds = [...viewer.roles.keys()];
      const { rows, grants } = await loadWorkspacePages(db, wsIds);
      const levels = resolveLevels(rows, grants, viewer);
      return rows
        .filter((r) => r.kind === 'database' && atLeast(levels.get(r.id)!.level, 'read'))
        .sort(
          (a, b) =>
            Number(b.workspaceId === request.params.id) -
              Number(a.workspaceId === request.params.id) || a.title.localeCompare(b.title, 'de'),
        )
        .map((r) => ({ id: r.id, name: r.title, detail: r.icon ?? undefined }));
    });

    /** Datenbank eines festen Moduls (wird beim ersten Öffnen angelegt). */
    app.get<{ Params: { id: string; module: string } }>(
      '/workspaces/:id/modules/:module',
      async (request) => {
        const me = current(request);
        const viewer = await loadViewer(db, me);
        const module = moduleKeys.find((m) => m === request.params.module);
        if (!viewer.roles.has(request.params.id) || !module) throw notFound();
        const id = await ensureModule(db, request.params.id, module);
        await requireDatabase(db, me, id, 'read');
        return { id };
      },
    );

    /**
     * Module anderer Workspaces, die mit diesem Workspace oder der Person geteilt sind
     * (ganz oder einzelne Einträge). Eigene Workspaces zählen nicht als geteilt.
     */
    app.get<{ Params: { id: string; module: string } }>(
      '/workspaces/:id/modules/:module/shared',
      async (request): Promise<SharedModuleDto[]> => {
        const me = current(request);
        const viewer = await loadViewer(db, me);
        const role = viewer.roles.get(request.params.id);
        const module = moduleKeys.find((m) => m === request.params.module);
        if (!role || !module) throw notFound();
        // Nur Freigaben an diesen Workspace oder an die Person selbst.
        const scoped = { userId: me.id, roles: new Map([[request.params.id, role]]) };
        const others = (await workspacesWithSharesFor(db, scoped)).filter(
          (w) => !viewer.roles.has(w),
        );
        const { rows, grants } = await loadWorkspacePages(db, others);
        const levels = resolveLevels(rows, grants, scoped);
        const out: SharedModuleDto[] = [];
        for (const d of rows) {
          if (d.kind !== 'database' || d.module !== module) continue;
          const level = levels.get(d.id)!.level;
          const count = rows.filter(
            (r) =>
              r.parentId === d.id &&
              r.kind === 'row' &&
              atLeast(atLeast(level, 'read') ? level : levels.get(r.id)!.level, 'read'),
          ).length;
          if (!count && !atLeast(level, 'read')) continue;
          out.push({
            databaseId: d.id,
            workspaceId: d.workspaceId,
            workspaceName: '',
            level,
            count,
          });
        }
        if (out.length) {
          const names = await db
            .select({ id: workspace.id, name: workspace.name })
            .from(workspace)
            .where(
              inArray(
                workspace.id,
                out.map((o) => o.workspaceId),
              ),
            );
          for (const o of out)
            o.workspaceName = names.find((n) => n.id === o.workspaceId)?.name ?? '';
        }
        return out.sort((a, b) => a.workspaceName.localeCompare(b.workspaceName, 'de'));
      },
    );

    /* -------------------------- Einträge -------------------------- */

    /** Werte prüfen; gibt zu setzende und zu entfernende Schlüssel zurück. */
    /** rowId: Eintrag, zu dem hochgeladene Bilder gehören müssen. */
    const prepareValues = async (
      fields: FieldDto[],
      values: Record<string, unknown>,
      rowId?: string,
    ) => {
      const set: Record<string, unknown> = {};
      const unset: string[] = [];
      for (const [fieldId, input] of Object.entries(values)) {
        const field = fields.find((f) => f.id === fieldId);
        if (!field) throw invalid('Unbekanntes Feld.');
        if (field.type === 'title') throw invalid('Der Titel wird direkt gesetzt.');
        let v = normalizeValue(field, input);
        if (field.type === 'relation' && v !== undefined) {
          const ids = v as string[];
          const ok = await existingRows(db, field.options.databaseId ?? '', ids);
          v = ids.filter((x) => ok.has(x));
          if (!(v as string[]).length) v = undefined;
        }
        if (field.type === 'image' && v !== undefined) {
          // Nur Bilder, die zu diesem Eintrag hochgeladen wurden.
          const [f] = rowId
            ? await db
                .select({ mime: file.mime })
                .from(file)
                .where(and(eq(file.id, v as string), eq(file.pageId, rowId)))
            : [];
          if (!f?.mime.startsWith('image/')) throw invalid('Bild nicht gefunden.');
        }
        if (field.type === 'person' && v !== undefined) {
          const ids = v as string[];
          const ok = await db.select({ id: user.id }).from(user).where(inArray(user.id, ids));
          const known = new Set(ok.map((u) => u.id));
          v = ids.filter((x) => known.has(x));
          if (!(v as string[]).length) v = undefined;
        }
        if (field.type === 'mention' && v !== undefined) {
          // Nur Personen und Seiten, die es gibt.
          const keys = v as string[];
          const parsed = keys.map(parseMentionKey);
          const people = parsed.filter((p) => p.kind === 'person').map((p) => p.id);
          const pages = parsed.filter((p) => p.kind === 'page').map((p) => p.id);
          const okUsers = people.length
            ? (await db.select({ id: user.id }).from(user).where(inArray(user.id, people))).map(
                (u) => u.id,
              )
            : [];
          const okPages = pages.length
            ? (
                await db
                  .select({ id: page.id })
                  .from(page)
                  .where(and(inArray(page.id, pages), isNull(page.deletedAt)))
              ).map((p) => p.id)
            : [];
          const ok = new Set([...okUsers, ...okPages]);
          v = keys.filter((_, i) => ok.has(parsed[i]!.id));
          if (!(v as string[]).length) v = undefined;
        }
        if (v === undefined) unset.push(fieldId);
        else set[fieldId] = v;
      }
      return { set, unset };
    };

    /** Gegenseite beidseitiger Relationen nachziehen. */
    const syncReverse = async (
      fields: FieldDto[],
      rowId: string,
      before: Record<string, unknown>,
      after: Record<string, unknown>,
    ) => {
      const touched = new Set<string>();
      for (const f of fields) {
        const reverse = f.options.reverseFieldId;
        if (f.type !== 'relation' || !reverse || !f.options.databaseId) continue;
        const old = new Set(asIds(before[f.id]));
        const now = new Set(asIds(after[f.id]));
        const added = [...now].filter((x) => !old.has(x));
        const removed = [...old].filter((x) => !now.has(x));
        if (!added.length && !removed.length) continue;
        const r = sql`${reverse}::text`;
        if (added.length) {
          await db.execute(sql`
            update page set props = jsonb_set(props, array[${r}],
              coalesce(props->${r}, '[]'::jsonb) || jsonb_build_array(${rowId}::text))
            where ${inArray(page.id, added)}
              and not coalesce(props->${r}, '[]'::jsonb) @> jsonb_build_array(${rowId}::text)`);
        }
        if (removed.length) {
          await db.execute(sql`
            update page set props = case
              when jsonb_array_length(coalesce(props->${r}, '[]'::jsonb) - ${rowId}::text) = 0
                then props - ${r}
              else jsonb_set(props, array[${r}], (props->${r}) - ${rowId}::text) end
            where ${inArray(page.id, removed)} and props ? ${r}`);
        }
        touched.add(f.options.databaseId);
      }
      return touched;
    };

    /** Erwähnungen in Text- und Erwähnungsfeldern merken, Erwähnte benachrichtigen. */
    const syncFieldMentions = async (
      fields: FieldDto[],
      rowId: string,
      changed: string[],
      values: Record<string, unknown>,
      actorId: string,
    ) => {
      for (const fieldId of new Set(changed)) {
        const f = fields.find((x) => x.id === fieldId);
        if (!f || (f.type !== 'text' && f.type !== 'mention')) continue;
        await syncMentions(db, rowId, f.id, valueMentionKeys(f.type, values[f.id]), actorId);
      }
    };

    /** Aufgaben: neu eingetragene Zuständige benachrichtigen. */
    const notifyNewAssignees = async (
      fields: FieldDto[],
      rowId: string,
      prev: Record<string, unknown>,
      next: Record<string, unknown>,
      actorId: string,
    ) => {
      const f = fields.find((x) => x.locked && x.key === 'zustaendig');
      if (!f) return;
      const ids = (v: unknown) =>
        Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
      const before = new Set(ids(prev[f.id]));
      const added = ids(next[f.id]).filter((x) => !before.has(x));
      if (added.length) await notifyAssigned(db, rowId, f.id, added, actorId);
    };

    const publish = async (ids: Iterable<string>, by: string) => {
      for (const id of new Set(ids)) await events.changed(id, by);
    };

    /** Eintrag anlegen (Werte geprüft), Relationen und Erwähnungen nachziehen. */
    const createRow = async (
      me: CurrentUser,
      id: string,
      workspaceId: string,
      input: {
        title: string;
        values: Record<string, unknown>;
        position?: number;
        draft?: boolean;
      },
    ) => {
      const fields = await loadFields(db, id);
      const { set } = await prepareValues(fields, input.values);
      const [parent] = await db.select({ module: page.module }).from(page).where(eq(page.id, id));
      if (parent?.module === 'aufgaben') applyTaskRules(fields, {}, set, []);
      if (parent?.module === 'kontakte') contactFromTitle(fields, input.title, set);
      let position = input.position;
      if (position === undefined) {
        const [row] = await db
          .select({ max: sql<number | null>`max(${page.position})` })
          .from(page)
          .where(and(eq(page.parentId, id), eq(page.kind, 'row')));
        position = (row?.max ?? 0) + 1;
      }
      const rowId = newId();
      // Kontakte: ohne eigenen Namen aus Vor-/Nachname bzw. Firma.
      const title = input.title.trim() || contactName(fields, set) || '';
      await db.insert(page).values({
        id: rowId,
        workspaceId,
        parentId: id,
        kind: 'row',
        title,
        position,
        props: set,
        createdById: me.id,
        updatedById: me.id,
        draft: Boolean(input.draft),
      });
      const touched = await syncReverse(fields, rowId, {}, set);
      await syncFieldMentions(fields, rowId, Object.keys(set), set, me.id);
      if (parent?.module === 'aufgaben') await notifyNewAssignees(fields, rowId, {}, set, me.id);
      await publish([id, ...touched], me.id);
      return rowId;
    };

    app.post<DbParams>('/databases/:id/rows', async (request, reply) => {
      const me = current(request);
      const id = request.params.id;
      const access = await requireDatabase(db, me, id, 'edit');
      const input = createRowInput.parse(request.body);
      const rowId = await createRow(me, id, access.chain[0]!.workspaceId, input);
      reply.status(201);
      return { id: rowId };
    });

    /**
     * Neue Aufgabe im Modul Aufgaben des Workspaces (von überall: Aufgaben-Fenster,
     * Checkliste, Eingang, @Erwähnung). Zuständige müssen die Aufgaben sehen dürfen,
     * die Quelle muss die Person lesen dürfen. Ohne KW gilt die Woche der Fälligkeit
     * bzw. die aktuelle Woche, damit die Aufgabe im Wochenplan erscheint.
     */
    app.post<DbParams>('/workspaces/:id/tasks', async (request, reply) => {
      const me = current(request);
      const viewer = await loadViewer(db, me);
      if (!viewer.roles.has(request.params.id)) throw notFound();
      const input = createTaskInput.parse(request.body);
      const id = await ensureModule(db, request.params.id, 'aufgaben');
      const access = await requireDatabase(db, me, id, 'edit');
      const fields = await loadFields(db, id);
      const byKey = (k: string) => fields.find((f) => f.locked && f.key === k)?.id;
      const values: Record<string, unknown> = {};
      const status = byKey('status');
      if (status) values[status] = input.status ?? 'offen';
      const prio = byKey('prioritaet');
      if (prio && input.prio) values[prio] = input.prio;
      const assignee = byKey('zustaendig');
      const assignees = [
        ...new Set([...(input.assigneeIds ?? []), ...(input.assigneeId ? [input.assigneeId] : [])]),
      ];
      if (assignee && assignees.length) {
        // Nur Personen, die die Aufgaben dieses Workspaces sehen dürfen.
        const people = new Set((await readers(db, access.chain)).map((p) => p.id));
        if (assignees.some((a) => !people.has(a)))
          throw invalid('Diese Person hat keinen Zugriff auf die Aufgaben.');
        values[assignee] = assignees;
      }
      const due = byKey('faellig');
      if (due && input.due) values[due] = input.due;
      const kw = byKey('kw');
      if (kw && input.kw !== null)
        values[kw] = input.kw ?? (input.due ? weekOf(input.due) : currentWeek());
      const project = byKey('projekt');
      if (project && input.projectId) values[project] = [input.projectId];
      const parentTask = byKey('oberaufgabe');
      if (parentTask && input.parentId) values[parentTask] = [input.parentId];
      const source = byKey('quelle');
      if (source && input.sourceId) {
        // Quelle nur, wenn die Person sie lesen darf.
        await requirePage(db, me, input.sourceId, 'read');
        values[source] = [pageKey(input.sourceId)];
      }
      const rowId = await createRow(me, id, request.params.id, { title: input.title, values });
      const text = input.description?.trim();
      if (text) {
        // Beschreibung als Absätze in den Inhalt der Aufgabe.
        const json: PmNode = {
          type: 'doc',
          content: text.split(/\n/).map((line) => ({
            type: 'paragraph',
            ...(line ? { content: [{ type: 'text', text: line }] } : {}),
          })),
        };
        await db
          .update(page)
          .set({ ydoc: Y.encodeStateAsUpdate(jsonToYdoc(json)), contentText: jsonToText(json) })
          .where(eq(page.id, rowId));
      }
      reply.status(201);
      return { id: rowId, databaseId: id };
    });

    /** Stand mehrerer Aufgaben (nur lesbare, nur aus dem Modul Aufgaben). */
    app.post('/tasks/state', async (request): Promise<TaskStateDto[]> => {
      const me = current(request);
      const body = request.body as { ids?: unknown } | undefined;
      const ids = Array.isArray(body?.ids)
        ? [...new Set(body.ids.filter((x): x is string => typeof x === 'string'))].slice(0, 200)
        : [];
      if (!ids.length) return [];
      const rows = await db
        .select({
          id: page.id,
          title: page.title,
          props: page.props,
          parentId: page.parentId,
          workspaceId: page.workspaceId,
        })
        .from(page)
        .where(and(inArray(page.id, ids), eq(page.kind, 'row'), isNull(page.deletedAt)));
      const out: TaskStateDto[] = [];
      const fieldCache = new Map<string, FieldDto[] | null>();
      for (const r of rows) {
        if (!r.parentId) continue;
        if (!fieldCache.has(r.parentId)) {
          const [parent] = await db
            .select({ module: page.module })
            .from(page)
            .where(eq(page.id, r.parentId));
          fieldCache.set(
            r.parentId,
            parent?.module === 'aufgaben' ? await loadFields(db, r.parentId) : null,
          );
        }
        const fields = fieldCache.get(r.parentId);
        if (!fields) continue;
        const access = await requirePage(db, me, r.id, 'read').catch(() => null);
        if (!access) continue;
        const k = (key: string) => fields.find((f) => f.locked && f.key === key)?.id;
        const props = r.props ?? {};
        const status = props[k('status') ?? ''];
        const who = props[k('zustaendig') ?? ''];
        const due = props[k('faellig') ?? ''];
        const prio = props[k('prioritaet') ?? ''];
        const people = Array.isArray(who)
          ? who.filter((x): x is string => typeof x === 'string')
          : [];
        const names = new Map(
          people.length
            ? (
                await db
                  .select({ id: user.id, name: user.name })
                  .from(user)
                  .where(inArray(user.id, people))
              ).map((u) => [u.id, u.name])
            : [],
        );
        out.push({
          id: r.id,
          title: r.title,
          done: status === 'erledigt' || (Array.isArray(status) && status.includes('erledigt')),
          workspaceId: r.workspaceId,
          people: people.map((p) => ({ id: p, name: names.get(p) ?? '–' })),
          due: typeof due === 'string' ? due.slice(0, 10) : null,
          prio: typeof prio === 'string' ? prio : Array.isArray(prio) ? (prio[0] ?? null) : null,
        });
      }
      return out;
    });

    /** Aufgabe erledigen bzw. wieder öffnen (z. B. über den Haken eines Checklistenpunkts). */
    app.post<{ Params: { taskId: string } }>('/tasks/:taskId/done', async (request) => {
      const me = current(request);
      const done = Boolean((request.body as { done?: unknown } | undefined)?.done);
      const access = await requirePage(db, me, request.params.taskId, 'edit');
      const row = access.chain[0]!;
      const parent = access.chain[1];
      if (row.kind !== 'row' || parent?.module !== 'aufgaben') throw notFound();
      const fields = await loadFields(db, parent.id);
      const status = fields.find((f) => f.locked && f.key === 'status');
      if (!status) throw notFound();
      await updateRow(me, parent.id, row.id, access, {
        values: { [status.id]: done ? 'erledigt' : 'offen' },
      });
      return { ok: true };
    });

    const requireRow = async (me: CurrentUser, id: string, rowId: string) => {
      const access = await requirePage(db, me, rowId, 'edit');
      const row = access.chain[0]!;
      if (row.kind !== 'row' || row.parentId !== id) throw notFound();
      return access;
    };

    app.patch<RowParams>('/databases/:id/rows/:rowId', async (request) => {
      const me = current(request);
      const { id, rowId } = request.params;
      const access = await requireRow(me, id, rowId);
      const input = updateRowInput.parse(request.body);
      await updateRow(me, id, rowId, access, input);
      return { ok: true };
    });

    /** Eintrag ändern: Werte prüfen, Regeln der Module anwenden, Relationen nachziehen. */
    async function updateRow(
      me: CurrentUser,
      id: string,
      rowId: string,
      access: Awaited<ReturnType<typeof requirePage>>,
      input: ReturnType<typeof updateRowInput.parse>,
    ) {
      const fields = await loadFields(db, id);
      const { set, unset } = await prepareValues(fields, input.values ?? {}, rowId);
      const [before] = await db
        .select({ props: page.props, title: page.title })
        .from(page)
        .where(eq(page.id, rowId));
      const prev = before?.props ?? {};
      if (access.chain[1]?.module === 'aufgaben') applyTaskRules(fields, prev, set, unset);
      const next = { ...prev, ...set };
      for (const k of unset) delete next[k];
      // Kontakte: Name folgt Vor-/Nachname, solange er nicht von Hand geändert wurde.
      let title = input.title?.trim();
      if (title === undefined) {
        const was = contactName(fields, prev);
        const now = contactName(fields, next);
        if (now !== null && now !== was && (before?.title === was || !before?.title)) title = now;
      }
      const keys = sql`array[${sql.join(
        unset.map((k) => sql`${k}`),
        sql`, `,
      )}]::text[]`;
      await db
        .update(page)
        .set({
          ...(title !== undefined ? { title } : {}),
          ...(input.icon !== undefined ? { icon: input.icon } : {}),
          ...(input.position !== undefined ? { position: input.position } : {}),
          props: unset.length
            ? sql`(${page.props} || ${JSON.stringify(set)}::jsonb) - ${keys}`
            : sql`${page.props} || ${JSON.stringify(set)}::jsonb`,
          updatedAt: new Date(),
          updatedById: me.id,
          draft: false,
        })
        .where(eq(page.id, rowId));
      const touched = await syncReverse(fields, rowId, prev, next);
      await syncFieldMentions(fields, rowId, [...Object.keys(set), ...unset], next, me.id);
      if (access.chain[1]?.module === 'aufgaben')
        await notifyNewAssignees(fields, rowId, prev, next, me.id);
      // Titeländerung betrifft Relationen in anderen Datenbanken; der Eintrag selbst
      // für Kontakt-Blöcke, die ihn zeigen.
      await publish([id, rowId, ...touched], me.id);
    }

    app.delete<RowParams>('/databases/:id/rows/:rowId', async (request) => {
      const me = current(request);
      const { id, rowId } = request.params;
      await requireRow(me, id, rowId);
      await db
        .update(page)
        .set({ deletedAt: new Date(), deletedById: me.id })
        .where(and(eq(page.id, rowId), isNull(page.deletedAt)));
      await publish([id], me.id);
      return { ok: true };
    });

    /* --------------------------- Felder --------------------------- */

    const assertUniqueName = (fields: FieldDto[], name: string, except?: string) => {
      if (fields.some((f) => f.id !== except && f.name.toLowerCase() === name.toLowerCase())) {
        throw invalid('Ein Feld mit diesem Namen gibt es schon.');
      }
    };

    const uniqueName = (fields: { name: string }[], base: string) => {
      const taken = new Set(fields.map((f) => f.name.toLowerCase()));
      if (!taken.has(base.toLowerCase())) return base;
      for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
    };

    /** Optionen je Typ prüfen und auf das Nötige beschränken. */
    const cleanOptions = async (
      me: CurrentUser,
      fields: FieldDto[],
      type: FieldDto['type'],
      options: FieldOptions,
      prev?: FieldOptions,
    ): Promise<FieldOptions> => {
      switch (type) {
        case 'number':
          return { format: options.format ?? 'zahl', decimals: options.decimals };
        case 'date':
          return { time: options.time ?? false };
        case 'select':
        case 'multiSelect': {
          const choices = options.choices ?? [];
          if (new Set(choices.map((c) => c.id)).size !== choices.length) {
            throw invalid('Doppelte Auswahl.');
          }
          return { choices };
        }
        case 'relation': {
          if (prev) return { databaseId: prev.databaseId, reverseFieldId: prev.reverseFieldId };
          if (!options.databaseId || !(await canRead(db, me, options.databaseId))) {
            throw invalid('Bitte eine Datenbank wählen.');
          }
          return { databaseId: options.databaseId, reverseFieldId: null };
        }
        case 'rollup': {
          const rel = fields.find((f) => f.id === options.relationFieldId);
          if (!rel || rel.type !== 'relation') throw invalid('Bitte eine Relation wählen.');
          const fn = options.fn ?? 'anzahl';
          if (fn !== 'anzahl') {
            const target = await loadFields(db, rel.options.databaseId ?? '');
            if (!target.some((f) => f.id === options.targetFieldId)) {
              throw invalid('Bitte ein Feld der verknüpften Datenbank wählen.');
            }
          }
          return {
            relationFieldId: rel.id,
            targetFieldId: fn === 'anzahl' ? undefined : options.targetFieldId,
            fn,
            format: options.format,
            decimals: options.decimals,
          };
        }
        case 'formula': {
          const expr = options.expr ?? '';
          try {
            if (expr.trim()) parseFormula(expr);
          } catch (e) {
            throw invalid(e instanceof FormulaError ? e.message : 'Ungültige Formel.');
          }
          return { expr, format: options.format, decimals: options.decimals };
        }
        default:
          return {};
      }
    };

    app.post<DbParams>('/databases/:id/fields', async (request, reply) => {
      const me = current(request);
      const id = request.params.id;
      const access = await requireDatabase(db, me, id, 'edit');
      await keepDraft(db, id);
      const input = createFieldInput.parse(request.body);
      const fields = await loadFields(db, id);
      assertUniqueName(fields, input.name);
      const options = await cleanOptions(me, fields, input.type, input.options);
      const fieldId = newId();
      const position = Math.max(0, ...fields.map((f) => f.position)) + 1;
      await db.insert(dbField).values({
        id: fieldId,
        databaseId: id,
        name: input.name,
        type: input.type,
        options,
        position,
      });

      // Beidseitige Relation: Gegenfeld in der Zieldatenbank.
      const target = options.databaseId;
      if (input.type === 'relation' && input.twoWay && target) {
        await requireDatabase(db, me, target, 'edit');
        const targetFields =
          target === id ? [...fields, { name: input.name }] : await loadFields(db, target);
        const reverseId = newId();
        await db.insert(dbField).values({
          id: reverseId,
          databaseId: target,
          name: uniqueName(targetFields, access.chain[0]!.title || 'Relation'),
          type: 'relation',
          options: { databaseId: id, reverseFieldId: fieldId },
          position: Math.max(0, ...targetFields.map((f) => ('position' in f ? f.position : 0))) + 2,
        });
        await db
          .update(dbField)
          .set({ options: { ...options, reverseFieldId: reverseId } })
          .where(eq(dbField.id, fieldId));
        await events.changed(target, me.id);
      }
      await events.changed(id, me.id);
      reply.status(201);
      return { id: fieldId };
    });

    const requireField = async (me: CurrentUser, id: string, fieldId: string) => {
      await requireDatabase(db, me, id, 'edit');
      const fields = await loadFields(db, id);
      const field = fields.find((f) => f.id === fieldId);
      if (!field) throw new HttpError(404, 'not_found', 'Feld nicht gefunden.');
      return { fields, field };
    };

    app.patch<FieldParams>('/databases/:id/fields/:fieldId', async (request) => {
      const me = current(request);
      const { id, fieldId } = request.params;
      const { fields, field } = await requireField(me, id, fieldId);
      await keepDraft(db, id);
      const input = updateFieldInput.parse(request.body);
      const patch: Partial<typeof dbField.$inferInsert> = {};
      if (input.name !== undefined && input.name !== field.name) {
        assertUniqueName(fields, input.name, fieldId);
        patch.name = input.name;
        // Formeln, die das Feld beim Namen nennen, mitziehen.
        for (const f of fields) {
          if (f.type !== 'formula' || !f.options.expr) continue;
          const expr = renameRef(f.options.expr, field.name, input.name);
          if (expr !== f.options.expr) {
            await db
              .update(dbField)
              .set({ options: { ...f.options, expr } })
              .where(eq(dbField.id, f.id));
          }
        }
      }
      if (input.options !== undefined) {
        patch.options = await cleanOptions(
          me,
          fields,
          field.type,
          { ...field.options, ...input.options },
          field.type === 'relation' ? field.options : undefined,
        );
      }
      if (input.position !== undefined) patch.position = input.position;
      if (Object.keys(patch).length)
        await db.update(dbField).set(patch).where(eq(dbField.id, fieldId));
      await events.changed(id, me.id);
      return { ok: true };
    });

    app.delete<FieldParams>('/databases/:id/fields/:fieldId', async (request) => {
      const me = current(request);
      const { id, fieldId } = request.params;
      const { field } = await requireField(me, id, fieldId);
      await keepDraft(db, id);
      if (field.type === 'title') throw invalid('Das Namensfeld bleibt.');
      if (field.locked) throw invalid('Feste Felder eines Moduls bleiben erhalten.');
      const remove = [{ db: id, field: fieldId }];
      if (field.type === 'relation' && field.options.reverseFieldId && field.options.databaseId) {
        remove.push({ db: field.options.databaseId, field: field.options.reverseFieldId });
      }
      await db.transaction(async (tx) => {
        for (const r of remove) {
          await tx
            .delete(dbField)
            .where(and(eq(dbField.id, r.field), eq(dbField.databaseId, r.db)));
          await tx.execute(sql`
            update page set props = props - ${r.field}::text
            where parent_id = ${r.db} and kind = 'row' and props ? ${r.field}::text`);
          // Ansichten aufräumen
          const views = await tx.select().from(dbView).where(eq(dbView.databaseId, r.db));
          for (const v of views) {
            const c = parseViewConfig(v.config);
            const config: ViewConfig = {
              ...c,
              dateField: c.dateField === r.field ? null : c.dateField,
              endField: c.endField === r.field ? null : c.endField,
              filters: c.filters.filter((f) => f.fieldId !== r.field),
              sorts: c.sorts.filter((s) => s.fieldId !== r.field),
              groupBy: c.groupBy === r.field ? null : c.groupBy,
              hidden: c.hidden.filter((h) => h !== r.field),
              order: c.order.filter((o) => o !== r.field),
            };
            await tx.update(dbView).set({ config }).where(eq(dbView.id, v.id));
          }
          await tx.delete(pageMention).where(eq(pageMention.via, r.field));
        }
      });
      await publish(
        remove.map((r) => r.db),
        me.id,
      );
      return { ok: true };
    });

    /* -------------------------- Ansichten -------------------------- */

    app.post<DbParams>('/databases/:id/views', async (request, reply) => {
      const me = current(request);
      const id = request.params.id;
      await requireDatabase(db, me, id, 'edit');
      await keepDraft(db, id);
      const input = createViewInput.parse(request.body);
      const [row] = await db
        .select({ max: sql<number | null>`max(${dbView.position})` })
        .from(dbView)
        .where(eq(dbView.databaseId, id));
      const viewId = newId();
      let config = input.config;
      if (input.type === 'board') {
        const fields = await loadFields(db, id);
        // Karten ruhig halten: berechnete und lange Felder zunächst ausblenden.
        const quiet = [
          'text',
          'url',
          'email',
          'phone',
          'relation',
          'rollup',
          'formula',
          'createdTime',
          'createdBy',
          'updatedTime',
          'updatedBy',
        ];
        config = {
          ...config,
          groupBy: config.groupBy ?? fields.find((f) => f.type === 'select')?.id ?? null,
          hidden: config.hidden.length
            ? config.hidden
            : fields.filter((f) => quiet.includes(f.type)).map((f) => f.id),
        };
      }
      await db.insert(dbView).values({
        id: viewId,
        databaseId: id,
        name: input.name,
        type: input.type,
        config,
        position: (row?.max ?? 0) + 1,
      });
      await events.changed(id, me.id);
      reply.status(201);
      return { id: viewId } satisfies Pick<ViewDto, 'id'>;
    });

    const requireView = async (me: CurrentUser, id: string, viewId: string) => {
      await requireDatabase(db, me, id, 'edit');
      const [v] = await db
        .select()
        .from(dbView)
        .where(and(eq(dbView.id, viewId), eq(dbView.databaseId, id)));
      if (!v) throw new HttpError(404, 'not_found', 'Ansicht nicht gefunden.');
      return v;
    };

    app.patch<ViewParams>('/databases/:id/views/:viewId', async (request) => {
      const me = current(request);
      const { id, viewId } = request.params;
      await requireView(me, id, viewId);
      await keepDraft(db, id);
      const input = updateViewInput.parse(request.body);
      await db.update(dbView).set(input).where(eq(dbView.id, viewId));
      await events.changed(id, me.id);
      return { ok: true };
    });

    app.delete<ViewParams>('/databases/:id/views/:viewId', async (request) => {
      const me = current(request);
      const { id, viewId } = request.params;
      await requireView(me, id, viewId);
      await keepDraft(db, id);
      const others = await db
        .select({ id: dbView.id })
        .from(dbView)
        .where(and(eq(dbView.databaseId, id), ne(dbView.id, viewId)));
      if (!others.length) throw invalid('Die letzte Ansicht bleibt.');
      await db.delete(dbView).where(eq(dbView.id, viewId));
      await events.changed(id, me.id);
      return { ok: true };
    });
  };
