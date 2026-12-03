import Link from "next/link";
import type { ClassroomClock } from "./clock";
import { PageOpening } from "./parts";
import s from "./classroom.module.css";
import p from "./phase5.module.css";

type Action = (form: FormData) => Promise<void>;
type Item = { id: string; title: string; body: string; link: string | null; readAt: Date | null; createdAt: Date };

/** The student's updates (in-app notifications): newest first, unread marked,
 * mark one or all read. Pure render; the route does the gate and the reads and
 * hands in its server actions. */
export function UpdatesList({ items, unread, clock, actions }: { items: Item[]; unread: number; clock: ClassroomClock; actions: { markAll: Action; markOne: Action; open: Action } }) {
  return (
    <div className={s.page} data-stagger>
      <PageOpening
        eyebrow={unread ? `${unread} unread` : "You are all caught up"}
        title="Updates"
        titleId="inbox-title"
        lede="New classes, time changes, notices and resources for your cohort appear here, and by email."
        actions={unread ? (
          <form action={actions.markAll} className={p.markForm}>
            <button type="submit">Mark all as read</button>
          </form>
        ) : null}
      />
        <section aria-labelledby="inbox-title">
          {items.length ? (
            <ol className={p.inbox}>
              {items.map((item) => (
                <li key={item.id} className={`${p.item} ${item.readAt ? "" : p.unread}`}>
                  <div>
                    <h2>
                      {item.readAt ? null : <span className={s.srOnly}>Unread: </span>}
                      {item.title}
                    </h2>
                    <p>{item.body}</p>
                    <div className={p.meta}>
                      <time dateTime={item.createdAt.toISOString()}>{clock.shortDate.format(item.createdAt)}</time>
                      {item.link ? (
                        <form action={actions.open}>
                          <input type="hidden" name="id" value={item.id} />
                          <button type="submit" className={p.btnGhost} style={{ minHeight: 32, padding: "0 12px" }}>
                            Open
                          </button>
                        </form>
                      ) : null}
                    </div>
                  </div>
                  {item.readAt ? null : (
                    <form action={actions.markOne} className={p.markForm}>
                      <input type="hidden" name="id" value={item.id} />
                      <button type="submit">Mark read</button>
                    </form>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p className={s.emptyLine}>
              No notifications yet. <Link href="/seerah/classroom">Back to the classroom</Link>
            </p>
          )}
        </section>
    </div>
  );
}
