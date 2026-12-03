import { TaskBody } from "@/components/sirah/tasks/task-body";
import { cn } from "@/lib/utils";

/** Task instructions (the existing safe formatter) with list numbers and
 * bullets restored inside the app shell's reset styles. */
export function TaskInstructions({ body, className }: { body: string; className?: string }) {
  return (
    <div className={cn("[&_li]:my-1.5 [&_li]:pl-1 [&_ol]:list-decimal [&_ol]:pl-7 [&_p]:my-3 [&_ul]:list-disc [&_ul]:pl-7 [&_li::marker]:font-semibold [&_li::marker]:text-primary", className)}>
      <TaskBody body={body} />
    </div>
  );
}
