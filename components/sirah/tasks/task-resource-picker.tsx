import type { PickableResource } from "@/lib/classwork/task-resources";
import styles from "@/components/sirah/admin-classroom.module.css";

/* Attach specific resources to a task (admin task form). Plain checkboxes:
 * the server validates every id again (parseTaskResources). Students only
 * ever see attached resources they can already open in their class. */

export function TaskResourcePicker({ resources, selected = [] }: { resources: PickableResource[]; selected?: string[] }) {
  const chosen = new Set(selected);
  return (
    <fieldset className={styles.field} style={{ border: 0, padding: 0, margin: 0 }}>
      <legend>Resources to attach (optional, up to 10)</legend>
      {resources.length ? (
        <div style={{ maxHeight: "16rem", overflowY: "auto", border: "1px solid var(--line, #d6d3cb)", borderRadius: 8, padding: "0.25rem 0.5rem" }}>
          {resources.map((r) => (
            <label key={r.id} style={{ display: "flex", gap: "0.6rem", alignItems: "flex-start", padding: "0.45rem 0", fontWeight: 400 }}>
              <input type="checkbox" name="resourceIds" value={r.id} defaultChecked={chosen.has(r.id)} style={{ marginTop: "0.25rem" }} />
              <span>
                <strong>{r.title}</strong>
                <br />
                <small>
                  {r.kind === "FILE" ? "File" : "Link"} · {r.where}
                  {r.published ? "" : " · not yet visible to students"}
                </small>
              </span>
            </label>
          ))}
        </div>
      ) : (
        <p>
          <small>No resources yet. Add them in Resources and notices first.</small>
        </p>
      )}
      <small>Students see an attached resource only if it is published to their class.</small>
    </fieldset>
  );
}
