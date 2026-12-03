import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { and, asc, eq, ne } from "drizzle-orm";
import { useEffect, useRef, useState } from "react";
import { Form, Link, useFetcher } from "react-router";

import type { Route } from "./+types/settings";
import {
  CheckIcon,
  GripIcon,
  ImagePlaceholderIcon,
  PencilIcon,
  PlusIcon,
  XIcon,
} from "../components/icons";
import { getAppSettings, getDb, shelfOrder, templateOrder } from "../db";
import { appSettings, beans, recipes, recipeTemplates, tags } from "../db/schema";
import { parseIdList, positionChanges } from "../lib/shelf";

export function meta(): Route.MetaDescriptors {
  return [{ title: "Settings – Open Beans" }];
}

export async function loader() {
  const db = getDb();
  const [settings, allTags, templates, openBeans] = await Promise.all([
    getAppSettings(db),
    db.query.tags.findMany({ orderBy: asc(tags.name), with: { templates: true } }),
    db.query.recipeTemplates.findMany({
      orderBy: templateOrder,
      with: { tag: true },
    }),
    db
      .select({ id: beans.id, brand: beans.brand, name: beans.name, imageUrl: beans.imageUrl })
      .from(beans)
      .where(eq(beans.isArchived, false))
      .orderBy(...shelfOrder),
  ]);
  return {
    theme: settings.theme ?? "auto",
    grinderOffset: settings.grinderOffset ?? 0,
    tags: allTags.map((t) => ({ id: t.id, name: t.name, templateCount: t.templates.length })),
    templates: templates.map((t) => ({ id: t.id, name: t.name, tagName: t.tag?.name ?? null })),
    beans: openBeans,
  };
}

export async function action({ request }: Route.ActionArgs) {
  const db = getDb();
  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "theme") {
    const theme = String(form.get("theme") ?? "");
    if (["light", "dark", "auto"].includes(theme)) {
      const settings = await getAppSettings(db);
      await db.update(appSettings).set({ theme }).where(eq(appSettings.id, settings.id));
    }
    return null;
  }

  if (intent === "recalibrate-grinder") {
    const oldReading = Number(form.get("old_reading"));
    const newReading = Number(form.get("new_reading"));
    if (Number.isFinite(oldReading) && Number.isFinite(newReading)) {
      const settings = await getAppSettings(db);
      const delta = newReading - oldReading;
      await db
        .update(appSettings)
        .set({ grinderOffset: (settings.grinderOffset ?? 0) + delta })
        .where(eq(appSettings.id, settings.id));
    }
    return null;
  }

  if (intent === "reset-grinder-offset") {
    const settings = await getAppSettings(db);
    await db.update(appSettings).set({ grinderOffset: 0 }).where(eq(appSettings.id, settings.id));
    return null;
  }

  if (intent === "add-tag") {
    const name = String(form.get("name") ?? "").trim();
    if (name) {
      const existing = await db.query.tags.findFirst({ where: eq(tags.name, name) });
      if (!existing) await db.insert(tags).values({ name });
    }
    return null;
  }

  if (intent === "rename-tag") {
    const tagId = Number(form.get("tag_id"));
    const name = String(form.get("name") ?? "").trim();
    if (name && Number.isInteger(tagId)) {
      const clash = await db.query.tags.findFirst({
        where: and(ne(tags.id, tagId), eq(tags.name, name)),
      });
      if (!clash) await db.update(tags).set({ name }).where(eq(tags.id, tagId));
    }
    return null;
  }

  if (intent === "delete-tag") {
    const tagId = Number(form.get("tag_id"));
    if (Number.isInteger(tagId)) {
      // Unlink templates first (parity with the legacy app: templates survive).
      await db.update(recipeTemplates).set({ tagId: null }).where(eq(recipeTemplates.tagId, tagId));
      await db.delete(tags).where(eq(tags.id, tagId));
    }
    return null;
  }

  if (intent === "delete-template") {
    const templateId = Number(form.get("template_id"));
    if (Number.isInteger(templateId)) {
      await db.update(recipes).set({ templateId: null }).where(eq(recipes.templateId, templateId));
      await db.delete(recipeTemplates).where(eq(recipeTemplates.id, templateId));
    }
    return null;
  }

  // Both reorders merge the posted ids with the current list and write only the positions
  // that change (see positionChanges), in one batch so a reload mid-save never shows a
  // half-applied order.
  if (intent === "reorder-templates") {
    const requested = parseIdList(form.get("ids"));
    if (requested) {
      const current = await db
        .select({ id: recipeTemplates.id, position: recipeTemplates.position })
        .from(recipeTemplates)
        .orderBy(...templateOrder);
      const [first, ...rest] = positionChanges(current, requested).map(({ id, position }) =>
        db.update(recipeTemplates).set({ position }).where(eq(recipeTemplates.id, id)),
      );
      if (first) await db.batch([first, ...rest]);
    }
    return null;
  }

  if (intent === "reorder-beans") {
    const requested = parseIdList(form.get("ids"));
    if (requested) {
      const current = await db
        .select({ id: beans.id, position: beans.position })
        .from(beans)
        .where(eq(beans.isArchived, false))
        .orderBy(...shelfOrder);
      const [first, ...rest] = positionChanges(current, requested).map(({ id, position }) =>
        db.update(beans).set({ position }).where(eq(beans.id, id)),
      );
      if (first) await db.batch([first, ...rest]);
    }
    return null;
  }

  return null;
}

function GrinderOffsetSection({ grinderOffset }: { grinderOffset: number }) {
  const recalibrateFetcher = useFetcher();
  const resetFetcher = useFetcher();
  const formatted = grinderOffset > 0 ? `+${grinderOffset}` : String(grinderOffset);

  return (
    <section className="mb-12 opacity-0 animate-fade-in-up" style={{ animationDelay: "75ms" }}>
      <h2 className="text-xs font-display font-semibold text-coffee/40 dark:text-stone-500 uppercase tracking-widest mb-1">
        Grinder
      </h2>
      <p className="text-xs text-coffee/40 dark:text-stone-500 mb-3">
        After cleaning your grinder, tell it what a known setting reads now — every recipe&rsquo;s
        &ldquo;dial to&rdquo; number adjusts automatically, without changing any saved recipe.
      </p>
      <div className="flex items-center gap-2 mb-3">
        <span className="text-xs text-coffee/40 dark:text-stone-500">Current offset</span>
        <span className="text-sm font-semibold tabular-nums text-amber">{formatted}</span>
        {grinderOffset !== 0 && (
          <resetFetcher.Form method="post">
            <input type="hidden" name="intent" value="reset-grinder-offset" />
            <button
              type="submit"
              className="text-xs text-coffee/35 dark:text-stone-500 hover:text-amber transition-colors touch-manipulation underline"
            >
              Reset
            </button>
          </resetFetcher.Form>
        )}
      </div>
      <recalibrateFetcher.Form
        method="post"
        key={grinderOffset}
        className="flex flex-wrap items-end gap-2"
      >
        <input type="hidden" name="intent" value="recalibrate-grinder" />
        <label className="flex flex-col gap-1">
          <span className="text-xs text-coffee/40 dark:text-stone-500">Dial used to read</span>
          <input
            type="number"
            name="old_reading"
            step="any"
            required
            className="w-24 px-2.5 py-1.5 text-sm rounded-xl border border-coffee/15 dark:border-stone-500 bg-white/80 dark:bg-stone-800 text-coffee dark:text-stone-200 focus:outline-none focus:ring-2 focus:ring-amber/40"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-coffee/40 dark:text-stone-500">Now reads</span>
          <input
            type="number"
            name="new_reading"
            step="any"
            required
            className="w-24 px-2.5 py-1.5 text-sm rounded-xl border border-coffee/15 dark:border-stone-500 bg-white/80 dark:bg-stone-800 text-coffee dark:text-stone-200 focus:outline-none focus:ring-2 focus:ring-amber/40"
          />
        </label>
        <button
          type="submit"
          className="px-3 py-1.5 rounded-xl bg-gradient-accent text-white font-display font-semibold text-sm hover:opacity-95 active:scale-[0.98] transition-all touch-manipulation"
        >
          Save recalibration
        </button>
      </recalibrateFetcher.Form>
    </section>
  );
}

function TagRow({ tag }: { tag: { id: number; name: string; templateCount: number } }) {
  const [editing, setEditing] = useState(false);
  const fetcher = useFetcher();

  if (editing) {
    return (
      <fetcher.Form
        method="post"
        onSubmit={() => setEditing(false)}
        className="flex items-center gap-2 py-1.5"
      >
        <input type="hidden" name="intent" value="rename-tag" />
        <input type="hidden" name="tag_id" value={tag.id} />
        <input
          type="text"
          name="name"
          defaultValue={tag.name}
          required
          autoFocus
          className="flex-1 text-sm px-2.5 py-1 rounded-xl border border-coffee/15 dark:border-stone-500 bg-white/80 dark:bg-stone-800 text-coffee dark:text-stone-200 focus:outline-none focus:ring-2 focus:ring-amber/40"
        />
        <button
          type="submit"
          className="p-1.5 text-amber hover:text-amber/80 transition-colors rounded-lg touch-manipulation"
          aria-label="Save"
        >
          <CheckIcon className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setEditing(false)}
          className="p-1.5 text-coffee/30 dark:text-stone-500 hover:text-coffee transition-colors rounded-lg touch-manipulation"
          aria-label="Cancel"
        >
          <XIcon className="w-3.5 h-3.5" />
        </button>
      </fetcher.Form>
    );
  }

  return (
    <div className="flex items-center gap-2 py-2">
      <span className="text-sm font-medium text-coffee dark:text-stone-200">{tag.name}</span>
      {tag.templateCount > 0 && (
        <span className="text-xs text-coffee/35 dark:text-stone-500">
          {tag.templateCount} recipe{tag.templateCount !== 1 ? "s" : ""}
        </span>
      )}
      <div className="flex-1" />
      <button
        type="button"
        onClick={() =>
          fetcher.submit({ intent: "delete-tag", tag_id: String(tag.id) }, { method: "post" })
        }
        className="p-1.5 text-coffee/25 dark:text-stone-600 hover:text-red-400 transition-colors rounded-lg touch-manipulation"
        aria-label="Delete"
      >
        <XIcon className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => setEditing(true)}
        className="p-1.5 text-coffee/25 dark:text-stone-600 hover:text-amber transition-colors rounded-lg touch-manipulation"
        aria-label="Rename"
      >
        <PencilIcon className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

type TemplateItem = { id: number; name: string; tagName: string | null };

function SortableTemplateRow({ template }: { template: TemplateItem }) {
  const fetcher = useFetcher();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: template.id,
  });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.6 : undefined,
      }}
      className="flex items-center gap-2 py-2 bg-transparent"
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        className="p-1.5 -ml-1.5 text-coffee/10 dark:text-stone-700 cursor-grab active:cursor-grabbing touch-manipulation"
        aria-label="Reorder"
        style={{ touchAction: "none" }}
      >
        <GripIcon className="w-3 h-3" />
      </button>
      <span className="text-sm font-medium text-coffee dark:text-stone-200">{template.name}</span>
      {template.tagName && (
        <span className="text-xs text-coffee/35 dark:text-stone-500">{template.tagName}</span>
      )}
      <div className="flex-1" />
      <button
        type="button"
        onClick={() =>
          fetcher.submit(
            { intent: "delete-template", template_id: String(template.id) },
            { method: "post" },
          )
        }
        className="p-1.5 text-coffee/25 dark:text-stone-600 hover:text-red-400 transition-colors rounded-lg touch-manipulation"
        aria-label="Delete"
      >
        <XIcon className="w-3.5 h-3.5" />
      </button>
      <Link
        to={`/settings/templates/${template.id}/edit`}
        className="p-1.5 text-coffee/25 dark:text-stone-600 hover:text-amber transition-colors rounded-lg touch-manipulation"
        aria-label="Edit"
      >
        <PencilIcon className="w-3.5 h-3.5" />
      </Link>
    </div>
  );
}

type ShelfBean = { id: number; brand: string; name: string; imageUrl: string | null };

function SortableBeanRow({ bean }: { bean: ShelfBean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: bean.id,
  });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.6 : undefined,
      }}
      className="flex items-center gap-3 py-1.5 bg-transparent"
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        className="p-1.5 -ml-1.5 text-coffee/10 dark:text-stone-700 cursor-grab active:cursor-grabbing touch-manipulation"
        aria-label={`Reorder ${bean.brand} ${bean.name}`}
        style={{ touchAction: "none" }}
      >
        <GripIcon className="w-3 h-3" />
      </button>
      <div className="flex-none w-9 h-9 rounded-lg overflow-hidden bg-coffee/5 dark:bg-stone-700/60 flex items-center justify-center">
        {bean.imageUrl ? (
          <img src={bean.imageUrl} alt="" loading="lazy" className="w-full h-full object-cover" />
        ) : (
          <ImagePlaceholderIcon className="w-5 h-5 text-coffee/15 dark:text-stone-600" />
        )}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-coffee dark:text-stone-200 truncate">
          {bean.brand}
        </p>
        <p className="text-xs text-coffee/50 dark:text-stone-400 truncate">{bean.name}</p>
      </div>
    </div>
  );
}

/**
 * Local order for a drag-and-drop list: on drop, moves the item and posts the new order of
 * ids under `intent`. Saves go out one at a time: a drop while one is in flight is queued
 * (only the latest order is kept) and sent when it finishes, so the server can't apply two
 * reorders out of order. The loader's order is adopted only once nothing is pending and no
 * drag is in progress, so neither a revalidation from an earlier save nor one from another
 * form on the page swaps the list out from under the user.
 */
function useSortableOrder<T extends { id: number }>(items: T[], intent: string) {
  const fetcher = useFetcher();
  const [order, setOrder] = useState(items);
  const [dragging, setDragging] = useState(false);
  const queued = useRef<number[] | null>(null);
  const busy = fetcher.state !== "idle";

  const save = (ids: number[]) =>
    fetcher.submit({ intent, ids: JSON.stringify(ids) }, { method: "post" });

  useEffect(() => {
    if (!busy && !dragging && !queued.current) setOrder(items);
  }, [items, busy, dragging]);

  useEffect(() => {
    if (busy || !queued.current) return;
    const ids = queued.current;
    queued.current = null;
    save(ids);
  }, [busy]); // runs when a save ends; `save` is deliberately not a dependency

  const onDragEnd = (event: DragEndEvent) => {
    setDragging(false);
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = order.findIndex((item) => item.id === active.id);
    const newIndex = order.findIndex((item) => item.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    const next = arrayMove(order, oldIndex, newIndex);
    setOrder(next);
    const ids = next.map((item) => item.id);
    if (busy) queued.current = ids;
    else save(ids);
  };

  const handlers = {
    onDragStart: () => setDragging(true),
    onDragCancel: () => setDragging(false),
    onDragEnd,
  };
  return [order, handlers] as const;
}

export default function Settings({ loaderData }: Route.ComponentProps) {
  const [templateList, templateDragHandlers] = useSortableOrder(
    loaderData.templates,
    "reorder-templates",
  );
  const [beanOrder, beanDragHandlers] = useSortableOrder(loaderData.beans, "reorder-beans");

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  return (
    <>
      <header className="flex justify-between items-center gap-3 mb-6 opacity-0 animate-fade-in-up">
        <h1 className="text-2xl sm:text-4xl font-display font-medium text-amber/90 dark:text-amber-400/90 uppercase tracking-widest m-0">
          Settings
        </h1>
      </header>

      <section className="mb-12 opacity-0 animate-fade-in-up" style={{ animationDelay: "50ms" }}>
        <h2 className="text-xs font-display font-semibold text-coffee/40 dark:text-stone-500 uppercase tracking-widest mb-3">
          Appearance
        </h2>
        <Form method="post" className="flex gap-2">
          <input type="hidden" name="intent" value="theme" />
          {(
            [
              ["light", "Light"],
              ["auto", "Auto"],
              ["dark", "Dark"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="submit"
              name="theme"
              value={value}
              className={`flex-1 py-2 rounded-xl font-display font-semibold text-sm transition-all touch-manipulation ${
                loaderData.theme === value
                  ? "bg-gradient-accent text-white shadow-glow-sm"
                  : "bg-coffee/8 dark:bg-stone-700/80 text-coffee/60 dark:text-stone-400 hover:bg-coffee/12 dark:hover:bg-stone-700"
              }`}
            >
              {label}
            </button>
          ))}
        </Form>
      </section>

      {beanOrder.length > 1 && (
        <section className="mb-12 opacity-0 animate-fade-in-up" style={{ animationDelay: "60ms" }}>
          <h2 className="text-xs font-display font-semibold text-coffee/40 dark:text-stone-500 uppercase tracking-widest mb-1">
            Shelf order
          </h2>
          <p className="text-xs text-coffee/40 dark:text-stone-500 mb-3">
            Drag your open bags into the order you want to swipe through them. New and restored
            bags join at the end.
          </p>
          <DndContext
            id="shelf-order"
            sensors={sensors}
            collisionDetection={closestCenter}
            {...beanDragHandlers}
          >
            <SortableContext
              items={beanOrder.map((b) => b.id)}
              strategy={verticalListSortingStrategy}
            >
              <div className="flex flex-col">
                {beanOrder.map((bean) => (
                  <SortableBeanRow key={bean.id} bean={bean} />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        </section>
      )}

      <GrinderOffsetSection grinderOffset={loaderData.grinderOffset} />

      <section className="mb-12 opacity-0 animate-fade-in-up" style={{ animationDelay: "100ms" }}>
        <h2 className="text-xs font-display font-semibold text-coffee/40 dark:text-stone-500 uppercase tracking-widest mb-1">
          Styles
        </h2>
        <p className="text-xs text-coffee/40 dark:text-stone-500 mb-3">
          Brew methods like Espresso or Filter. Every recipe belongs to a style, and a style can
          group multiple recipes.
        </p>
        <div className="flex flex-col">
          {loaderData.tags.map((tag) => (
            <TagRow key={tag.id} tag={tag} />
          ))}
          <Form method="post" className="flex gap-2 mt-3" key={loaderData.tags.length}>
            <input type="hidden" name="intent" value="add-tag" />
            <input
              type="text"
              name="name"
              placeholder="New style…"
              required
              className="flex-1 px-3 py-1.5 text-sm rounded-xl border border-coffee/15 dark:border-stone-500 bg-white/80 dark:bg-stone-800 text-coffee dark:text-stone-200 focus:outline-none focus:ring-2 focus:ring-amber/40"
            />
            <button
              type="submit"
              className="flex items-center gap-1 text-sm text-coffee/40 dark:text-stone-500 hover:text-amber transition-colors touch-manipulation px-1"
              aria-label="Add style"
            >
              <PlusIcon className="w-3.5 h-3.5" />
              Add
            </button>
          </Form>
        </div>
      </section>

      <section className="mb-12 opacity-0 animate-fade-in-up" style={{ animationDelay: "150ms" }}>
        <h2 className="text-xs font-display font-semibold text-coffee/40 dark:text-stone-500 uppercase tracking-widest mb-1">
          Recipes
        </h2>
        <p className="text-xs text-coffee/40 dark:text-stone-500 mb-3">
          Define slider ranges and defaults for a specific brew, e.g. single or double espresso. A
          style can have multiple recipes, but each recipe can only be added once per bean.
        </p>
        <DndContext
          id="template-order"
          sensors={sensors}
          collisionDetection={closestCenter}
          {...templateDragHandlers}
        >
          <SortableContext
            items={templateList.map((t) => t.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="flex flex-col">
              {templateList.map((template) => (
                <SortableTemplateRow key={template.id} template={template} />
              ))}
            </div>
          </SortableContext>
        </DndContext>
        <Link
          to="/settings/templates/new"
          className="flex items-center gap-1.5 text-sm text-coffee/40 dark:text-stone-500 hover:text-amber transition-colors touch-manipulation py-2 mt-1"
        >
          <PlusIcon className="w-3.5 h-3.5" />
          Add Recipe
        </Link>
      </section>
    </>
  );
}
